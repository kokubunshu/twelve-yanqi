package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
)

// 盐城工学院橘柚视觉小说同好会。社团编号与国家取自 VNFest 的 data/clubs.json，
// VNF 侧只回传这个社团的管理身份，所以这里写死同一组值。
const (
	adminClubID      = 114
	adminClubCountry = "china"
)

// normalizeClubRole 只接受该社团的管理员与负责人，其余一律视为无权限。
func normalizeClubRole(role string) string {
	switch role {
	case "manager", "representative":
		return role
	default:
		return ""
	}
}

type adminWork struct {
	ID            int64    `json:"id"`
	Source        string   `json:"source"`
	SourceID      string   `json:"source_id"`
	Title         string   `json:"title"`
	OriginalTitle string   `json:"original_title"`
	CoverURL      string   `json:"cover_url"`
	SourceURL     string   `json:"source_url"`
	Nominations   int      `json:"nominations"`
	Members       []string `json:"members"`
}

// 成员名下的作品缩略图，管理页面按海报墙排布。
type adminMemberWork struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	CoverURL string `json:"cover_url"`
}

type adminMemberRow struct {
	ID    int64             `json:"id"`
	Name  string            `json:"name"`
	Count int               `json:"nominations"`
	Works []adminMemberWork `json:"works"`
}

type adminTotals struct {
	Members     int `json:"members"`
	Works       int `json:"works"`
	Nominations int `json:"nominations"`
}

type adminData struct {
	Stages  []eventStage     `json:"stages"`
	Works   []adminWork      `json:"works"`
	Members []adminMemberRow `json:"members"`
	Totals  adminTotals      `json:"totals"`
}

// adminMember 是管理页面与所有管理接口共用的入口校验：没有会话 401，
// 读取会话失败 503，不是该社团管理员或负责人 403。
func (a *app) adminMember(w http.ResponseWriter, r *http.Request) (member, bool) {
	m, err := a.lookupSession(r.Context(), a.readCookie(r, sessionCookie))
	switch {
	case errors.Is(err, sql.ErrNoRows):
		http.Error(w, "请先使用 VNF 登录。", http.StatusUnauthorized)
	case err != nil:
		http.Error(w, "暂时无法读取登录状态。", http.StatusServiceUnavailable)
	case normalizeClubRole(m.ClubRole) == "":
		http.Error(w, "仅盐城工学院橘柚视觉小说同好会的管理员与负责人可以查看。", http.StatusForbidden)
	default:
		return m, true
	}
	return member{}, false
}

func (a *app) loadAdminData(ctx context.Context) (adminData, error) {
	stages, _, err := a.currentStages(ctx)
	if err != nil {
		return adminData{}, err
	}
	data := adminData{
		Stages:  stages,
		Works:   []adminWork{},
		Members: []adminMemberRow{},
	}
	works, err := a.adminWorks(ctx)
	if err != nil {
		return adminData{}, err
	}
	members, err := a.adminMembers(ctx)
	if err != nil {
		return adminData{}, err
	}
	data.Works, data.Members = works, members
	data.Totals.Members = len(members)
	data.Totals.Works = len(works)
	for _, work := range works {
		data.Totals.Nominations += work.Nominations
	}
	return data, nil
}

// 查询必须逐条读完再发下一条：连接池只有一条连接，嵌套查询会死锁。
func (a *app) adminWorks(ctx context.Context) ([]adminWork, error) {
	rows, err := a.db.QueryContext(ctx, `SELECT w.id, w.source, w.source_id, w.title, w.original_title, w.cover_url, COUNT(d.member_id)
		FROM works AS w JOIN nomination_draft_works AS d ON d.work_id = w.id
		GROUP BY w.id ORDER BY COUNT(d.member_id) DESC, w.title`)
	if err != nil {
		return nil, err
	}
	works := []adminWork{}
	index := map[int64]int{}
	for rows.Next() {
		var work adminWork
		if err := rows.Scan(&work.ID, &work.Source, &work.SourceID, &work.Title, &work.OriginalTitle,
			&work.CoverURL, &work.Nominations); err != nil {
			rows.Close()
			return nil, err
		}
		work.SourceURL = workSourceURL(work.Source, work.SourceID)
		work.Members = []string{}
		index[work.ID] = len(works)
		works = append(works, work)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	names, err := a.db.QueryContext(ctx, `SELECT d.work_id, m.name FROM nomination_draft_works AS d
		JOIN members AS m ON m.id = d.member_id ORDER BY d.work_id, m.name`)
	if err != nil {
		return nil, err
	}
	defer names.Close()
	for names.Next() {
		var workID int64
		var name string
		if err := names.Scan(&workID, &name); err != nil {
			return nil, err
		}
		if position, ok := index[workID]; ok {
			works[position].Members = append(works[position].Members, name)
		}
	}
	return works, names.Err()
}

func (a *app) adminMembers(ctx context.Context) ([]adminMemberRow, error) {
	rows, err := a.db.QueryContext(ctx, `SELECT m.id, m.name, COUNT(d.work_id) FROM members AS m
		LEFT JOIN nomination_draft_works AS d ON d.member_id = m.id
		GROUP BY m.id ORDER BY m.name`)
	if err != nil {
		return nil, err
	}
	members := []adminMemberRow{}
	index := map[int64]int{}
	for rows.Next() {
		var row adminMemberRow
		if err := rows.Scan(&row.ID, &row.Name, &row.Count); err != nil {
			rows.Close()
			return nil, err
		}
		row.Works = []adminMemberWork{}
		index[row.ID] = len(members)
		members = append(members, row)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	titles, err := a.db.QueryContext(ctx, `SELECT d.member_id, w.id, w.title, w.cover_url FROM nomination_draft_works AS d
		JOIN works AS w ON w.id = d.work_id ORDER BY d.member_id, d.id`)
	if err != nil {
		return nil, err
	}
	defer titles.Close()
	for titles.Next() {
		var memberID int64
		var work adminMemberWork
		if err := titles.Scan(&memberID, &work.ID, &work.Title, &work.CoverURL); err != nil {
			return nil, err
		}
		if position, ok := index[memberID]; ok {
			members[position].Works = append(members[position].Works, work)
		}
	}
	return members, titles.Err()
}

func (a *app) adminIndex(w http.ResponseWriter, r *http.Request) {
	m, ok := a.adminMember(w, r)
	if !ok {
		return
	}
	data, err := a.loadAdminData(r.Context())
	if err != nil {
		slog.Error("admin overview failed", "error", err)
		http.Error(w, "暂时无法读取活动数据。", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = adminPage.Execute(w, struct {
		Name string
		Data adminData
	}{m.Name, data})
}

func (a *app) adminOverview(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	data, err := a.loadAdminData(r.Context())
	if err != nil {
		slog.Error("admin overview failed", "error", err)
		catalogError(w, http.StatusServiceUnavailable, "暂时无法读取活动数据。")
		return
	}
	writeCatalogJSON(w, http.StatusOK, data)
}

func (a *app) adminExport(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	data, err := a.loadAdminData(r.Context())
	if err != nil {
		slog.Error("admin export failed", "error", err)
		http.Error(w, "暂时无法读取活动数据。", http.StatusServiceUnavailable)
		return
	}
	var filename string
	var header []string
	var records [][]string
	switch r.URL.Query().Get("kind") {
	case "works":
		filename = "yanqi-nominated-works.csv"
		header = []string{"作品", "原名", "来源", "来源编号", "提名人数", "提名成员"}
		for _, work := range data.Works {
			records = append(records, []string{work.Title, work.OriginalTitle, work.Source, work.SourceID,
				strconv.Itoa(work.Nominations), strings.Join(work.Members, " / ")})
		}
	case "members":
		filename = "yanqi-nominators.csv"
		header = []string{"成员", "提名数", "提名作品"}
		for _, row := range data.Members {
			titles := make([]string, 0, len(row.Works))
			for _, work := range row.Works {
				titles = append(titles, work.Title)
			}
			records = append(records, []string{row.Name, strconv.Itoa(row.Count), strings.Join(titles, " / ")})
		}
	default:
		http.Error(w, "未知的导出类型。", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	if _, err := w.Write([]byte("\ufeff")); err != nil {
		return
	}
	writer := csv.NewWriter(w)
	_ = writer.Write(header)
	for _, record := range records {
		for i, cell := range record {
			record[i] = guardSpreadsheetCell(cell)
		}
		_ = writer.Write(record)
	}
	writer.Flush()
}

// 表格软件会把 = + - @ 开头的单元格当成公式执行，导出时统一加前缀。
func guardSpreadsheetCell(value string) string {
	if value == "" {
		return value
	}
	switch value[0] {
	case '=', '+', '-', '@':
		return "'" + value
	default:
		return value
	}
}
