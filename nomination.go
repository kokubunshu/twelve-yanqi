package main

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
)

const nominationDraftLimit = 12

type nominationDraft struct {
	Works   []catalogWork `json:"works"`
	Message string        `json:"message,omitempty"`
}

type draftQueryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func readNominationDraft(ctx context.Context, db draftQueryer, memberID int64) (nominationDraft, error) {
	rows, err := db.QueryContext(ctx, `SELECT w.id, w.source, w.source_id, w.title, w.original_title, w.cover_url
		FROM nomination_draft_works AS d JOIN works AS w ON w.id = d.work_id
		WHERE d.member_id = ? ORDER BY d.id`, memberID)
	if err != nil {
		return nominationDraft{}, err
	}
	defer rows.Close()
	draft := nominationDraft{Works: []catalogWork{}}
	for rows.Next() {
		var work catalogWork
		if err := rows.Scan(&work.ID, &work.Source, &work.SourceID, &work.Title, &work.OriginalTitle, &work.CoverURL); err != nil {
			return nominationDraft{}, err
		}
		work.SourceURL = workSourceURL(work.Source, work.SourceID)
		draft.Works = append(draft.Works, work)
	}
	return draft, rows.Err()
}

func (a *app) getNominationDraft(w http.ResponseWriter, r *http.Request) {
	member, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	draft, err := readNominationDraft(r.Context(), a.db, member.ID)
	if err != nil {
		slog.Error("nomination draft read failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取名单，请重试。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, draft)
}

func (a *app) changeNominationDraft(w http.ResponseWriter, r *http.Request) {
	member, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	if !a.sameOrigin(r) {
		catalogError(w, http.StatusForbidden, "请求来源无效。")
		return
	}
	workID, err := strconv.ParseInt(r.PathValue("work"), 10, 64)
	if err != nil || workID < 1 {
		catalogError(w, http.StatusBadRequest, "作品编号无效。")
		return
	}
	draft, status, err := a.saveNominationChange(r.Context(), member.ID, workID, r.Method == http.MethodPut)
	if err != nil {
		slog.Error("nomination draft save failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法保存名单，请重试。")
		return
	}
	writeCatalogJSON(w, status, draft)
}

func (a *app) saveNominationChange(ctx context.Context, memberID, workID int64, add bool) (nominationDraft, int, error) {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return nominationDraft{}, 0, err
	}
	defer tx.Rollback()
	var phase string
	if err := tx.QueryRowContext(ctx, "SELECT phase FROM contest WHERE id=1").Scan(&phase); err != nil {
		return nominationDraft{}, 0, err
	}
	if phase != "nomination" {
		draft, err := readNominationDraft(ctx, tx, memberID)
		draft.Message = "提名已截止，名单已冻结。"
		return draft, http.StatusConflict, err
	}
	if add {
		_, err = tx.ExecContext(ctx, `INSERT INTO nomination_draft_works (member_id, work_id)
			SELECT ?, id FROM works WHERE id = ?
				AND (SELECT COUNT(*) FROM nomination_draft_works WHERE member_id = ?) < ?
			ON CONFLICT (member_id, work_id) DO NOTHING`, memberID, workID, memberID, nominationDraftLimit)
	} else {
		_, err = tx.ExecContext(ctx, `DELETE FROM nomination_draft_works WHERE member_id = ? AND work_id = ?`, memberID, workID)
	}
	if err != nil {
		return nominationDraft{}, 0, err
	}
	draft, err := readNominationDraft(ctx, tx, memberID)
	if err != nil {
		return nominationDraft{}, 0, err
	}
	status := http.StatusOK
	if add && !slices.ContainsFunc(draft.Works, func(work catalogWork) bool { return work.ID == workID }) {
		var exists bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM works WHERE id = ?)`, workID).Scan(&exists); err != nil {
			return nominationDraft{}, 0, err
		}
		status, draft.Message = http.StatusNotFound, "这部作品暂时无法加入，请重新搜索。"
		if exists {
			status, draft.Message = http.StatusConflict, "名单已满 12 部，请移除一部后再添加。"
		}
	}
	if err := tx.Commit(); err != nil {
		return nominationDraft{}, 0, err
	}
	return draft, status, nil
}
