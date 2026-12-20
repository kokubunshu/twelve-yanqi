package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
)

func (c contestState) stageWorks(stage string) map[int64]catalogWork {
	if stage == "voting" && len(c.FinalCandidates) > 0 {
		c.Candidates = c.FinalCandidates
	}
	return c.works()
}

// Keep the closed audition snapshot independent from subsequent ranking edits.
func (c *contestState) adjust(ctx context.Context, tx *sql.Tx, cmd adminAction) error {
	stage, groups, pool := "audition", c.Groups, c.Candidates
	if c.Phase != "audition" {
		stage, groups = "voting", c.FinalGroups
		if len(c.FinalCandidates) > 0 {
			pool = c.FinalCandidates
		} else {
			pool = slices.Clone(c.Candidates)
		}
	}
	groupOf := map[int64]int{}
	for i, g := range groups {
		for _, id := range g {
			groupOf[id] = i
		}
	}
	remove := map[int64]bool{}
	ids := cmd.IDs
	if cmd.Action == "merge" {
		if _, ok := groupOf[cmd.Left]; !ok || cmd.Left == cmd.Right {
			return invalid("请选择两部不同的参选作品。")
		}
		ids = []int64{cmd.Right}
	}
	if len(ids) == 0 {
		return invalid("请选择作品。")
	}
	for _, id := range ids {
		if _, ok := groupOf[id]; !ok || remove[id] {
			return invalid("所选作品不在本轮名单中。")
		}
		remove[id] = true
	}
	if cmd.Action == "merge" {
		find := func(id int64) int { return slices.IndexFunc(pool, func(w contestant) bool { return w.ID == id }) }
		left, right := find(cmd.Left), find(cmd.Right)
		if left < 0 || right < 0 {
			return invalid("找不到合并作品。")
		}
		item := &pool[left]
		if err := mergeCandidate(item, pool[right], cmd); err != nil {
			return err
		}
		var sources []int64
		for _, src := range item.Sources {
			sources = append(sources, src.ID)
		}
		raw, err := json.Marshal(sources)
		if err != nil {
			return err
		}
		if err = tx.QueryRowContext(ctx, "SELECT COUNT(DISTINCT member_id) FROM contest_nominees WHERE work_id IN (SELECT value FROM json_each(?))", string(raw)).Scan(&item.Nominations); err != nil {
			return err
		}
	}
	affected := map[int]bool{}
	for i, g := range groups {
		groups[i] = slices.DeleteFunc(g, func(id int64) bool { return remove[id] })
		if len(groups[i]) == len(g) {
			continue
		}
		affected[i] = true
		if stage == "audition" && len(groups[i]) < max(48/c.Count, c.Max) {
			return invalid("调整后组内作品不足以满足晋级或选择数量。")
		}
		if stage == "voting" && len(groups[i]) < 10 {
			return invalid("每组至少保留 10 部作品，以保留 S、A、B、C 四档。")
		}
	}
	pool = slices.DeleteFunc(pool, func(w contestant) bool { _, ok := groupOf[w.ID]; return !ok || remove[w.ID] })
	if stage == "audition" {
		c.Candidates = pool
	} else {
		c.FinalCandidates = pool
	}
	rewrite := func(raw string) (string, error) {
		var b ballot
		if err := json.Unmarshal([]byte(raw), &b); err != nil {
			return "", err
		}
		if len(b.Groups) != len(groups) {
			return "", invalid("已有选票分组异常，调整已取消。")
		}
		if stage == "audition" {
			transfer := cmd.Action == "merge" && slices.Contains(b.Groups[groupOf[cmd.Right]], cmd.Right)
			for i, g := range b.Groups {
				b.Groups[i] = slices.DeleteFunc(g, func(id int64) bool { return remove[id] })
			}
			if transfer {
				i := groupOf[cmd.Left]
				if !slices.Contains(b.Groups[i], cmd.Left) {
					b.Groups[i] = append(b.Groups[i], cmd.Left)
				}
				if len(b.Groups[i]) > c.Max {
					return "", invalid("跨组转票会超过组内上限，请交换合并顺序或取消。")
				}
			}
		} else {
			for i := range affected {
				if len(b.Answers) != len(groups) {
					return "", invalid("比较进度异常，调整已取消。")
				}
				if len(b.Picks) > i {
					b.Picks[i] = nil
				}
				if len(b.Groups[i]) == 0 {
					b.Answers[i] = "i"
					continue
				}
				seen := map[int64]bool{}
				var order []int64
				for _, id := range b.Groups[i] {
					if cmd.Action == "merge" && id == cmd.Right && groupOf[cmd.Left] == i {
						id = cmd.Left
					}
					if !remove[id] && !seen[id] {
						order = append(order, id)
						seen[id] = true
					}
				}
				if len(order) != len(groups[i]) || !subsetOfGroup(groups[i], order) {
					return "", invalid("分档异常，调整已取消。")
				}
				b.Groups[i], b.Answers[i] = order, "adjusted"
			}
		}
		out, err := json.Marshal(b)
		return string(out), err
	}
	if err := rewriteBallots(ctx, tx, stage, rewrite); err != nil {
		return err
	}
	if c.Phase == "closed" {
		c.Phase = "voting"
		err := c.tally(ctx, tx)
		c.Phase = "closed"
		return err
	}
	return nil
}

// Both versions and the contest snapshot are updated in one transaction.
// Bump revisions so a browser with the old roster cannot overwrite an edit.
func rewriteBallots(ctx context.Context, tx *sql.Tx, stage string, rewrite func(string) (string, error)) error {
	rows, err := tx.QueryContext(ctx, "SELECT member_id,draft,submitted FROM contest_ballots WHERE stage=?", stage)
	if err != nil {
		return err
	}
	defer rows.Close()
	type entry struct {
		id        int64
		draft     string
		submitted sql.NullString
	}
	var updates []entry
	for rows.Next() {
		var e entry
		if err = rows.Scan(&e.id, &e.draft, &e.submitted); err != nil {
			return err
		}
		if e.draft, err = rewrite(e.draft); err != nil {
			return err
		}
		if e.submitted.Valid {
			if e.submitted.String, err = rewrite(e.submitted.String); err != nil {
				return err
			}
		}
		updates = append(updates, e)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, e := range updates {
		if _, err = tx.ExecContext(ctx, "UPDATE contest_ballots SET draft=?, submitted=?, revision=revision+1 WHERE stage=? AND member_id=?", e.draft, e.submitted, stage, e.id); err != nil {
			return err
		}
	}
	return nil
}
