package main

import (
	"context"
	"database/sql"
	"embed"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	awardsPerCategoryLimit = 3
	awardCharacterMaxRunes = 80
	awardNoteMaxRunes      = 120
)

const awardsSchema = `
	CREATE TABLE IF NOT EXISTS award_entries (
		id INTEGER PRIMARY KEY,
		member_id INTEGER NOT NULL REFERENCES members(id),
		category TEXT NOT NULL CHECK (category IN ('script', 'music', 'art', 'character', 'practical')),
		work_id INTEGER NOT NULL REFERENCES works(id),
		character_name TEXT NOT NULL DEFAULT '',
		note TEXT NOT NULL DEFAULT '',
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS award_entries_member_cat ON award_entries(member_id, category, id);
	CREATE UNIQUE INDEX IF NOT EXISTS award_entries_unique_pick ON award_entries(member_id, category, work_id, lower(character_name));
	CREATE TABLE IF NOT EXISTS awards_contest (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		phase TEXT NOT NULL,
		revision INTEGER NOT NULL,
		snapshot TEXT NOT NULL
	);
	INSERT OR IGNORE INTO awards_contest VALUES (1, 'nomination', 0, '{}');
	CREATE TABLE IF NOT EXISTS awards_ballots (
		member_id INTEGER NOT NULL REFERENCES members(id),
		stage TEXT NOT NULL CHECK (stage IN ('audition', 'voting')),
		revision INTEGER NOT NULL,
		draft TEXT NOT NULL,
		submitted TEXT,
		submitted_at INTEGER,
		PRIMARY KEY (stage, member_id)
	);`

//go:embed web/awards.css web/awards.js web/awards-export.js
var awardsAssets embed.FS

type awardCategoryMeta struct {
	Key               string `json:"key"`
	Label             string `json:"label"`
	Short             string `json:"short"`
	Spoiler           string `json:"spoiler,omitempty"`
	Limit             int    `json:"limit"`
	RequiresCharacter bool   `json:"requires_character"`
	NoteLabel         string `json:"note_label"`
	NotePlaceholder   string `json:"note_placeholder"`
}

var awardCategories = []awardCategoryMeta{
	{
		Key: "script", Label: "最佳剧本", Short: "剧本", Limit: awardsPerCategoryLimit,
		NoteLabel: "推荐理由（可选）", NotePlaceholder: "可选：一句话推荐理由",
	},
	{
		Key: "music", Label: "最佳音乐", Short: "音乐", Limit: awardsPerCategoryLimit,
		NoteLabel: "推荐曲名（可选）", NotePlaceholder: "可选：推荐曲名，如 OP / ED / 某首 BGM",
	},
	{
		Key: "art", Label: "最佳原画", Short: "原画", Limit: awardsPerCategoryLimit,
		NoteLabel: "简评（可选）", NotePlaceholder: "可选：喜欢的画风、立绘或 CG 亮点",
	},
	{
		Key: "character", Label: "最佳角色", Short: "角色", Limit: awardsPerCategoryLimit, RequiresCharacter: true,
		NoteLabel: "简评（可选）", NotePlaceholder: "可选：角色魅力或印象深刻的名台词",
	},
	{
		Key: "practical", Label: "年度最佳实用", Short: "最佳实用", Spoiler: "（涩涩奖）", Limit: awardsPerCategoryLimit,
		NoteLabel: "简评（可选）", NotePlaceholder: "可选：实用点或推荐理由",
	},
}

type awardEntry struct {
	ID            int64       `json:"id"`
	Category      string      `json:"category"`
	Work          catalogWork `json:"work"`
	CharacterName string      `json:"character_name,omitempty"`
	Note          string      `json:"note,omitempty"`
}

type awardsState struct {
	Open       bool                    `json:"open"`
	Phase      string                  `json:"phase"`
	Categories []awardCategoryMeta     `json:"categories"`
	Entries    map[string][]awardEntry `json:"entries"`
	Message    string                  `json:"message,omitempty"`
}

type adminAwardNote struct {
	Member string `json:"member"`
	Note   string `json:"note"`
}

type adminAwardRow struct {
	Rank          int              `json:"rank"`
	Category      string           `json:"category"`
	Work          catalogWork      `json:"work"`
	CharacterName string           `json:"character_name,omitempty"`
	Votes         int              `json:"votes"`
	Members       []string         `json:"members"`
	Notes         []adminAwardNote `json:"notes,omitempty"`
}

type adminAwardsTotals struct {
	Members int `json:"members"`
	Entries int `json:"entries"`
}

type adminAwardsData struct {
	Open       bool                       `json:"open"`
	Phase      string                     `json:"phase"`
	Categories []awardCategoryMeta        `json:"categories"`
	Rankings   map[string][]adminAwardRow `json:"rankings"`
	Totals     adminAwardsTotals          `json:"totals"`
}

func (a *app) registerAwards() {
	for _, name := range []string{"awards.css", "awards.js", "awards-export.js"} {
		file := "web/" + name
		contentType := "text/javascript; charset=utf-8"
		if strings.HasSuffix(name, ".css") {
			contentType = "text/css; charset=utf-8"
		}
		a.mux.HandleFunc("GET /"+name, func(w http.ResponseWriter, r *http.Request) {
			data, err := awardsAssets.ReadFile(file)
			if err != nil {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", contentType)
			_, _ = w.Write(data)
		})
	}
	a.mux.HandleFunc("GET /api/awards", a.getAwards)
	a.mux.HandleFunc("POST /api/awards/{category}", a.createAwardEntry)
	a.mux.HandleFunc("PATCH /api/awards/{category}/{id}", a.updateAwardEntry)
	a.mux.HandleFunc("DELETE /api/awards/{category}/{id}", a.deleteAwardEntry)
	a.mux.HandleFunc("GET /api/awards/artwork/{work}", a.getAwardArtwork)
	a.mux.HandleFunc("GET /api/admin/awards", a.adminAwards)
	a.mux.HandleFunc("GET /api/admin/awards.csv", a.adminAwardsCSV)
	a.registerAwardsContest()
}

func findAwardCategory(key string) (awardCategoryMeta, bool) {
	for _, cat := range awardCategories {
		if cat.Key == key {
			return cat, true
		}
	}
	return awardCategoryMeta{}, false
}

func awardsOpenForPhase(phase string) bool {
	return phase == "nomination"
}

func readAwardsPhase(ctx context.Context, db draftQueryer) (string, error) {
	var phase string
	rows, err := db.QueryContext(ctx, "SELECT phase FROM awards_contest WHERE id=1")
	if err != nil {
		return "", err
	}
	if rows.Next() {
		err = rows.Scan(&phase)
	} else {
		err = sql.ErrNoRows
	}
	if closeErr := rows.Close(); err == nil {
		err = closeErr
	}
	return phase, err
}

func normalizeAwardText(raw string) string {
	return strings.Join(strings.Fields(raw), " ")
}

func emptyEntriesMap() map[string][]awardEntry {
	entries := make(map[string][]awardEntry, len(awardCategories))
	for _, cat := range awardCategories {
		entries[cat.Key] = []awardEntry{}
	}
	return entries
}

func readAwardsState(ctx context.Context, db draftQueryer, memberID int64) (awardsState, error) {
	phase, err := readAwardsPhase(ctx, db)
	if err != nil {
		return awardsState{}, err
	}

	entries := emptyEntriesMap()
	entryRows, err := db.QueryContext(ctx, `SELECT e.id, e.category, e.character_name, e.note,
		w.id, w.source, w.source_id, w.title, w.original_title, w.cover_url
		FROM award_entries AS e
		JOIN works AS w ON w.id = e.work_id
		WHERE e.member_id = ?
		ORDER BY e.id`, memberID)
	if err != nil {
		return awardsState{}, err
	}
	defer entryRows.Close()
	for entryRows.Next() {
		var entry awardEntry
		if err := entryRows.Scan(
			&entry.ID, &entry.Category, &entry.CharacterName, &entry.Note,
			&entry.Work.ID, &entry.Work.Source, &entry.Work.SourceID,
			&entry.Work.Title, &entry.Work.OriginalTitle, &entry.Work.CoverURL,
		); err != nil {
			return awardsState{}, err
		}
		entry.Work.SourceURL = workSourceURL(entry.Work.Source, entry.Work.SourceID)
		entries[entry.Category] = append(entries[entry.Category], entry)
	}
	if err := entryRows.Err(); err != nil {
		return awardsState{}, err
	}

	return awardsState{
		Open:       awardsOpenForPhase(phase),
		Phase:      phase,
		Categories: slices.Clone(awardCategories),
		Entries:    entries,
	}, nil
}

func (a *app) getAwards(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	state, err := readAwardsState(r.Context(), a.db, m.ID)
	if err != nil {
		slog.Error("awards state read failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取年度单项奖，请重试。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, state)
}

func (a *app) saveAwardCatalogWork(ctx context.Context, work catalogWork, raw json.RawMessage) (int64, error) {
	var id int64
	err := a.db.QueryRowContext(ctx, `INSERT INTO works
		(source, source_id, title, original_title, cover_url, details_json, updated_at)
		SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT phase FROM awards_contest WHERE id=1) = 'nomination'
		ON CONFLICT(source, source_id) DO UPDATE SET
			title = excluded.title, original_title = excluded.original_title,
			cover_url = excluded.cover_url, details_json = excluded.details_json,
			updated_at = excluded.updated_at
		RETURNING id`, work.Source, work.SourceID, work.Title, work.OriginalTitle, work.CoverURL,
		string(raw), time.Now().Unix()).Scan(&id)
	return id, err
}

func (a *app) resolveAwardWorkID(ctx context.Context, workID int64, source, sourceID string) (int64, int, string) {
	if workID > 0 {
		var exists bool
		if err := a.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM works WHERE id = ?)`, workID).Scan(&exists); err != nil {
			return 0, http.StatusServiceUnavailable, "暂时无法核对作品信息，请重试。"
		}
		if !exists {
			return 0, http.StatusNotFound, "这部作品暂时无法加入，请重新搜索。"
		}
		return workID, 0, ""
	}
	if !validWorkID(source, sourceID) {
		return 0, http.StatusBadRequest, "作品来源或编号无效。"
	}
	work, raw, err := a.catalog.detail(ctx, source, sourceID)
	switch {
	case errors.Is(err, errWorkNotFound):
		return 0, http.StatusNotFound, "来源中未找到该作品。"
	case err != nil:
		slog.Warn("award catalog import failed", "source", source, "error", err)
		return 0, http.StatusBadGateway, "暂时无法读取该作品，请重试。"
	}
	savedID, err := a.saveAwardCatalogWork(ctx, work, raw)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, http.StatusConflict, "年度单项奖评选已截止。"
	}
	if err != nil {
		slog.Error("award catalog save failed", "source", work.Source, "error", err)
		return 0, http.StatusServiceUnavailable, "暂时无法保存作品，请重试。"
	}
	return savedID, 0, ""
}

func (a *app) createAwardEntry(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	if !a.sameOrigin(r) {
		catalogError(w, http.StatusForbidden, "请求来源无效。")
		return
	}
	cat, ok := findAwardCategory(r.PathValue("category"))
	if !ok {
		catalogError(w, http.StatusBadRequest, "未知的单项奖类别。")
		return
	}
	var input struct {
		WorkID        int64  `json:"work_id"`
		Source        string `json:"source"`
		SourceID      string `json:"source_id"`
		CharacterName string `json:"character_name"`
		Note          string `json:"note"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		catalogError(w, http.StatusBadRequest, "提交内容格式无效。")
		return
	}

	charName := ""
	if cat.RequiresCharacter {
		charName = normalizeAwardText(input.CharacterName)
		if charName == "" || !utf8.ValidString(charName) || utf8.RuneCountInString(charName) > awardCharacterMaxRunes {
			catalogError(w, http.StatusBadRequest, "请输入 1–80 字的角色名称。")
			return
		}
	}
	note := strings.TrimSpace(input.Note)
	if !utf8.ValidString(note) || utf8.RuneCountInString(note) > awardNoteMaxRunes {
		catalogError(w, http.StatusBadRequest, "备注不能超过 120 字。")
		return
	}

	phase, err := readAwardsPhase(r.Context(), a.db)
	if err != nil {
		contestError(w, err)
		return
	}
	if !awardsOpenForPhase(phase) {
		state, err := readAwardsState(r.Context(), a.db, m.ID)
		if err != nil {
			catalogError(w, http.StatusServiceUnavailable, "暂时无法读取年度单项奖。")
			return
		}
		state.Message = "单项奖提名已截止。"
		writeCatalogJSON(w, http.StatusConflict, state)
		return
	}

	workID, errStatus, errMsg := a.resolveAwardWorkID(r.Context(), input.WorkID, input.Source, input.SourceID)
	if errStatus != 0 {
		catalogError(w, errStatus, errMsg)
		return
	}

	state, status, err := a.insertAwardEntry(r.Context(), m.ID, cat, workID, charName, note)
	if err != nil {
		slog.Error("award entry save failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法保存单项奖，请重试。")
		return
	}
	writeCatalogJSON(w, status, state)
}

func (a *app) insertAwardEntry(ctx context.Context, memberID int64, cat awardCategoryMeta, workID int64, charName, note string) (awardsState, int, error) {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return awardsState{}, 0, err
	}
	defer tx.Rollback()

	phase, err := readAwardsPhase(ctx, tx)
	if err != nil {
		return awardsState{}, 0, err
	}
	if !awardsOpenForPhase(phase) {
		state, err := readAwardsState(ctx, tx, memberID)
		state.Message = "单项奖提名已截止。"
		return state, http.StatusConflict, err
	}

	var currentCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM award_entries WHERE member_id = ? AND category = ?`, memberID, cat.Key).Scan(&currentCount); err != nil {
		return awardsState{}, 0, err
	}
	if currentCount >= cat.Limit {
		state, err := readAwardsState(ctx, tx, memberID)
		state.Message = cat.Label + "最多选择 3 个，请移除后再添加。"
		return state, http.StatusConflict, err
	}

	var duplicate bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(
		SELECT 1 FROM award_entries
		WHERE member_id = ? AND category = ? AND work_id = ? AND lower(character_name) = lower(?)
	)`, memberID, cat.Key, workID, charName).Scan(&duplicate); err != nil {
		return awardsState{}, 0, err
	}
	if duplicate {
		state, err := readAwardsState(ctx, tx, memberID)
		if cat.RequiresCharacter {
			state.Message = "该作品下的角色「" + charName + "」已在名单中。"
		} else {
			state.Message = "该作品已在「" + cat.Label + "」名单中。"
		}
		return state, http.StatusConflict, err
	}

	now := time.Now().Unix()
	if _, err := tx.ExecContext(ctx, `INSERT INTO award_entries
		(member_id, category, work_id, character_name, note, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		memberID, cat.Key, workID, charName, note, now, now); err != nil {
		return awardsState{}, 0, err
	}

	state, err := readAwardsState(ctx, tx, memberID)
	if err != nil {
		return awardsState{}, 0, err
	}
	if err := tx.Commit(); err != nil {
		return awardsState{}, 0, err
	}
	return state, http.StatusOK, nil
}

func (a *app) updateAwardEntry(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	if !a.sameOrigin(r) {
		catalogError(w, http.StatusForbidden, "请求来源无效。")
		return
	}
	cat, ok := findAwardCategory(r.PathValue("category"))
	if !ok {
		catalogError(w, http.StatusBadRequest, "未知的单项奖类别。")
		return
	}
	entryID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || entryID < 1 {
		catalogError(w, http.StatusBadRequest, "条目编号无效。")
		return
	}
	var input struct {
		CharacterName *string `json:"character_name"`
		Note          *string `json:"note"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		catalogError(w, http.StatusBadRequest, "提交内容格式无效。")
		return
	}

	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法更新，请重试。")
		return
	}
	defer tx.Rollback()

	phase, err := readAwardsPhase(r.Context(), tx)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取活动状态。")
		return
	}
	if !awardsOpenForPhase(phase) {
		state, err := readAwardsState(r.Context(), tx, m.ID)
		if err != nil {
			catalogError(w, http.StatusServiceUnavailable, "暂时无法读取单项奖。")
			return
		}
		state.Message = "单项奖提名已截止。"
		writeCatalogJSON(w, http.StatusConflict, state)
		return
	}

	var workID int64
	var curChar, curNote string
	err = tx.QueryRowContext(r.Context(), `SELECT work_id, character_name, note
		FROM award_entries WHERE id = ? AND member_id = ? AND category = ?`,
		entryID, m.ID, cat.Key).Scan(&workID, &curChar, &curNote)
	if errors.Is(err, sql.ErrNoRows) {
		catalogError(w, http.StatusNotFound, "未找到这条评选记录。")
		return
	}
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取记录。")
		return
	}

	nextChar := curChar
	if cat.RequiresCharacter && input.CharacterName != nil {
		nextChar = normalizeAwardText(*input.CharacterName)
		if nextChar == "" || !utf8.ValidString(nextChar) || utf8.RuneCountInString(nextChar) > awardCharacterMaxRunes {
			catalogError(w, http.StatusBadRequest, "请输入 1–80 字的角色名称。")
			return
		}
		var duplicate bool
		if err := tx.QueryRowContext(r.Context(), `SELECT EXISTS(
			SELECT 1 FROM award_entries
			WHERE member_id = ? AND category = ? AND work_id = ? AND lower(character_name) = lower(?) AND id != ?
		)`, m.ID, cat.Key, workID, nextChar, entryID).Scan(&duplicate); err != nil {
			catalogError(w, http.StatusServiceUnavailable, "暂时无法校验角色名。")
			return
		}
		if duplicate {
			catalogError(w, http.StatusConflict, "该作品下已有同名角色。")
			return
		}
	}

	nextNote := curNote
	if input.Note != nil {
		nextNote = strings.TrimSpace(*input.Note)
		if !utf8.ValidString(nextNote) || utf8.RuneCountInString(nextNote) > awardNoteMaxRunes {
			catalogError(w, http.StatusBadRequest, "备注不能超过 120 字。")
			return
		}
	}

	if _, err := tx.ExecContext(r.Context(), `UPDATE award_entries
		SET character_name = ?, note = ?, updated_at = ?
		WHERE id = ? AND member_id = ?`,
		nextChar, nextNote, time.Now().Unix(), entryID, m.ID); err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法保存修改。")
		return
	}
	state, err := readAwardsState(r.Context(), tx, m.ID)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取单项奖。")
		return
	}
	if err := tx.Commit(); err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法保存修改。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, state)
}

func (a *app) deleteAwardEntry(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	if !a.sameOrigin(r) {
		catalogError(w, http.StatusForbidden, "请求来源无效。")
		return
	}
	cat, ok := findAwardCategory(r.PathValue("category"))
	if !ok {
		catalogError(w, http.StatusBadRequest, "未知的单项奖类别。")
		return
	}
	entryID, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || entryID < 1 {
		catalogError(w, http.StatusBadRequest, "条目编号无效。")
		return
	}

	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法移除，请重试。")
		return
	}
	defer tx.Rollback()

	phase, err := readAwardsPhase(r.Context(), tx)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取活动状态。")
		return
	}
	if !awardsOpenForPhase(phase) {
		state, err := readAwardsState(r.Context(), tx, m.ID)
		if err != nil {
			catalogError(w, http.StatusServiceUnavailable, "暂时无法读取单项奖。")
			return
		}
		state.Message = "单项奖提名已截止。"
		writeCatalogJSON(w, http.StatusConflict, state)
		return
	}

	if _, err := tx.ExecContext(r.Context(), `DELETE FROM award_entries WHERE id = ? AND member_id = ? AND category = ?`,
		entryID, m.ID, cat.Key); err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法移除，请重试。")
		return
	}
	state, err := readAwardsState(r.Context(), tx, m.ID)
	if err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取单项奖。")
		return
	}
	if err := tx.Commit(); err != nil {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法移除，请重试。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, state)
}

func (a *app) getAwardArtwork(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	workID, err := strconv.ParseInt(r.PathValue("work"), 10, 64)
	if err != nil || workID < 1 {
		http.NotFound(w, r)
		return
	}
	var source, thumbnail string
	var raw []byte
	err = a.db.QueryRowContext(r.Context(), `SELECT w.source, w.cover_url, w.details_json
		FROM award_entries AS e
		JOIN works AS w ON w.id = e.work_id
		WHERE e.member_id = ? AND e.work_id = ?
		LIMIT 1`, m.ID, workID).Scan(&source, &thumbnail, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "作品图暂不可用。", http.StatusServiceUnavailable)
		return
	}
	a.writeArtwork(w, r, nominationArtworkURLs(source, thumbnail, raw), "private, no-store")
}

func (a *app) loadAdminAwardsData(ctx context.Context) (adminAwardsData, error) {
	phase, err := readAwardsPhase(ctx, a.db)
	if err != nil {
		return adminAwardsData{}, err
	}

	rankings := make(map[string][]adminAwardRow, len(awardCategories))
	for _, cat := range awardCategories {
		rankings[cat.Key] = []adminAwardRow{}
	}

	type bucketKey struct {
		category string
		workID   int64
		charKey  string
	}
	type bucket struct {
		row       adminAwardRow
		seenNames map[string]bool
	}
	buckets := map[bucketKey]*bucket{}
	order := []bucketKey{}
	participatingMembers := map[int64]bool{}
	totalEntries := 0

	rows, err := a.db.QueryContext(ctx, `SELECT e.category, e.work_id, e.character_name, e.note,
		m.id, m.name, w.source, w.source_id, w.title, w.original_title, w.cover_url
		FROM award_entries AS e
		JOIN members AS m ON m.id = e.member_id
		JOIN works AS w ON w.id = e.work_id
		ORDER BY e.category, e.id`)
	if err != nil {
		return adminAwardsData{}, err
	}
	defer rows.Close()

	for rows.Next() {
		var catKey, charName, note, memberName string
		var memberID int64
		var work catalogWork
		if err := rows.Scan(
			&catKey, &work.ID, &charName, &note,
			&memberID, &memberName, &work.Source, &work.SourceID, &work.Title, &work.OriginalTitle, &work.CoverURL,
		); err != nil {
			return adminAwardsData{}, err
		}
		work.SourceURL = workSourceURL(work.Source, work.SourceID)
		participatingMembers[memberID] = true
		totalEntries++

		key := bucketKey{category: catKey, workID: work.ID, charKey: strings.ToLower(charName)}
		b, ok := buckets[key]
		if !ok {
			b = &bucket{
				row: adminAwardRow{
					Category:      catKey,
					Work:          work,
					CharacterName: charName,
					Members:       []string{},
				},
				seenNames: map[string]bool{},
			}
			buckets[key] = b
			order = append(order, key)
		}
		b.row.Votes++
		if !b.seenNames[memberName] {
			b.seenNames[memberName] = true
			b.row.Members = append(b.row.Members, memberName)
		}
		if note != "" {
			b.row.Notes = append(b.row.Notes, adminAwardNote{Member: memberName, Note: note})
		}
	}
	if err := rows.Err(); err != nil {
		return adminAwardsData{}, err
	}

	for _, key := range order {
		b := buckets[key]
		slices.Sort(b.row.Members)
		rankings[key.category] = append(rankings[key.category], b.row)
	}

	for _, cat := range awardCategories {
		list := rankings[cat.Key]
		slices.SortFunc(list, func(x, y adminAwardRow) int {
			if x.Votes != y.Votes {
				return y.Votes - x.Votes
			}
			if x.CharacterName != y.CharacterName {
				return strings.Compare(x.CharacterName, y.CharacterName)
			}
			if x.Work.Title != y.Work.Title {
				return strings.Compare(x.Work.Title, y.Work.Title)
			}
			if x.Work.ID < y.Work.ID {
				return -1
			}
			if x.Work.ID > y.Work.ID {
				return 1
			}
			return 0
		})
		for i := range list {
			if i > 0 && list[i].Votes == list[i-1].Votes {
				list[i].Rank = list[i-1].Rank
			} else {
				list[i].Rank = i + 1
			}
		}
		rankings[cat.Key] = list
	}

	return adminAwardsData{
		Open:       awardsOpenForPhase(phase),
		Phase:      phase,
		Categories: slices.Clone(awardCategories),
		Rankings:   rankings,
		Totals: adminAwardsTotals{
			Members: len(participatingMembers),
			Entries: totalEntries,
		},
	}, nil
}

func (a *app) adminAwards(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	data, err := a.loadAdminAwardsData(r.Context())
	if err != nil {
		slog.Error("admin awards read failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取单项奖统计。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, data)
}

func (a *app) adminAwardsCSV(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	catFilter := r.URL.Query().Get("category")
	if catFilter != "" && catFilter != "all" {
		if _, ok := findAwardCategory(catFilter); !ok {
			http.Error(w, "未知的单项奖类别。", http.StatusBadRequest)
			return
		}
	}
	data, err := a.loadAdminAwardsData(r.Context())
	if err != nil {
		slog.Error("admin awards csv failed", "error", err)
		http.Error(w, "暂时无法读取单项奖统计。", http.StatusServiceUnavailable)
		return
	}

	filename := "yanqi-awards.csv"
	if catFilter != "" && catFilter != "all" {
		filename = "yanqi-awards-" + catFilter + ".csv"
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	if _, err := w.Write([]byte("\ufeff")); err != nil {
		return
	}
	writer := csv.NewWriter(w)
	_ = writer.Write([]string{"奖项", "名次", "票数", "角色名", "作品", "原名", "来源", "来源编号", "投票成员", "推荐曲目/简评"})

	for _, cat := range data.Categories {
		if catFilter != "" && catFilter != "all" && cat.Key != catFilter {
			continue
		}
		catLabel := cat.Label + cat.Spoiler
		for _, row := range data.Rankings[cat.Key] {
			notes := make([]string, 0, len(row.Notes))
			for _, item := range row.Notes {
				notes = append(notes, item.Member+": "+item.Note)
			}
			record := []string{
				catLabel,
				strconv.Itoa(row.Rank),
				strconv.Itoa(row.Votes),
				row.CharacterName,
				row.Work.Title,
				row.Work.OriginalTitle,
				row.Work.Source,
				row.Work.SourceID,
				strings.Join(row.Members, " / "),
				strings.Join(notes, " | "),
			}
			for i, cell := range record {
				record[i] = guardSpreadsheetCell(cell)
			}
			_ = writer.Write(record)
		}
	}
	writer.Flush()
}
