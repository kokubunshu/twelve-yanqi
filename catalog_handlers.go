package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type catalogSearchGroup struct {
	Source      string        `json:"source"`
	Works       []catalogWork `json:"works"`
	Unavailable bool          `json:"unavailable,omitempty"`
}

func (a *app) catalogSignedIn(w http.ResponseWriter, r *http.Request) bool {
	_, ok := a.catalogMember(w, r)
	return ok
}

func (a *app) catalogMember(w http.ResponseWriter, r *http.Request) (member, bool) {
	m, err := a.lookupSession(r.Context(), a.readCookie(r, sessionCookie))
	if err == nil {
		return m, true
	}
	if errors.Is(err, sql.ErrNoRows) {
		catalogError(w, http.StatusUnauthorized, "请先使用 VNF 登录。")
	} else {
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取登录状态。")
	}
	return member{}, false
}

func (a *app) searchCatalog(w http.ResponseWriter, r *http.Request) {
	if !a.catalogSignedIn(w, r) {
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if query == "" || !utf8.ValidString(query) || utf8.RuneCountInString(query) > 120 {
		catalogError(w, http.StatusBadRequest, "请输入 1–120 字的作品关键词。")
		return
	}
	var sources []string
	switch source := r.URL.Query().Get("source"); source {
	case "", "all":
		sources = []string{bangumi, vndb}
	case bangumi, vndb:
		sources = []string{source}
	default:
		catalogError(w, http.StatusBadRequest, "请选择 Bangumi 或 VNDB。")
		return
	}
	groups := make([]catalogSearchGroup, len(sources))
	var jobs sync.WaitGroup
	for i, source := range sources {
		jobs.Add(1)
		go func() {
			defer jobs.Done()
			works, err := a.catalog.search(r.Context(), source, query)
			if err != nil {
				slog.Warn("catalog search failed", "source", source, "error", err)
				works = []catalogWork{}
			}
			groups[i] = catalogSearchGroup{Source: source, Works: works, Unavailable: err != nil}
		}()
	}
	jobs.Wait()
	status := http.StatusBadGateway
	for _, group := range groups {
		if !group.Unavailable {
			status = http.StatusOK
			break
		}
	}
	writeCatalogJSON(w, status, struct {
		Sources []catalogSearchGroup `json:"sources"`
	}{groups})
}

func (a *app) importCatalogWork(w http.ResponseWriter, r *http.Request) {
	if !a.catalogSignedIn(w, r) {
		return
	}
	if !a.sameOrigin(r) {
		catalogError(w, http.StatusForbidden, "请求来源无效。")
		return
	}
	var phase string
	if err := a.db.QueryRowContext(r.Context(), "SELECT phase FROM contest WHERE id=1").Scan(&phase); err != nil {
		contestError(w, err)
		return
	}
	if phase != "nomination" {
		catalogError(w, 409, "提名已截止。")
		return
	}
	input := struct {
		Source   string `json:"source"`
		SourceID string `json:"source_id"`
	}{}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF || !validWorkID(input.Source, input.SourceID) {
		catalogError(w, http.StatusBadRequest, "作品来源或编号无效。")
		return
	}
	work, raw, err := a.catalog.detail(r.Context(), input.Source, input.SourceID)
	switch {
	case errors.Is(err, errWorkNotFound):
		catalogError(w, http.StatusNotFound, "来源中未找到该作品。")
		return
	case err != nil:
		slog.Warn("catalog import failed", "source", input.Source, "error", err)
		catalogError(w, http.StatusBadGateway, "暂时无法读取该作品，请重试。")
		return
	}
	work.ID, err = a.saveCatalogWork(r.Context(), work, raw)
	if errors.Is(err, sql.ErrNoRows) {
		catalogError(w, 409, "提名已截止。")
		return
	}
	if err != nil {
		slog.Error("catalog work save failed", "source", work.Source, "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法保存作品，请重试。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, work)
}

func (a *app) saveCatalogWork(ctx context.Context, work catalogWork, raw json.RawMessage) (int64, error) {
	var id int64
	err := a.db.QueryRowContext(ctx, `INSERT INTO works
		(source, source_id, title, original_title, cover_url, details_json, updated_at)
		SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT phase FROM contest WHERE id=1)='nomination'
		ON CONFLICT(source, source_id) DO UPDATE SET
			title = excluded.title, original_title = excluded.original_title,
			cover_url = excluded.cover_url, details_json = excluded.details_json,
			updated_at = excluded.updated_at
		RETURNING id`, work.Source, work.SourceID, work.Title, work.OriginalTitle, work.CoverURL,
		string(raw), time.Now().Unix()).Scan(&id)
	return id, err
}

func catalogError(w http.ResponseWriter, status int, message string) {
	writeCatalogJSON(w, status, map[string]string{"message": message})
}

func writeCatalogJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
