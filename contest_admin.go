package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

func (c *contestState) works() map[int64]catalogWork {
	works := make(map[int64]catalogWork, len(c.Candidates))
	for _, item := range c.Candidates {
		works[item.ID] = item.catalogWork
	}
	return works
}

func (c *contestState) tally(ctx context.Context, tx *sql.Tx) error {
	if c.Phase != "audition" && c.Phase != "voting" {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT submitted FROM contest_ballots WHERE stage=? AND submitted IS NOT NULL`, c.Phase)
	if err != nil {
		return err
	}
	defer rows.Close()
	votes := map[int64]int{}
	var count int
	var ballots [][][]int64
	for rows.Next() {
		var raw string
		if err = rows.Scan(&raw); err != nil {
			return err
		}
		var b ballot
		if err = json.Unmarshal([]byte(raw), &b); err != nil {
			return err
		}
		count++
		if c.Phase == "audition" {
			for _, g := range b.Groups {
				for _, id := range g {
					votes[id]++
				}
			}
		} else {
			ballots = append(ballots, b.Groups)
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if c.Phase == "audition" {
		c.AuditionBallots = count
		c.Standings, c.FinalGroups = qualify(c.Candidates, c.Groups, votes)
	} else {
		c.VotingBallots = count
		var finalists []catalogWork
		byID := c.stageWorks("voting")
		for _, g := range c.FinalGroups {
			for _, id := range g {
				finalists = append(finalists, byID[id])
			}
		}
		c.Results = rankWorks(finalists, ballots)
	}
	return nil
}

func (c *contestState) change(ctx context.Context, tx *sql.Tx, cmd adminAction) error {
	if c.Revision != cmd.Revision {
		return conflict("活动已更新，请刷新后重试。")
	}
	if (c.Phase == "qualified" && cmd.Action == "open_voting" || c.Phase == "closed" && cmd.Action == "publish") && !cmd.Reviewed {
		return conflict("请先核对本轮名单，再确认结束整理期。")
	}
	if cmd.Action == "ignore" && (c.Phase == "qualified" || c.Phase == "voting" || c.Phase == "closed") {
		if err := c.suggestions(ctx, tx); err != nil {
			return err
		}
		for _, p := range c.Suggestions {
			if p.Left == cmd.Left && p.Right == cmd.Right {
				c.Ignored = append(c.Ignored, p)
				return nil
			}
		}
		return invalid("请重新读取待核对作品。")
	}
	switch cmd.Action {
	case "freeze":
		if c.Phase != "nomination" {
			return conflict("提名已截止。")
		}
		return c.freeze(ctx, tx)
	case "reopen":
		if c.Phase != "review" {
			return conflict("海选开放后无法修改提名。")
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM contest_nominees"); err != nil {
			return err
		}
		*c = contestState{Phase: "nomination", Revision: c.Revision, Min: c.Min, Max: c.Max, Count: c.Count}
	case "open_audition":
		if c.Phase != "review" {
			return conflict("请先截止提名并整理候选。")
		}
		if len(c.Candidates) < 48 {
			return invalid(fmt.Sprintf("还缺 %d 部有效候选，请检查合并或重新开放提名。", 48-len(c.Candidates)))
		}
		if len(c.Groups) != c.Count {
			return invalid("分组不完整。")
		}
		for _, g := range c.Groups {
			if len(g) < 48/c.Count || len(g) < c.Max {
				return invalid("组内候选不足以满足晋级或选择数量，请调整设置。")
			}
		}
		c.Phase = "audition"
	case "close_audition":
		if c.Phase != "audition" {
			return conflict("当前没有开放海选。")
		}
		if err := c.tally(ctx, tx); err != nil {
			return err
		}
		if c.AuditionBallots == 0 || len(c.FinalGroups) != 4 {
			return invalid("海选还没有完整选票或晋级作品不足。")
		}
		c.Ignored = nil
		c.Phase = "qualified"
	case "open_voting":
		if c.Phase != "qualified" {
			return conflict("请先完成海选结算。")
		}
		c.Phase = "voting"
	case "close_voting":
		if c.Phase != "voting" {
			return conflict("当前没有开放排名投票。")
		}
		if err := c.tally(ctx, tx); err != nil {
			return err
		}
		if c.VotingBallots == 0 || len(c.Results) < 40 {
			return invalid("排名投票还没有完整选票。")
		}
		c.Ignored = nil
		c.Phase = "closed"
	case "publish":
		if c.Phase != "closed" {
			return conflict("请先截止排名投票。")
		}
		c.Phase = "published"
	default:
		return c.edit(ctx, tx, cmd)
	}
	return nil
}

func (a *app) contestAdmin(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	var cmd adminAction
	if r.Method == "POST" && !a.readContestBody(w, r, &cmd) {
		return
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		contestError(w, err)
		return
	}
	defer tx.Rollback()
	c, err := readContest(ctx, tx)
	if err == nil && r.Method == "POST" {
		if err = c.change(ctx, tx, cmd); err == nil {
			err = c.save(ctx, tx)
		}
	}
	if err == nil && (c.Phase == "review" || c.Phase == "qualified" || c.Phase == "voting" || c.Phase == "closed") {
		err = c.suggestions(ctx, tx)
	}
	if err == nil {
		err = c.tally(ctx, tx)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		contestError(w, err)
		return
	}
	writeCatalogJSON(w, 200, c)
}

func (a *app) exportContest(w http.ResponseWriter, r *http.Request) {
	admin := r.URL.Path == "/api/admin/contest.csv"
	kind := "voting"
	if admin {
		if _, ok := a.adminMember(w, r); !ok {
			return
		}
		kind = r.URL.Query().Get("kind")
	} else if !a.catalogSignedIn(w, r) {
		return
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		contestError(w, err)
		return
	}
	defer tx.Rollback()
	c, err := readContest(ctx, tx)
	if err == nil && admin {
		err = c.tally(ctx, tx)
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		contestError(w, err)
		return
	}
	if !admin && c.Phase != "published" {
		catalogError(w, 403, "结果尚未发布。")
		return
	}
	var records [][]string
	n := strconv.Itoa
	switch kind {
	case "audition":
		if len(c.Standings) == 0 {
			catalogError(w, 409, "尚无海选结果。")
			return
		}
		works := map[int64]contestant{}
		for _, item := range c.Candidates {
			works[item.ID] = item
		}
		records = append(records, []string{"组别", "名次", "作品", "海选票数", "独立提名人数", "签位", "晋级", "候选编号", "抽签种子", "来源"})
		for i, g := range c.Standings {
			for _, s := range g {
				item := works[s.ID]
				pass := "否"
				if s.Qualified {
					pass = "是"
				}
				var refs []string
				for _, src := range item.Sources {
					refs = append(refs, src.Source+":"+src.SourceID)
				}
				records = append(records, []string{string(rune('A' + i)), n(s.Rank), item.Title, n(s.Votes), n(item.Nominations), n(item.Lot), pass, strconv.FormatInt(item.ID, 10), c.Seed, strings.Join(refs, " / ")})
			}
		}
	case "audition_voters", "voting_voters":
		stage := strings.TrimSuffix(kind, "_voters")
		report, reportErr := readVoterReport(ctx, a.db, c.Phase, stage)
		if reportErr != nil {
			contestError(w, reportErr)
			return
		}
		header := []string{"成员", "状态", "提交时间", "有未提交改动"}
		count := c.Count
		if stage == "voting" {
			count = 4
		}
		for i := 0; i < count; i++ {
			header = append(header, string(rune('A'+i))+"组选择")
		}
		records = append(records, header)
		works := c.stageWorks(stage)
		for _, voter := range report.Voters {
			if voter.Status == "none" {
				continue
			}
			effective := voter.Submitted
			if effective == nil {
				effective = voter.Draft
			}
			row := []string{voter.Name, voterStatusName(voter.Status), formatBallotTime(voter.SubmittedAt), yesNo(voter.Modified)}
			for i := 0; i < count; i++ {
				if stage == "audition" {
					row = append(row, ballotGroupTitles(effective, i, works))
					continue
				}
				var titles []string
				for j, id := range effective.Groups[i] {
					titles = append(titles, fmt.Sprintf("%c · %s", "SABC"[j/3], works[id].Title))
				}
				row = append(row, joinTitles(titles))
			}
			records = append(records, row)
		}
	case "voting":
		if len(c.Results) == 0 {
			catalogError(w, 409, "尚无投票结果。")
			return
		}
		records = append(records, []string{"名次", "作品", "总分", "S", "A", "B", "C", "入选十二盐器", "有效选票"})
		for _, s := range c.Results {
			pass := "否"
			if s.Rank <= 12 {
				pass = "是"
			}
			records = append(records, []string{n(s.Rank), s.Work.Title, n(s.Points), n(s.S), n(s.A), n(s.B), n(s.C), pass, n(c.VotingBallots)})
		}
	default:
		catalogError(w, 400, "未知的导出类型。")
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="yanqi-`+strings.ReplaceAll(kind, "_", "-")+`.csv"`)
	if _, err = w.Write([]byte("\ufeff")); err != nil {
		return
	}
	writer := csv.NewWriter(w)
	for _, row := range records {
		for col, value := range row {
			row[col] = guardSpreadsheetCell(strings.TrimSpace(value))
		}
		if err = writer.Write(row); err != nil {
			return
		}
	}
	writer.Flush()
}
