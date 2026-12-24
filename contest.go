package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"
)

// The single event starts in nomination mode, including when upgrading an existing site.
// The immutable source-to-member snapshot keeps merges reversible without editing drafts.
const contestSchema = `
 CREATE TABLE IF NOT EXISTS contest (
   id INTEGER PRIMARY KEY CHECK(id=1), phase TEXT NOT NULL, revision INTEGER NOT NULL,
   snapshot TEXT NOT NULL
 );
 INSERT OR IGNORE INTO contest VALUES (1,'nomination',0,'{}');
 CREATE TABLE IF NOT EXISTS contest_nominees (
    work_id INTEGER NOT NULL REFERENCES works(id), member_id INTEGER NOT NULL REFERENCES members(id),
    PRIMARY KEY(work_id,member_id)
 );
 CREATE TABLE IF NOT EXISTS contest_ballots (
    member_id INTEGER NOT NULL REFERENCES members(id), stage TEXT NOT NULL CHECK(stage IN ('audition','voting')),
    revision INTEGER NOT NULL, draft TEXT NOT NULL, submitted TEXT, submitted_at INTEGER,
    PRIMARY KEY(stage,member_id)
 );`

type contestant struct {
	catalogWork
	Nominations int           `json:"nominations"`
	Lot         int           `json:"lot"`
	Sources     []catalogWork `json:"sources"`
}
type pairing struct {
	Left   int64  `json:"left"`
	Right  int64  `json:"right"`
	Reason string `json:"reason"`
}
type standing struct {
	ID        int64 `json:"id"`
	Votes     int   `json:"votes"`
	Rank      int   `json:"rank"`
	Qualified bool  `json:"qualified"`
}
type scoreRow struct {
	Work   catalogWork `json:"work"`
	Rank   int         `json:"rank"`
	Points int         `json:"points"`
	S      int         `json:"s"`
	A      int         `json:"a"`
	B      int         `json:"b"`
	C      int         `json:"c"`
}

// Results and qualifying groups are captured once on close. Until then only the
// administrator can see provisional tallies, computed from current submitted ballots.
type contestState struct {
	Phase           string       `json:"phase"`
	Revision        int          `json:"revision"`
	Count           int          `json:"count"`
	Min             int          `json:"min"`
	Max             int          `json:"max"`
	Eligible        int          `json:"eligible"`
	Excluded        int          `json:"excluded"`
	Seed            string       `json:"seed,omitempty"`
	Candidates      []contestant `json:"candidates"`
	Ignored         []pairing    `json:"ignored,omitempty"`
	Suggestions     []pairing    `json:"suggestions,omitempty"`
	Groups          [][]int64    `json:"groups"`
	Standings       [][]standing `json:"standings"`
	FinalCandidates []contestant `json:"final_candidates,omitempty"`
	FinalGroups     [][]int64    `json:"final_groups"`
	Results         []scoreRow   `json:"results"`
	AuditionBallots int          `json:"audition_ballots"`
	VotingBallots   int          `json:"voting_ballots"`
}

type adminAction struct {
	Reviewed bool    `json:"reviewed"`
	Adjust   bool    `json:"adjust"`
	Action   string  `json:"action"`
	Revision int     `json:"revision"`
	Count    int     `json:"count"`
	Min      int     `json:"min"`
	Max      int     `json:"max"`
	Left     int64   `json:"left"`
	Right    int64   `json:"right"`
	IDs      []int64 `json:"ids"`
	Title    string  `json:"title"`
	CoverID  int64   `json:"cover_id"`
}

type contestProblem struct {
	status int
	msg    string
}

func (p contestProblem) Error() string { return p.msg }
func invalid(msg string) error         { return contestProblem{http.StatusBadRequest, msg} }
func conflict(msg string) error        { return contestProblem{http.StatusConflict, msg} }
func contestError(w http.ResponseWriter, err error) {
	var problem contestProblem
	if errors.As(err, &problem) {
		catalogError(w, problem.status, problem.msg)
		return
	}
	slog.Error("contest request failed", "error", err)
	catalogError(w, 503, "暂时无法处理，请重试。")
}
func (a *app) readContestBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if !a.sameOrigin(r) {
		catalogError(w, 403, "请求来源无效。")
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10))
	dec.DisallowUnknownFields()
	if dec.Decode(dst) != nil || dec.Decode(new(any)) != io.EOF {
		catalogError(w, 400, "请求格式有误。")
		return false
	}
	return true
}

func readContest(ctx context.Context, tx *sql.Tx) (contestState, error) {
	c := contestState{Count: 2, Min: 9, Max: 12}
	var raw string
	err := tx.QueryRowContext(ctx, "SELECT snapshot FROM contest WHERE id=1").Scan(&raw)
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal([]byte(raw), &c); err != nil {
		return c, err
	}
	err = tx.QueryRowContext(ctx, "SELECT phase,revision FROM contest WHERE id=1").Scan(&c.Phase, &c.Revision)
	return c, err
}
func (c *contestState) save(ctx context.Context, tx *sql.Tx) error {
	c.Revision++
	c.Suggestions = nil
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `UPDATE contest SET phase=?, revision=?, snapshot=? WHERE id=1 AND revision=?`, c.Phase, c.Revision, string(raw), c.Revision-1)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict("活动已更新，请刷新后重试。")
	}
	return nil
}

func (c *contestState) freeze(ctx context.Context, tx *sql.Tx) error {
	seed := make([]byte, 32)
	if _, err := rand.Read(seed); err != nil {
		return err
	}
	c.Seed = hex.EncodeToString(seed)
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(CASE WHEN n>=3 THEN 1 END),COUNT(CASE WHEN n<3 THEN 1 END)
  FROM (SELECT COUNT(*) n FROM nomination_draft_works GROUP BY member_id)`).Scan(&c.Eligible, &c.Excluded); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO contest_nominees(work_id,member_id)
  SELECT work_id,member_id FROM nomination_draft_works WHERE member_id IN
  (SELECT member_id FROM nomination_draft_works GROUP BY member_id HAVING COUNT(*)>=3)`); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT w.id,w.source,w.source_id,w.title,w.original_title,w.cover_url
  FROM works w WHERE w.id IN (SELECT work_id FROM contest_nominees) ORDER BY w.id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var w catalogWork
		if err = rows.Scan(&w.ID, &w.Source, &w.SourceID, &w.Title, &w.OriginalTitle, &w.CoverURL); err != nil {
			return err
		}
		w.SourceURL = workSourceURL(w.Source, w.SourceID)
		c.Candidates = append(c.Candidates, contestant{catalogWork: w, Sources: []catalogWork{w}})
	}
	if err = rows.Err(); err != nil {
		return err
	}
	c.Phase = "review"
	return c.reseed(ctx, tx)
}

// Hash a precommitted seed with the canonical work ID. Sorting the digest
// lexicographically gives an auditable draw independent of future vote totals.
func (c *contestState) reseed(ctx context.Context, tx *sql.Tx) error {
	index := make(map[int64]int)
	seen := make([]map[int64]bool, len(c.Candidates))
	draws := make([]int, len(c.Candidates))
	hashes := make([]string, len(c.Candidates))
	for i, item := range c.Candidates {
		seen[i] = map[int64]bool{}
		for _, w := range item.Sources {
			index[w.ID] = i
		}
		hashes[i] = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%d", c.Seed, item.ID))))
		draws[i] = i
	}
	slices.SortFunc(draws, func(a, b int) int { return strings.Compare(hashes[a], hashes[b]) })
	rows, err := tx.QueryContext(ctx, "SELECT work_id, member_id FROM contest_nominees")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var work, user int64
		if err = rows.Scan(&work, &user); err != nil {
			return err
		}
		i, ok := index[work]
		if !ok {
			return errors.New("missing frozen candidate")
		}
		seen[i][user] = true
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for place, i := range draws {
		c.Candidates[i].Lot = place + 1
		c.Candidates[i].Nominations = len(seen[i])
	}
	c.Groups = snakeGroups(c.Candidates, c.Count)
	return nil
}

func (c *contestState) suggestions(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `SELECT id,details_json FROM works WHERE id IN (SELECT work_id FROM contest_nominees)`)
	if err != nil {
		return err
	}
	defer rows.Close()
	details := map[int64]string{}
	for rows.Next() {
		var id int64
		var raw string
		if err = rows.Scan(&id, &raw); err != nil {
			return err
		}
		details[id] = raw
	}
	if err = rows.Err(); err != nil {
		return err
	}
	c.Suggestions = nil
	pool := c.Candidates
	if c.Phase != "review" {
		pool = c.rankingPool()
	}
	pairs := suggestPairs(pool, details)
	if c.Phase != "review" {
		pairs = appendVariantPairs(pairs, pool, details)
	}
	for _, pair := range pairs {
		if !slices.ContainsFunc(c.Ignored, func(ig pairing) bool {
			return (ig.Left == pair.Left && ig.Right == pair.Right) || (ig.Left == pair.Right && ig.Right == pair.Left)
		}) {
			c.Suggestions = append(c.Suggestions, pair)
		}
	}
	return nil
}

func (c *contestState) edit(ctx context.Context, tx *sql.Tx, cmd adminAction) error {
	if c.Phase != "review" {
		if (cmd.Action == "delete" || cmd.Action == "merge") && (c.Phase == "audition" || c.Phase == "qualified" || c.Phase == "voting" || c.Phase == "closed") {
			if !cmd.Adjust {
				return conflict("请确认调整对已有选票的影响。")
			}
			return c.adjust(ctx, tx, cmd)
		}
		return conflict("当前阶段不允许此操作。")
	}
	find := func(id int64) int {
		return slices.IndexFunc(c.Candidates, func(item contestant) bool { return item.ID == id })
	}
	i, j := find(cmd.Left), find(cmd.Right)
	if cmd.Action != "configure" && cmd.Action != "delete" && (i < 0 || (cmd.Action != "split" && (j < 0 || i == j))) {
		return invalid("请选择有效的候选作品。")
	}
	removed := map[int64]bool{}
	switch cmd.Action {
	case "configure":
		if (cmd.Count != 2 && cmd.Count != 4) || cmd.Min < 1 || cmd.Min > cmd.Max {
			return invalid("请选择 2 或 4 组，并检查每组选择数量。")
		}
		if cmd.Count != c.Count {
			c.Groups = snakeGroups(c.Candidates, cmd.Count)
		}
		c.Count, c.Min, c.Max = cmd.Count, cmd.Min, cmd.Max
		return nil
	case "swap":
		var first, second *int64
		for _, g := range c.Groups {
			for k, id := range g {
				if id == cmd.Left {
					first = &g[k]
				}
				if id == cmd.Right {
					second = &g[k]
				}
			}
		}
		if first == nil || second == nil {
			return invalid("分组中没有找到这两部作品。")
		}
		*first, *second = *second, *first
		return nil
	case "ignore":
		c.Ignored = append(c.Ignored, pairing{Left: cmd.Left, Right: cmd.Right})
		return nil
	case "delete":
		if len(cmd.IDs) == 0 {
			return invalid("请选择要删除的候选作品。")
		}
		workIDs := make([]int64, 0, len(cmd.IDs))
		for _, id := range cmd.IDs {
			idx := find(id)
			if id <= 0 || removed[id] || idx < 0 {
				return invalid("请选择有效的候选作品。")
			}
			removed[id] = true
			for _, source := range c.Candidates[idx].Sources {
				workIDs = append(workIDs, source.ID)
			}
		}
		c.Candidates = slices.DeleteFunc(c.Candidates, func(item contestant) bool { return removed[item.ID] })
		for _, workID := range workIDs {
			if _, err := tx.ExecContext(ctx, "DELETE FROM contest_nominees WHERE work_id=?", workID); err != nil {
				return err
			}
		}
	case "merge":
		if err := mergeCandidate(&c.Candidates[i], c.Candidates[j], cmd); err != nil {
			return err
		}
		c.Candidates = slices.Delete(c.Candidates, j, j+1)
	case "split":
		sources := c.Candidates[i].Sources
		if len(sources) < 2 {
			return invalid("这部作品没有合并记录。")
		}
		c.Candidates = slices.Delete(c.Candidates, i, i+1)
		for _, w := range sources {
			c.Candidates = append(c.Candidates, contestant{catalogWork: w, Sources: []catalogWork{w}})
		}
	default:
		return invalid("未知的操作。")
	}
	c.Ignored = slices.DeleteFunc(c.Ignored, func(p pairing) bool {
		return p.Left == cmd.Left || p.Right == cmd.Left || p.Left == cmd.Right || p.Right == cmd.Right ||
			removed[p.Left] || removed[p.Right]
	})
	return c.reseed(ctx, tx)
}

func mergeCandidate(left *contestant, right contestant, cmd adminAction) error {
	left.Sources = append(left.Sources, right.Sources...)
	title := strings.TrimSpace(cmd.Title)
	if title == "" {
		title = left.Title
	}
	if utf8.RuneCountInString(title) > 512 {
		return invalid("展示名称过长。")
	}
	if cmd.CoverID != 0 {
		idx := slices.IndexFunc(left.Sources, func(w catalogWork) bool { return w.ID == cmd.CoverID })
		if idx < 0 {
			return invalid("封面必须来自合并作品。")
		}
		left.catalogWork = left.Sources[idx]
		left.ID = cmd.Left
	}
	left.Title = title
	return nil
}

func (c contestState) rankingPool() []contestant {
	if len(c.FinalCandidates) > 0 {
		return c.FinalCandidates
	}
	ids := map[int64]bool{}
	for _, g := range c.FinalGroups {
		for _, id := range g {
			ids[id] = true
		}
	}
	var pool []contestant
	for _, w := range c.Candidates {
		if ids[w.ID] {
			pool = append(pool, w)
		}
	}
	return pool
}
