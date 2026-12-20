package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"slices"
	"time"
)

type memberBallot struct {
	Name        string  `json:"name"`
	Eligible    bool    `json:"eligible"`
	Status      string  `json:"status"`
	Revision    int     `json:"revision"`
	SubmittedAt int64   `json:"submitted_at,omitempty"`
	Submitted   *ballot `json:"submitted,omitempty"`
	Draft       *ballot `json:"draft,omitempty"`
	Modified    bool    `json:"modified"`
}

type voterReport struct {
	Phase           string         `json:"phase"`
	Stage           string         `json:"stage"`
	TotalMembers    int            `json:"total_members"`
	EligibleMembers int            `json:"eligible_members"`
	Submitted       int            `json:"submitted"`
	Draft           int            `json:"draft"`
	NotStarted      int            `json:"not_started"`
	Modified        int            `json:"modified"`
	Voters          []memberBallot `json:"voters"`
}

type ballotQueryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func sameAuditionChoices(left, right ballot) bool {
	if len(left.Groups) != len(right.Groups) {
		return false
	}
	for i := range left.Groups {
		a := slices.Clone(left.Groups[i])
		b := slices.Clone(right.Groups[i])
		slices.Sort(a)
		slices.Sort(b)
		if !slices.Equal(a, b) {
			return false
		}
	}
	return true
}

func readVoterReport(ctx context.Context, query ballotQueryer, phase, stage string) (voterReport, error) {
	report := voterReport{Phase: phase, Stage: stage, Voters: []memberBallot{}}
	rows, err := query.QueryContext(ctx, `SELECT m.name,
		(SELECT COUNT(*) FROM nomination_draft_works AS d WHERE d.member_id = m.id) >= 3,
		b.revision, b.submitted_at, b.draft, b.submitted
		FROM members AS m
		LEFT JOIN contest_ballots AS b ON b.member_id = m.id AND b.stage = ?
		ORDER BY m.name COLLATE NOCASE, m.id`, stage)
	if err != nil {
		return voterReport{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			item                   memberBallot
			eligible               int
			revision, submittedAt  sql.NullInt64
			draftRaw, submittedRaw sql.NullString
		)
		if err = rows.Scan(&item.Name, &eligible, &revision, &submittedAt, &draftRaw, &submittedRaw); err != nil {
			return voterReport{}, err
		}
		item.Eligible = eligible != 0
		item.Revision = int(revision.Int64)
		item.SubmittedAt = submittedAt.Int64
		if draftRaw.Valid && draftRaw.String != "" {
			var draft ballot
			if err = json.Unmarshal([]byte(draftRaw.String), &draft); err != nil {
				return voterReport{}, err
			}
			item.Draft = &draft
		}
		if submittedRaw.Valid && submittedRaw.String != "" {
			var submitted ballot
			if err = json.Unmarshal([]byte(submittedRaw.String), &submitted); err != nil {
				return voterReport{}, err
			}
			item.Submitted = &submitted
		}
		switch {
		case item.Submitted != nil:
			item.Status = "submitted"
			item.Modified = item.Draft != nil && !sameAuditionChoices(*item.Submitted, *item.Draft)
			if stage == "voting" && item.Draft != nil {
				item.Modified = !slices.EqualFunc(item.Submitted.Groups, item.Draft.Groups, slices.Equal[[]int64])
			}
			report.Submitted++
			if item.Modified {
				report.Modified++
			}
		case item.Draft != nil:
			item.Status = "draft"
			report.Draft++
		default:
			item.Status = "none"
			report.NotStarted++
		}
		if item.Eligible {
			report.EligibleMembers++
		}
		report.TotalMembers++
		report.Voters = append(report.Voters, item)
	}
	return report, rows.Err()
}

func (a *app) contestBallots(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	var phase string
	if err := a.db.QueryRowContext(r.Context(), "SELECT phase FROM contest WHERE id=1").Scan(&phase); err != nil {
		contestError(w, err)
		return
	}
	stage := r.URL.Query().Get("stage")
	if stage == "" {
		stage = "audition"
	}
	if stage != "audition" && stage != "voting" {
		catalogError(w, 400, "未知投票阶段。")
		return
	}
	report, err := readVoterReport(r.Context(), a.db, phase, stage)
	if err != nil {
		contestError(w, err)
		return
	}
	writeCatalogJSON(w, http.StatusOK, report)
}

func formatBallotTime(unix int64) string {
	if unix <= 0 {
		return ""
	}
	return time.Unix(unix, 0).Format("2006-01-02 15:04:05")
}

func ballotGroupTitles(b *ballot, group int, works map[int64]catalogWork) string {
	if b == nil || group < 0 || group >= len(b.Groups) {
		return ""
	}
	titles := make([]string, 0, len(b.Groups[group]))
	for _, id := range b.Groups[group] {
		if work, ok := works[id]; ok {
			titles = append(titles, work.Title)
		}
	}
	slices.Sort(titles)
	return joinTitles(titles)
}

func joinTitles(titles []string) string {
	if len(titles) == 0 {
		return ""
	}
	result := titles[0]
	for _, title := range titles[1:] {
		result += " / " + title
	}
	return result
}

func yesNo(value bool) string {
	if value {
		return "是"
	}
	return "否"
}

func voterStatusName(status string) string {
	switch status {
	case "submitted":
		return "已提交"
	case "draft":
		return "草稿"
	default:
		return "未投票"
	}
}
