package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	defaultAwardsAuditionMin   = 1
	defaultAwardsAuditionMax   = 3
	defaultAwardsFinalistLimit = 6
)

type awardCandidate struct {
	ID            int64            `json:"id"`
	Category      string           `json:"category"`
	Work          catalogWork      `json:"work"`
	CharacterName string           `json:"character_name,omitempty"`
	Nominations   int              `json:"nominations"`
	Members       []string         `json:"members,omitempty"`
	Notes         []adminAwardNote `json:"notes,omitempty"`
	NoteTexts     []string         `json:"note_texts,omitempty"`
	Lot           int              `json:"lot"`
}

type awardStanding struct {
	ID        int64 `json:"id"`
	Votes     int   `json:"votes"`
	Rank      int   `json:"rank"`
	Qualified bool  `json:"qualified"`
}

type awardScoreRow struct {
	Candidate awardCandidate `json:"candidate"`
	Rank      int            `json:"rank"`
	Points    int            `json:"points"`
	S         int            `json:"s"`
	A         int            `json:"a"`
	B         int            `json:"b"`
}

type awardsContestState struct {
	Phase           string                      `json:"phase"`
	Revision        int                         `json:"revision"`
	AuditionMin     int                         `json:"audition_min"`
	AuditionMax     int                         `json:"audition_max"`
	FinalistLimit   int                         `json:"finalist_limit"`
	Seed            string                      `json:"seed,omitempty"`
	Candidates      map[string][]awardCandidate `json:"candidates"`
	Standings       map[string][]awardStanding  `json:"standings"`
	Finalists       map[string][]int64          `json:"finalists"`
	Results         map[string][]awardScoreRow  `json:"results"`
	AuditionBallots int                         `json:"audition_ballots"`
	VotingBallots   int                         `json:"voting_ballots"`
}

type awardAuditionBallot struct {
	Categories map[string][]int64 `json:"categories"`
}

type awardVotingCategoryBallot struct {
	Order   []int64 `json:"order"`
	Answers string  `json:"answers"`
	Picks   []int64 `json:"picks,omitempty"`
	Skipped bool    `json:"skipped,omitempty"`
}

type awardVotingBallot struct {
	Categories map[string]awardVotingCategoryBallot `json:"categories"`
}

type awardsBallotView struct {
	Phase         string                      `json:"phase"`
	Categories    []awardCategoryMeta         `json:"categories"`
	AuditionMin   int                         `json:"audition_min"`
	AuditionMax   int                         `json:"audition_max"`
	FinalistLimit int                         `json:"finalist_limit"`
	Revision      int                         `json:"revision"`
	Candidates    map[string][]awardCandidate `json:"candidates"`
	Draft         json.RawMessage             `json:"draft,omitempty"`
	Submitted     json.RawMessage             `json:"submitted,omitempty"`
	Results       map[string][]awardScoreRow  `json:"results,omitempty"`
	Ballots       int                         `json:"ballots,omitempty"`
}

type awardsAdminAction struct {
	Action        string `json:"action"`
	Revision      int    `json:"revision"`
	Category      string `json:"category"`
	Left          int64  `json:"left"`
	Right         int64  `json:"right"`
	AuditionMax   int    `json:"audition_max"`
	FinalistLimit int    `json:"finalist_limit"`
}

func (a *app) registerAwardsContest() {
	a.mux.HandleFunc("GET /api/admin/awards/contest", a.awardsContestAdmin)
	a.mux.HandleFunc("POST /api/admin/awards/contest", a.awardsContestAdmin)
	a.mux.HandleFunc("GET /api/admin/awards/contest.csv", a.exportAwardsContestCSV)

	a.mux.HandleFunc("GET /api/awards/audition", a.awardsAuditionHandler)
	a.mux.HandleFunc("PUT /api/awards/audition/draft", a.awardsAuditionHandler)
	a.mux.HandleFunc("POST /api/awards/audition/submit", a.awardsAuditionHandler)

	a.mux.HandleFunc("GET /api/awards/voting", a.awardsVotingHandler)
	a.mux.HandleFunc("PUT /api/awards/voting/draft", a.awardsVotingHandler)
	a.mux.HandleFunc("POST /api/awards/voting/submit", a.awardsVotingHandler)
}

func emptyCandidateMap() map[string][]awardCandidate {
	out := make(map[string][]awardCandidate, len(awardCategories))
	for _, cat := range awardCategories {
		out[cat.Key] = []awardCandidate{}
	}
	return out
}

func ensureAwardsContestDefaults(c *awardsContestState) {
	if c.Phase == "" {
		c.Phase = "nomination"
	}
	if c.AuditionMin < 1 {
		c.AuditionMin = defaultAwardsAuditionMin
	}
	if c.AuditionMax < 1 {
		c.AuditionMax = defaultAwardsAuditionMax
	}
	if c.FinalistLimit < 2 {
		c.FinalistLimit = defaultAwardsFinalistLimit
	}
	if c.Candidates == nil {
		c.Candidates = emptyCandidateMap()
	}
	if c.Standings == nil {
		c.Standings = map[string][]awardStanding{}
	}
	if c.Finalists == nil {
		c.Finalists = map[string][]int64{}
	}
	if c.Results == nil {
		c.Results = map[string][]awardScoreRow{}
	}
	for _, cat := range awardCategories {
		if c.Candidates[cat.Key] == nil {
			c.Candidates[cat.Key] = []awardCandidate{}
		}
	}
}

func readAwardsContest(ctx context.Context, tx *sql.Tx) (awardsContestState, error) {
	var c awardsContestState
	var raw string
	err := tx.QueryRowContext(ctx, `SELECT phase, revision, snapshot FROM awards_contest WHERE id = 1`).Scan(&c.Phase, &c.Revision, &raw)
	if err != nil {
		return c, err
	}
	if raw != "" && raw != "{}" {
		if err := json.Unmarshal([]byte(raw), &c); err != nil {
			return c, err
		}
	}
	ensureAwardsContestDefaults(&c)
	return c, nil
}

func saveAwardsContest(ctx context.Context, tx *sql.Tx, c awardsContestState) error {
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE awards_contest SET phase = ?, revision = ?, snapshot = ? WHERE id = 1`,
		c.Phase, c.Revision, string(raw))
	return err
}

func (c *awardsContestState) candidateMap(catKey string) map[int64]awardCandidate {
	list := c.Candidates[catKey]
	m := make(map[int64]awardCandidate, len(list))
	for _, item := range list {
		m[item.ID] = item
	}
	return m
}

func (c *awardsContestState) freeze(ctx context.Context, tx *sql.Tx) error {
	var seedBytes [16]byte
	if _, err := rand.Read(seedBytes[:]); err != nil {
		return err
	}
	seed := hex.EncodeToString(seedBytes[:])

	rows, err := tx.QueryContext(ctx, `SELECT e.category, e.work_id, e.character_name, e.note,
		m.name, w.source, w.source_id, w.title, w.original_title, w.cover_url
		FROM award_entries AS e
		JOIN members AS m ON m.id = e.member_id
		JOIN works AS w ON w.id = e.work_id
		ORDER BY e.category, e.id`)
	if err != nil {
		return err
	}
	defer rows.Close()

	type bucketKey struct {
		cat     string
		workID  int64
		charKey string
	}
	type bucket struct {
		cand      awardCandidate
		seenUsers map[string]bool
	}
	buckets := map[bucketKey]*bucket{}
	order := []bucketKey{}

	for rows.Next() {
		var catKey, charName, note, memberName string
		var work catalogWork
		if err := rows.Scan(
			&catKey, &work.ID, &charName, &note, &memberName,
			&work.Source, &work.SourceID, &work.Title, &work.OriginalTitle, &work.CoverURL,
		); err != nil {
			return err
		}
		work.SourceURL = workSourceURL(work.Source, work.SourceID)
		k := bucketKey{cat: catKey, workID: work.ID, charKey: strings.ToLower(charName)}
		b, ok := buckets[k]
		if !ok {
			b = &bucket{
				cand: awardCandidate{
					Category:      catKey,
					Work:          work,
					CharacterName: charName,
					Members:       []string{},
				},
				seenUsers: map[string]bool{},
			}
			buckets[k] = b
			order = append(order, k)
		}
		b.cand.Nominations++
		if !b.seenUsers[memberName] {
			b.seenUsers[memberName] = true
			b.cand.Members = append(b.cand.Members, memberName)
		}
		if note != "" {
			b.cand.Notes = append(b.cand.Notes, adminAwardNote{Member: memberName, Note: note})
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}

	candsByCat := emptyCandidateMap()
	var nextID int64 = 1
	for _, k := range order {
		b := buckets[k]
		b.cand.ID = nextID
		nextID++
		slices.Sort(b.cand.Members)
		candsByCat[k.cat] = append(candsByCat[k.cat], b.cand)
	}

	// Assign deterministic per-category lottery numbers from the random seed.
	for _, cat := range awardCategories {
		list := candsByCat[cat.Key]
		type lotEntry struct {
			idx    int
			digest string
		}
		lots := make([]lotEntry, len(list))
		for i, item := range list {
			sum := sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%d", seed, cat.Key, item.ID)))
			lots[i] = lotEntry{idx: i, digest: fmt.Sprintf("%x", sum)}
		}
		slices.SortFunc(lots, func(a, b lotEntry) int {
			return strings.Compare(a.digest, b.digest)
		})
		for rank, entry := range lots {
			list[entry.idx].Lot = rank + 1
		}
		slices.SortFunc(list, func(a, b awardCandidate) int {
			return cmp.Or(cmp.Compare(b.Nominations, a.Nominations), cmp.Compare(a.Lot, b.Lot), cmp.Compare(a.ID, b.ID))
		})
		candsByCat[cat.Key] = list
	}

	c.Phase = "review"
	c.Seed = seed
	c.Candidates = candsByCat
	c.Standings = map[string][]awardStanding{}
	c.Finalists = map[string][]int64{}
	c.Results = map[string][]awardScoreRow{}
	return nil
}

func (c *awardsContestState) mergeCandidate(catKey string, leftID, rightID int64) error {
	if leftID == rightID || leftID <= 0 || rightID <= 0 {
		return invalid("请选择两条不同的候选进行合并。")
	}
	list := c.Candidates[catKey]
	leftIdx, rightIdx := -1, -1
	for i, item := range list {
		if item.ID == leftID {
			leftIdx = i
		} else if item.ID == rightID {
			rightIdx = i
		}
	}
	if leftIdx < 0 || rightIdx < 0 {
		return invalid("未找到指定的候选条目。")
	}
	left := list[leftIdx]
	right := list[rightIdx]
	seen := make(map[string]bool, len(left.Members))
	for _, m := range left.Members {
		seen[m] = true
	}
	for _, m := range right.Members {
		if !seen[m] {
			seen[m] = true
			left.Members = append(left.Members, m)
		}
	}
	slices.Sort(left.Members)
	left.Nominations += right.Nominations
	left.Notes = append(left.Notes, right.Notes...)
	left.Lot = min(left.Lot, right.Lot)
	list[leftIdx] = left
	c.Candidates[catKey] = slices.Delete(list, rightIdx, rightIdx+1)
	return nil
}

func (c *awardsContestState) removeCandidate(catKey string, candID int64) error {
	list := c.Candidates[catKey]
	for i, item := range list {
		if item.ID == candID {
			c.Candidates[catKey] = slices.Delete(list, i, i+1)
			return nil
		}
	}
	return invalid("未找到指定的候选条目。")
}

func awardTierBoundaries(n int) (sLimit, aLimit int) {
	if n <= 0 {
		return 0, 0
	}
	if n == 1 {
		return 1, 1
	}
	if n == 2 {
		return 1, 2
	}
	sCount := (n + 2) / 3
	aCount := (n - sCount + 1) / 2
	return sCount, sCount + aCount
}

func checkAwardComparison(ids []int64, answers string, order []int64) bool {
	if len(ids) == 1 {
		return len(order) == 0 || (len(order) == 1 && order[0] == ids[0])
	}
	if len(ids) < 2 || len(ids) > 24 {
		return false
	}
	manual := strings.HasSuffix(answers, "!")
	answers, insertion := strings.CutPrefix(strings.TrimSuffix(answers, "!"), "i")
	if !insertion || len(answers) > len(ids)*6 || strings.Trim(answers, "123") != "" {
		return false
	}
	seen := make(map[int64]bool, len(ids))
	for _, id := range ids {
		if id <= 0 || seen[id] {
			return false
		}
		seen[id] = true
	}
	blocks := replayInsertion(ids, &answers)
	if answers != "" {
		return false
	}
	if len(order) == 0 {
		return !manual
	}
	if len(order) != len(ids) || blocks == nil {
		return false
	}
	if manual {
		return subsetOfGroup(ids, order)
	}
	for _, block := range blocks {
		for _, id := range order[:len(block)] {
			if !seen[id] || !slices.Contains(block, id) {
				return false
			}
			delete(seen, id)
		}
		order = order[len(block):]
	}
	return true
}

func (c *awardsContestState) tallyAudition(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `SELECT submitted FROM awards_ballots WHERE stage = 'audition' AND submitted IS NOT NULL`)
	if err != nil {
		return err
	}
	defer rows.Close()

	votes := map[string]map[int64]int{}
	for _, cat := range awardCategories {
		votes[cat.Key] = map[int64]int{}
	}
	count := 0
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		var b awardAuditionBallot
		if json.Unmarshal([]byte(raw), &b) != nil {
			continue
		}
		count++
		for _, cat := range awardCategories {
			valid := c.candidateMap(cat.Key)
			seen := map[int64]bool{}
			for _, id := range b.Categories[cat.Key] {
				if _, ok := valid[id]; ok && !seen[id] {
					seen[id] = true
					votes[cat.Key][id]++
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}

	c.AuditionBallots = count
	c.Standings = map[string][]awardStanding{}
	c.Finalists = map[string][]int64{}

	for _, cat := range awardCategories {
		cands := c.Candidates[cat.Key]
		byID := c.candidateMap(cat.Key)
		list := make([]awardStanding, len(cands))
		for i, item := range cands {
			list[i] = awardStanding{ID: item.ID, Votes: votes[cat.Key][item.ID]}
		}
		slices.SortFunc(list, func(a, b awardStanding) int {
			ca, cb := byID[a.ID], byID[b.ID]
			return cmp.Or(cmp.Compare(b.Votes, a.Votes), cmp.Compare(cb.Nominations, ca.Nominations), cmp.Compare(ca.Lot, cb.Lot), cmp.Compare(ca.ID, cb.ID))
		})
		quota := min(c.FinalistLimit, len(list))
		finalIDs := make([]int64, 0, quota)
		for i := range list {
			list[i].Rank = i + 1
			list[i].Qualified = i < quota
			if list[i].Qualified {
				finalIDs = append(finalIDs, list[i].ID)
			}
		}
		c.Standings[cat.Key] = list
		c.Finalists[cat.Key] = finalIDs
	}
	return nil
}

func (c *awardsContestState) tallyVoting(ctx context.Context, tx *sql.Tx) error {
	rows, err := tx.QueryContext(ctx, `SELECT submitted FROM awards_ballots WHERE stage = 'voting' AND submitted IS NOT NULL`)
	if err != nil {
		return err
	}
	defer rows.Close()

	var ballots []awardVotingBallot
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return err
		}
		var b awardVotingBallot
		if json.Unmarshal([]byte(raw), &b) == nil {
			ballots = append(ballots, b)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}

	c.VotingBallots = len(ballots)
	c.Results = map[string][]awardScoreRow{}

	for _, cat := range awardCategories {
		finalIDs := c.Finalists[cat.Key]
		if len(finalIDs) == 0 {
			c.Results[cat.Key] = []awardScoreRow{}
			continue
		}
		byID := c.candidateMap(cat.Key)
		index := make(map[int64]int, len(finalIDs))
		scoreRows := make([]awardScoreRow, 0, len(finalIDs))
		for _, id := range finalIDs {
			cand, ok := byID[id]
			if !ok {
				continue
			}
			index[id] = len(scoreRows)
			scoreRows = append(scoreRows, awardScoreRow{Candidate: sanitizeAwardCandidate(cand)})
		}
		sLimit, aLimit := awardTierBoundaries(len(scoreRows))

		for _, b := range ballots {
			cb, ok := b.Categories[cat.Key]
			if !ok || cb.Skipped || len(cb.Order) != len(scoreRows) {
				continue
			}
			seen := make(map[int64]bool, len(scoreRows))
			valid := true
			for _, id := range cb.Order {
				if _, exists := index[id]; !exists || seen[id] {
					valid = false
					break
				}
				seen[id] = true
			}
			if !valid {
				continue
			}
			for pos, id := range cb.Order {
				row := &scoreRows[index[id]]
				switch {
				case pos < sLimit:
					row.S++
					row.Points += 3
				case pos < aLimit:
					row.A++
					row.Points += 2
				default:
					row.B++
					row.Points += 1
				}
			}
		}

		slices.SortFunc(scoreRows, func(x, y awardScoreRow) int {
			return cmp.Or(
				cmp.Compare(y.Points, x.Points),
				cmp.Compare(y.S, x.S),
				cmp.Compare(y.A, x.A),
				cmp.Compare(x.Candidate.ID, y.Candidate.ID),
			)
		})
		for i := range scoreRows {
			scoreRows[i].Rank = i + 1
			if i > 0 && scoreRows[i].Points == scoreRows[i-1].Points &&
				scoreRows[i].S == scoreRows[i-1].S && scoreRows[i].A == scoreRows[i-1].A {
				scoreRows[i].Rank = scoreRows[i-1].Rank
			}
		}
		// A ballot can skip individual awards. Every valid ranking earns points.
		if len(scoreRows) > 0 && scoreRows[0].Points == 0 {
			scoreRows = []awardScoreRow{}
		}
		c.Results[cat.Key] = scoreRows
	}
	return nil
}

func sanitizeAwardCandidate(cand awardCandidate) awardCandidate {
	notes := make([]string, 0, len(cand.Notes))
	seen := map[string]bool{}
	for _, n := range cand.Notes {
		t := strings.TrimSpace(n.Note)
		if t != "" && !seen[t] {
			seen[t] = true
			notes = append(notes, t)
		}
	}
	cand.Members = nil
	cand.Notes = nil
	cand.NoteTexts = notes
	return cand
}

func (c *awardsContestState) shuffledCandidates(stage string, memberID int64) map[string][]awardCandidate {
	out := emptyCandidateMap()
	for _, cat := range awardCategories {
		byID := c.candidateMap(cat.Key)
		var sourceIDs []int64
		if stage == "voting" {
			sourceIDs = c.Finalists[cat.Key]
		} else {
			for _, item := range c.Candidates[cat.Key] {
				sourceIDs = append(sourceIDs, item.ID)
			}
		}
		keys := make(map[int64]string, len(sourceIDs))
		for _, id := range sourceIDs {
			keys[id] = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:awards:%s:%s:%d:%d", c.Seed, stage, cat.Key, memberID, id))))
		}
		ordered := slices.Clone(sourceIDs)
		slices.SortFunc(ordered, func(a, b int64) int { return strings.Compare(keys[a], keys[b]) })
		list := make([]awardCandidate, 0, len(ordered))
		for _, id := range ordered {
			if item, ok := byID[id]; ok {
				list = append(list, sanitizeAwardCandidate(item))
			}
		}
		out[cat.Key] = list
	}
	return out
}

func (c *awardsContestState) applyAdminAction(ctx context.Context, tx *sql.Tx, cmd awardsAdminAction) error {
	if c.Revision != cmd.Revision {
		return conflict("单项奖赛程已更新，请刷新后重试。")
	}
	switch cmd.Action {
	case "freeze":
		if c.Phase != "nomination" {
			return conflict("单项奖提名已截止。")
		}
		if err := c.freeze(ctx, tx); err != nil {
			return err
		}
	case "reopen":
		if c.Phase != "review" {
			return conflict("海选开放后无法重新开放提名。")
		}
		*c = awardsContestState{
			Phase:         "nomination",
			Revision:      c.Revision,
			AuditionMin:   c.AuditionMin,
			AuditionMax:   c.AuditionMax,
			FinalistLimit: c.FinalistLimit,
		}
		ensureAwardsContestDefaults(c)
	case "configure":
		if c.Phase != "review" {
			return conflict("请在候选整理阶段调整规则。")
		}
		if cmd.AuditionMax >= 1 && cmd.AuditionMax <= 5 {
			c.AuditionMax = cmd.AuditionMax
		}
		if cmd.FinalistLimit >= 2 && cmd.FinalistLimit <= 12 {
			c.FinalistLimit = cmd.FinalistLimit
		}
	case "merge":
		if c.Phase != "review" {
			return conflict("请在候选整理阶段合并候选。")
		}
		if _, ok := findAwardCategory(cmd.Category); !ok {
			return invalid("未知的单项奖类别。")
		}
		if err := c.mergeCandidate(cmd.Category, cmd.Left, cmd.Right); err != nil {
			return err
		}
	case "remove":
		if c.Phase != "review" {
			return conflict("请在候选整理阶段移除候选。")
		}
		if _, ok := findAwardCategory(cmd.Category); !ok {
			return invalid("未知的单项奖类别。")
		}
		if err := c.removeCandidate(cmd.Category, cmd.Left); err != nil {
			return err
		}
	case "open_audition":
		if c.Phase != "review" {
			return conflict("请先截止单项奖提名并整理候选。")
		}
		totalCands := 0
		for _, list := range c.Candidates {
			totalCands += len(list)
		}
		if totalCands == 0 {
			return invalid("当前没有任何单项奖候选，无法开放海选。")
		}
		c.Phase = "audition"
	case "close_audition":
		if c.Phase != "audition" {
			return conflict("当前没有开放单项奖海选。")
		}
		if err := c.tallyAudition(ctx, tx); err != nil {
			return err
		}
		c.Phase = "qualified"
	case "open_voting":
		if c.Phase != "qualified" {
			return conflict("请先截止单项奖海选。")
		}
		c.Phase = "voting"
	case "close_voting":
		if c.Phase != "voting" {
			return conflict("当前没有开放单项奖投票。")
		}
		if err := c.tallyVoting(ctx, tx); err != nil {
			return err
		}
		c.Phase = "closed"
	case "publish":
		if c.Phase != "closed" {
			return conflict("请先截止单项奖排名投票。")
		}
		c.Phase = "published"
	default:
		return invalid("未知的操作。")
	}
	c.Revision++
	return nil
}

func (a *app) awardsContestAdmin(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	var cmd awardsAdminAction
	if r.Method == http.MethodPost && !a.readContestBody(w, r, &cmd) {
		return
	}
	ctx := r.Context()
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		contestError(w, err)
		return
	}
	defer tx.Rollback()

	c, err := readAwardsContest(ctx, tx)
	if err == nil && r.Method == http.MethodPost {
		if err = c.applyAdminAction(ctx, tx, cmd); err == nil {
			err = saveAwardsContest(ctx, tx, c)
		}
	}
	if err == nil {
		switch c.Phase {
		case "audition":
			err = c.tallyAudition(ctx, tx)
		case "voting":
			err = c.tallyVoting(ctx, tx)
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		contestError(w, err)
		return
	}
	writeCatalogJSON(w, http.StatusOK, c)
}

func (a *app) awardsAuditionHandler(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	var input struct {
		awardAuditionBallot
		Revision int `json:"revision"`
	}
	write := r.Method == http.MethodPut || r.Method == http.MethodPost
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

	c, err := readAwardsContest(ctx, tx)
	var result any
	if err == nil {
		if write {
			submit := r.Method == http.MethodPost
			if err = c.validateAuditionBallot(m.ID, input.awardAuditionBallot, submit); err == nil {
				var raw []byte
				if raw, err = json.Marshal(input.awardAuditionBallot); err == nil {
					err = saveAwardsBallot(ctx, tx, "audition", m.ID, string(raw), input.Revision, c.validateAuditionBallot(m.ID, input.awardAuditionBallot, true) == nil)
				}
			}
			result = map[string]int{"revision": input.Revision + 1}
		} else {
			result, err = c.ballotView(ctx, tx, "audition", m.ID)
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		contestError(w, err)
		return
	}
	writeCatalogJSON(w, http.StatusOK, result)
}

func (a *app) awardsVotingHandler(w http.ResponseWriter, r *http.Request) {
	m, ok := a.catalogMember(w, r)
	if !ok {
		return
	}
	var input struct {
		awardVotingBallot
		Revision int `json:"revision"`
	}
	write := r.Method == http.MethodPut || r.Method == http.MethodPost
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

	c, err := readAwardsContest(ctx, tx)
	var result any
	if err == nil {
		if write {
			submit := r.Method == http.MethodPost
			if err = c.validateVotingBallot(m.ID, input.awardVotingBallot, submit); err == nil {
				var raw []byte
				if raw, err = json.Marshal(input.awardVotingBallot); err == nil {
					err = saveAwardsBallot(ctx, tx, "voting", m.ID, string(raw), input.Revision, c.hasCompletedAward(input.awardVotingBallot))
				}
			}
			result = map[string]int{"revision": input.Revision + 1}
		} else {
			result, err = c.ballotView(ctx, tx, "voting", m.ID)
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		contestError(w, err)
		return
	}
	writeCatalogJSON(w, http.StatusOK, result)
}

func (c *awardsContestState) validateAuditionBallot(memberID int64, b awardAuditionBallot, submit bool) error {
	if c.Phase != "audition" {
		return conflict("单项奖海选暂未开放或已截止。")
	}
	totalSelected := 0
	for _, cat := range awardCategories {
		picks := b.Categories[cat.Key]
		cands := c.Candidates[cat.Key]
		maxPick := min(c.AuditionMax, len(cands))
		if len(picks) > maxPick {
			return invalid(fmt.Sprintf("「%s」最多选择 %d 个。", cat.Label, maxPick))
		}
		valid := c.candidateMap(cat.Key)
		seen := map[int64]bool{}
		for _, id := range picks {
			if _, ok := valid[id]; !ok || seen[id] {
				return invalid("请勿重复选择或选择无效候选。")
			}
			seen[id] = true
		}
		totalSelected += len(picks)
	}
	if submit && totalSelected == 0 {
		return invalid("请至少在一个单项中选择支持的对象后再提交。")
	}
	return nil
}

func (c *awardsContestState) validateVotingBallot(memberID int64, b awardVotingBallot, submit bool) error {
	if c.Phase != "voting" {
		return conflict("单项奖排名投票暂未开放或已截止。")
	}
	shuffled := c.shuffledCandidates("voting", memberID)
	completedCount := 0
	for _, cat := range awardCategories {
		cands := shuffled[cat.Key]
		if len(cands) == 0 {
			continue
		}
		ids := make([]int64, len(cands))
		for i, item := range cands {
			ids[i] = item.ID
		}
		cb, exists := b.Categories[cat.Key]
		if !exists || cb.Skipped {
			continue
		}
		if !checkAwardComparison(ids, cb.Answers, cb.Order) {
			return invalid(fmt.Sprintf("「%s」的分档与比较记录不一致。", cat.Label))
		}
		if len(cb.Order) == len(ids) {
			completedCount++
		} else if submit && len(cb.Answers) > 1 {
			return invalid(fmt.Sprintf("请先完成「%s」的全部比较，或将其设为跳过。", cat.Label))
		}
	}
	if submit && completedCount == 0 {
		return invalid("请至少完成一个单项的对比排序后再提交。")
	}
	return nil
}

// The tally reads only complete, non-skipped categories.
func (c *awardsContestState) hasCompletedAward(b awardVotingBallot) bool {
	for _, cat := range awardCategories {
		item := b.Categories[cat.Key]
		if !item.Skipped && len(item.Order) > 0 && len(item.Order) == len(c.Finalists[cat.Key]) {
			return true
		}
	}
	return false
}

func saveAwardsBallot(ctx context.Context, tx *sql.Tx, stage string, memberID int64, raw string, revision int, submit bool) error {
	var effective, stamp any
	if submit {
		effective = raw
		stamp = time.Now().Unix()
	}
	var current int
	err := tx.QueryRowContext(ctx, `SELECT revision FROM awards_ballots WHERE member_id = ? AND stage = ?`, memberID, stage).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if current != revision {
		return conflict("这张选票已有较新的版本，请重新读取。")
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO awards_ballots (member_id, stage, revision, draft, submitted, submitted_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT (stage, member_id) DO UPDATE SET
			revision = excluded.revision,
			draft = excluded.draft,
			submitted = excluded.submitted,
			submitted_at = excluded.submitted_at`,
		memberID, stage, current+1, raw, effective, stamp)
	return err
}

func (c *awardsContestState) ballotView(ctx context.Context, tx *sql.Tx, stage string, memberID int64) (awardsBallotView, error) {
	v := awardsBallotView{
		Phase:         c.Phase,
		Categories:    slices.Clone(awardCategories),
		AuditionMin:   c.AuditionMin,
		AuditionMax:   c.AuditionMax,
		FinalistLimit: c.FinalistLimit,
		Candidates:    emptyCandidateMap(),
	}
	if c.Phase == "published" && stage == "voting" {
		v.Results = c.Results
		v.Ballots = c.VotingBallots
	}
	if c.Phase == stage {
		v.Candidates = c.shuffledCandidates(stage, memberID)
	}
	var draft string
	var submitted sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT revision, draft, submitted FROM awards_ballots WHERE member_id = ? AND stage = ?`,
		memberID, stage).Scan(&v.Revision, &draft, &submitted)
	if errors.Is(err, sql.ErrNoRows) {
		return v, nil
	}
	if err != nil {
		return v, err
	}
	v.Draft = json.RawMessage(draft)
	if submitted.Valid {
		v.Submitted = json.RawMessage(submitted.String)
	}
	return v, nil
}

func (a *app) exportAwardsContestCSV(w http.ResponseWriter, r *http.Request) {
	if _, ok := a.adminMember(w, r); !ok {
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind != "audition" && kind != "voting" {
		http.Error(w, "未知的导出类型。", http.StatusBadRequest)
		return
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		http.Error(w, "暂时无法读取单项奖数据。", http.StatusServiceUnavailable)
		return
	}
	defer tx.Rollback()
	c, err := readAwardsContest(r.Context(), tx)
	if err == nil && kind == "audition" && c.Phase == "audition" {
		err = c.tallyAudition(r.Context(), tx)
	} else if err == nil && kind == "voting" && c.Phase == "voting" {
		err = c.tallyVoting(r.Context(), tx)
	}
	if err != nil {
		http.Error(w, "暂时无法读取单项奖数据。", http.StatusServiceUnavailable)
		return
	}

	filename := "yanqi-awards-" + kind + ".csv"
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+filename+`"`)
	if _, err := w.Write([]byte("\ufeff")); err != nil {
		return
	}
	writer := csv.NewWriter(w)
	if kind == "audition" {
		_ = writer.Write([]string{"奖项", "名次", "海选票数", "晋级", "角色名", "作品", "来源", "来源编号", "原提名人数"})
		for _, cat := range awardCategories {
			byID := c.candidateMap(cat.Key)
			for _, st := range c.Standings[cat.Key] {
				cand := byID[st.ID]
				qual := ""
				if st.Qualified {
					qual = "晋级"
				}
				rec := []string{
					cat.Label + cat.Spoiler, strconv.Itoa(st.Rank), strconv.Itoa(st.Votes), qual,
					cand.CharacterName, cand.Work.Title, cand.Work.Source, cand.Work.SourceID, strconv.Itoa(cand.Nominations),
				}
				for i, cell := range rec {
					rec[i] = guardSpreadsheetCell(cell)
				}
				_ = writer.Write(rec)
			}
		}
	} else {
		_ = writer.Write([]string{"奖项", "名次", "总分", "S", "A", "B", "角色名", "作品", "来源", "来源编号"})
		for _, cat := range awardCategories {
			if len(c.Results[cat.Key]) == 0 {
				_ = writer.Write([]string{cat.Label + cat.Spoiler, "本届空缺", "", "", "", "", "", "", "", ""})
				continue
			}
			for _, row := range c.Results[cat.Key] {
				rec := []string{
					cat.Label + cat.Spoiler, strconv.Itoa(row.Rank), strconv.Itoa(row.Points),
					strconv.Itoa(row.S), strconv.Itoa(row.A), strconv.Itoa(row.B),
					row.Candidate.CharacterName, row.Candidate.Work.Title, row.Candidate.Work.Source, row.Candidate.Work.SourceID,
				}
				for i, cell := range rec {
					rec[i] = guardSpreadsheetCell(cell)
				}
				_ = writer.Write(rec)
			}
		}
	}
	writer.Flush()
}
