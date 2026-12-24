package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
)

type ballot struct {
	Groups  [][]int64 `json:"groups"`
	Answers []string  `json:"answers,omitempty"`
	Picks   [][]int64 `json:"picks,omitempty"`
	Timed   bool      `json:"timed,omitempty"`
}
type ballotView struct {
	Phase     string          `json:"phase"`
	Min       int             `json:"min"`
	Max       int             `json:"max"`
	Revision  int             `json:"revision"`
	Groups    [][]catalogWork `json:"groups"`
	Draft     *ballot         `json:"draft"`
	Submitted *ballot         `json:"submitted"`
	Results   []scoreRow      `json:"results,omitempty"`
	Ballots   int             `json:"ballots,omitempty"`
}

// The same user always compares the same pairs after a reload. This ordering
// does not expose nomination counts, seeding order or other voters' choices.
func (c contestState) ballotIDs(stage string, memberID int64) [][]int64 {
	groups := c.Groups
	if stage == "voting" {
		groups = c.FinalGroups
	}
	out := make([][]int64, len(groups))
	for i, g := range groups {
		keys := make(map[int64]string, len(g))
		for _, id := range g {
			keys[id] = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%d:%d", c.Seed, stage, memberID, id))))
		}
		out[i] = slices.Clone(g)
		slices.SortFunc(out[i], func(a, b int64) int { return strings.Compare(keys[a], keys[b]) })
	}
	return out
}

func (c contestState) view(ctx context.Context, tx *sql.Tx, stage string, memberID int64) (ballotView, error) {
	v := ballotView{Phase: c.Phase, Min: c.Min, Max: c.Max}
	if c.Phase == "published" && stage == "voting" {
		v.Results = c.Results
		v.Ballots = c.VotingBallots
	}
	if c.Phase == stage {
		works := c.stageWorks(stage)
		for _, g := range c.ballotIDs(stage, memberID) {
			group := make([]catalogWork, len(g))
			for k, id := range g {
				group[k] = works[id]
			}
			v.Groups = append(v.Groups, group)
		}
	}
	var draft string
	var submitted sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT revision,draft,submitted FROM contest_ballots WHERE member_id=? AND stage=?`, memberID, stage).Scan(&v.Revision, &draft, &submitted)
	if errors.Is(err, sql.ErrNoRows) {
		return v, nil
	}
	if err != nil {
		return v, err
	}
	if err = json.Unmarshal([]byte(draft), &v.Draft); err != nil {
		return v, err
	}
	if submitted.Valid {
		err = json.Unmarshal([]byte(submitted.String), &v.Submitted)
	}
	return v, err
}

func subsetOfGroup(ids, selected []int64) bool {
	if len(selected) > len(ids) {
		return false
	}
	set := make(map[int64]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	for _, id := range selected {
		if !set[id] {
			return false
		}
		delete(set, id)
	}
	return true
}

func (c contestState) validateBallot(stage string, memberID int64, b ballot, submit bool) error {
	if c.Phase != stage {
		return conflict("本阶段暂未开放或已截止，请刷新查看状态。")
	}
	ids := c.ballotIDs(stage, memberID)
	if len(b.Groups) != len(ids) {
		return invalid("请检查所有分组。")
	}
	if stage == "audition" {
		if len(b.Answers) > 0 || len(b.Picks) > 0 || b.Timed {
			return invalid("海选不支持对比数据。")
		}
		for i, g := range b.Groups {
			if len(g) > c.Max || submit && len(g) < c.Min {
				return invalid(fmt.Sprintf("每组须选 %d–%d 部。", c.Min, c.Max))
			}
			if !subsetOfGroup(ids[i], g) {
				return invalid("请勿跨组或重复选择作品。")
			}
		}
		return nil
	}
	if len(ids) != 4 || len(b.Answers) != 4 || len(b.Picks) != 0 && len(b.Picks) != 4 {
		return invalid("请提供四组比较进度。")
	}
	for i, g := range b.Groups {
		if submit && len(g) != len(ids[i]) {
			return invalid("请先完成四组比较和分档。")
		}
		if len(b.Picks) > 0 && !subsetOfGroup(ids[i], b.Picks[i]) {
			return invalid("并列分档记录无效。")
		}
		if b.Answers[i] == "adjusted" && len(ids[i]) < 12 && len(g) == len(ids[i]) && subsetOfGroup(ids[i], g) {
			continue // checked against the stored draft by the handler
		}
		if !checkComparison(ids[i], b.Answers[i], g) {
			return invalid(fmt.Sprintf("%c 组的分档与比较结果不一致。", 'A'+i))
		}
	}
	return nil
}

// Incomplete saves retain the last complete vote. Both versions share a revision.
func saveBallot(ctx context.Context, tx *sql.Tx, stage string, memberID int64, b ballot, revision int, submit bool) error {
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	var effective, stamp any
	if submit {
		effective = string(raw)
		stamp = time.Now().Unix()
	}
	var current int
	err = tx.QueryRowContext(ctx, `SELECT revision FROM contest_ballots WHERE member_id=? AND stage=?`, memberID, stage).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if current != revision {
		return conflict("这张选票已有较新的版本，请重新读取。")
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO contest_ballots(member_id,stage,revision,draft,submitted,submitted_at) VALUES(?,?,?,?,?,?)
 ON CONFLICT(stage,member_id) DO UPDATE SET revision=excluded.revision,draft=excluded.draft,
 submitted=COALESCE(excluded.submitted,contest_ballots.submitted),
 submitted_at=COALESCE(excluded.submitted_at,contest_ballots.submitted_at)`, memberID, stage, current+1, string(raw), effective, stamp)
	return err
}

func (a *app) ballotHandler(stage string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		member, ok := a.catalogMember(w, r)
		if !ok {
			return
		}
		var input struct {
			ballot
			Revision int `json:"revision"`
		}
		write := r.Method == "PUT" || r.Method == "POST"
		if write && !a.readContestBody(w, r, &input) {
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
		var result any
		if err == nil {
			if write {
				submit := r.Method == "POST"
				if err = c.validateBallot(stage, member.ID, input.ballot, submit); err == nil {
					if slices.Contains(input.Answers, "adjusted") {
						var prior ballotView
						prior, err = c.view(ctx, tx, stage, member.ID)
						if err == nil {
							for i, answer := range input.Answers {
								if answer == "adjusted" && (prior.Draft == nil || len(prior.Draft.Answers) <= i || prior.Draft.Answers[i] != "adjusted") {
									err = invalid("请先完成本组比较。")
								}
							}
						}
					}
					if err == nil {
						submit = submit || c.validateBallot(stage, member.ID, input.ballot, true) == nil
						err = saveBallot(ctx, tx, stage, member.ID, input.ballot, input.Revision, submit)
					}
				}
				result = map[string]any{"revision": input.Revision + 1, "counted": submit}
			} else {
				result, err = c.view(ctx, tx, stage, member.ID)
			}
		}
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			contestError(w, err)
			return
		}
		writeCatalogJSON(w, 200, result)
	}
}

// Promote only previously uncounted, complete ballots in the open round.
// Never replace a prior explicit submission or rewrite a closed round.
func countSavedBallots(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	c, err := readContest(ctx, tx)
	if err != nil {
		return err
	}
	if c.Phase != "audition" && c.Phase != "voting" {
		return nil
	}
	rows, err := tx.QueryContext(ctx, "SELECT member_id,draft FROM contest_ballots WHERE stage=? AND submitted IS NULL", c.Phase)
	if err != nil {
		return err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		var raw string
		if err = rows.Scan(&id, &raw); err != nil {
			return err
		}
		var b ballot
		if json.Unmarshal([]byte(raw), &b) == nil && c.validateBallot(c.Phase, id, b, true) == nil {
			ids = append(ids, id)
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		if _, err = tx.ExecContext(ctx, "UPDATE contest_ballots SET submitted=draft,submitted_at=unixepoch() WHERE stage=? AND member_id=? AND submitted IS NULL", c.Phase, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}
