package main

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const contestAdminURL = "/api/admin/contest"

type contestTestClient struct {
	t        *testing.T
	app      *app
	tokens   map[string]string
	revision int
	works    []int64
}

// One member has exactly three source works, including two editions of the
// same title. The manager's two-item draft must contribute neither votes nor
// candidates. Each extra member adds ten works and nominates the first title.
func newContestTestClient(t *testing.T, extra int) *contestTestClient {
	t.Helper()
	ctx := context.Background()
	db, err := openStore(ctx, filepath.Join(t.TempDir(), "contest.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	c := &contestTestClient{t: t, app: newApp(config{publicOrigin: "http://127.0.0.1:8091"}, db), tokens: map[string]string{}}
	for i := 0; i < 4+extra*10; i++ {
		work := catalogWork{Source: vndb, SourceID: fmt.Sprintf("v%d", i+1), Title: fmt.Sprintf("第 %d 部作品", i+1)}
		if i < 2 {
			work.Title = "独一无二的共同提名"
		}
		if i == 1 {
			work.Source, work.SourceID = bangumi, "331"
		}
		if i == 2 {
			work.Title = "=7+7"
		}
		id, err := c.app.saveCatalogWork(ctx, work, []byte("{}"))
		if err != nil {
			t.Fatal(err)
		}
		c.works = append(c.works, id)
	}
	register := func(user, role string, ids []int64) {
		t.Helper()
		token, err := secureToken()
		if err != nil {
			t.Fatal(err)
		}
		c.tokens[user] = token
		if err := c.app.saveSession(ctx, identity{Issuer: "test", Subject: user, Name: user, ClubRole: role}, token, ""); err != nil {
			t.Fatal(err)
		}
		m, err := c.app.lookupSession(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		for _, id := range ids {
			if _, err := db.Exec("INSERT INTO nomination_draft_works(member_id,work_id) VALUES (?,?)", m.ID, id); err != nil {
				t.Fatal(err)
			}
		}
	}
	register("admin", "manager", []int64{c.works[0], c.works[len(c.works)-1]})
	register("first", "", c.works[:3])
	for i := 0; i < extra; i++ {
		start := 3 + 10*i
		register(fmt.Sprintf("user%d", i), "", append([]int64{c.works[0]}, c.works[start:start+10]...))
	}
	return c
}

// A zero expected status accepts any client error, but never a server error.
func (c *contestTestClient) call(user, method, path string, payload any, status int, out any) *httptest.ResponseRecorder {
	c.t.Helper()
	data, err := json.Marshal(payload)
	if err != nil {
		c.t.Fatal(err)
	}
	r := httptest.NewRequest(method, c.app.cfg.publicOrigin+path, bytes.NewReader(data))
	r.Header.Set("Content-Type", "application/json")
	origin := c.app.cfg.publicOrigin
	if strings.HasPrefix(user, "foreign:") {
		origin = "https://other.invalid"
		user = strings.TrimPrefix(user, "foreign:")
	}
	r.Header.Set("Origin", origin)
	if user != "" {
		if c.tokens[user] == "" {
			c.t.Fatalf("missing test user %q", user)
		}
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: c.tokens[user]})
	}
	w := httptest.NewRecorder()
	c.app.ServeHTTP(w, r)
	if (status == 0 && (w.Code < 400 || w.Code >= 500)) || (status != 0 && status != w.Code) {
		c.t.Fatalf("%s %s as %s, payload %s: expected %d, got %d: %.300s", method, path, user, data, status, w.Code, w.Body.String())
	}
	if out != nil {
		if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
			c.t.Fatalf("%s: %v", path, err)
		}
	}
	return w
}

func (c *contestTestClient) admin(action string, options map[string]any) contestState {
	c.t.Helper()
	var reply contestState
	if action == "" {
		c.call("admin", "GET", contestAdminURL, nil, 200, &reply)
	} else {
		if options == nil {
			options = map[string]any{}
		}
		if action == "open_voting" || action == "publish" {
			options["reviewed"] = true
		}
		options["action"], options["revision"] = action, c.revision
		c.call("admin", "POST", contestAdminURL, options, 200, &reply)
		if reply.Revision <= c.revision {
			c.t.Fatalf("%s: revision did not advance", action)
		}
	}
	c.revision = reply.Revision
	return reply
}

func (c *contestTestClient) csv(user, path string, count int) string {
	c.t.Helper()
	w := c.call(user, "GET", path, nil, 200, nil)
	if !strings.HasPrefix(w.Header().Get("Content-Type"), "text/csv") {
		c.t.Fatalf("%s: expected CSV", path)
	}
	rows, err := csv.NewReader(strings.NewReader(w.Body.String())).ReadAll()
	if err != nil || len(rows) != count+1 {
		c.t.Fatalf("%s: got %d rows, err %v", path, len(rows), err)
	}
	return w.Body.String()
}

func TestContestAccessAndReview(t *testing.T) {
	c := newContestTestClient(t, 4)
	for _, path := range []string{contestAdminURL, contestAdminURL + "/ballots", contestAdminURL + ".csv?kind=audition", "/api/audition", "/api/voting"} {
		c.call("", "GET", path, nil, 401, nil)
		if strings.HasPrefix(path, "/api/admin") {
			c.call("first", "GET", path, nil, 403, nil)
		}
	}
	state := c.admin("", nil)
	if state.Phase != "nomination" {
		t.Fatal("new event must open with nominations")
	}
	start := map[string]any{"action": "freeze", "revision": state.Revision}
	c.call("first", "POST", contestAdminURL, start, 403, nil)
	c.call("foreign:admin", "POST", contestAdminURL, start, 403, nil)
	state = c.admin("freeze", nil)
	if state.Phase != "review" || state.Eligible != 5 || state.Excluded != 1 || len(state.Candidates) != 43 {
		t.Fatalf("invalid frozen pool: phase=%s eligible=%d excluded=%d raw=%d", state.Phase, state.Eligible, state.Excluded, len(state.Candidates))
	}
	c.call("admin", "POST", contestAdminURL, start, 409, nil)
	c.call("admin", "POST", contestAdminURL, map[string]any{"action": "open_audition", "revision": c.revision}, 0, nil)
	path := fmt.Sprintf("/api/nomination/draft/%d", c.works[0])
	c.call("first", "DELETE", path, nil, 0, nil)
	c.call("first", "PUT", fmt.Sprintf("/api/nomination/draft/%d", c.works[4]), nil, 0, nil)
	left, right := c.works[0], c.works[1]
	hasPair := func(p pairing) bool { return p.Left == left && p.Right == right || p.Left == right && p.Right == left }
	if !slices.ContainsFunc(state.Suggestions, hasPair) {
		t.Fatal("missing exact cross-source title match")
	}
	state = c.admin("ignore", map[string]any{"left": left, "right": right})
	if slices.ContainsFunc(state.Suggestions, hasPair) {
		t.Fatal("ignored match still suggested")
	}
	state = c.admin("merge", map[string]any{"left": left, "right": right, "title": "合并作品", "cover_id": right})
	index := slices.IndexFunc(state.Candidates, func(w contestant) bool { return w.ID == left })
	if len(state.Candidates) != 42 || index < 0 || state.Candidates[index].Title != "合并作品" || len(state.Candidates[index].Sources) != 2 || state.Candidates[index].Nominations != 5 {
		t.Fatal("merge lost eligibility, double counted a member, or discarded a source")
	}
	if state = c.admin("split", map[string]any{"left": left}); len(state.Candidates) != 43 {
		t.Fatal("undo did not restore candidate list")
	}
	state = c.admin("reopen", nil)
	if state.Phase != "nomination" {
		t.Fatal("failed to reopen nominations")
	}
	var draft nominationDraft
	c.call("first", "GET", "/api/nomination/draft", nil, 200, &draft)
	if len(draft.Works) != 3 {
		t.Fatal("review changed the original draft")
	}
	c.call("first", "DELETE", path, nil, 200, nil)
	if state = c.admin("freeze", nil); state.Eligible != 4 || state.Excluded != 2 || len(state.Candidates) != 41 {
		t.Fatal("freeze reused a stale snapshot")
	}
}

func TestContestReviewDeletesSelectedCandidates(t *testing.T) {
	c := newContestTestClient(t, 5)
	initial := c.admin("", nil)
	if initial.Phase != "nomination" {
		t.Fatal("new event must open with nominations")
	}
	if state := c.admin("freeze", nil); state.Phase != "review" || len(state.Candidates) != 53 {
		t.Fatalf("unexpected frozen pool: phase=%s candidates=%d", state.Phase, len(state.Candidates))
	}
	state := c.admin("merge", map[string]any{
		"left": c.works[0], "right": c.works[1], "title": "合并候选",
	})
	if len(state.Candidates) != 52 {
		t.Fatalf("merge should leave 52 candidates, got %d", len(state.Candidates))
	}
	mergedID, uniqueID := c.works[0], c.works[2]
	state = c.admin("ignore", map[string]any{"left": mergedID, "right": uniqueID})
	if len(state.Ignored) != 1 {
		t.Fatal("ignore was not recorded")
	}

	selected := []int64{mergedID, uniqueID}
	beforeDelete := state
	c.call("admin", "POST", contestAdminURL, map[string]any{"action": "delete", "ids": []int64{}, "revision": c.revision}, 400, nil)
	c.call("admin", "POST", contestAdminURL, map[string]any{"action": "delete", "ids": []int64{mergedID, mergedID}, "revision": c.revision}, 400, nil)
	c.call("admin", "POST", contestAdminURL, map[string]any{"action": "delete", "ids": []int64{999999}, "revision": c.revision}, 400, nil)
	c.call("user0", "POST", contestAdminURL, map[string]any{"action": "delete", "ids": selected, "revision": c.revision}, 403, nil)
	c.call("foreign:admin", "POST", contestAdminURL, map[string]any{"action": "delete", "ids": selected, "revision": c.revision}, 403, nil)
	unchanged := c.admin("", nil)
	if unchanged.Revision != beforeDelete.Revision || len(unchanged.Candidates) != len(beforeDelete.Candidates) {
		t.Fatal("invalid delete request changed contest state")
	}

	state = c.admin("delete", map[string]any{"ids": selected})
	if len(state.Candidates) != 50 {
		t.Fatalf("expected 50 candidates after delete, got %d", len(state.Candidates))
	}
	if state.Phase != "review" || state.Eligible != 6 || state.Excluded != 1 {
		t.Fatalf("delete changed review eligibility: phase=%s eligible=%d excluded=%d", state.Phase, state.Eligible, state.Excluded)
	}
	if len(state.Ignored) != 0 {
		t.Fatalf("deleted candidate pairs remained ignored: %+v", state.Ignored)
	}
	if slices.ContainsFunc(state.Candidates, func(item contestant) bool { return slices.Contains(selected, item.ID) }) {
		t.Fatal("deleted candidate remained in the pool")
	}
	lots := map[int]bool{}
	for _, item := range state.Candidates {
		if item.Lot < 1 || item.Lot > len(state.Candidates) || lots[item.Lot] {
			t.Fatalf("candidate lots were not recalculated: %+v", item)
		}
		lots[item.Lot] = true
	}
	seen := map[int64]int{}
	for _, group := range state.Groups {
		for _, id := range group {
			seen[id]++
		}
	}
	if len(seen) != len(state.Candidates) || seen[c.works[1]] != 0 {
		t.Fatalf("groups retained deleted source entries: %+v", seen)
	}
	for _, item := range state.Candidates {
		if seen[item.ID] != 1 {
			t.Fatalf("candidate %d appears %d times in groups", item.ID, seen[item.ID])
		}
	}
	if persisted := c.admin("", nil); len(persisted.Candidates) != 50 {
		t.Fatal("candidate deletion was not persisted")
	}

	var draft nominationDraft
	c.call("first", "GET", "/api/nomination/draft", nil, 200, &draft)
	if !slices.ContainsFunc(draft.Works, func(work catalogWork) bool { return work.ID == uniqueID }) {
		t.Fatal("raw nomination draft was modified by candidate deletion")
	}
	var overview adminData
	c.call("admin", "GET", "/api/admin/overview", nil, 200, &overview)
	if !slices.ContainsFunc(overview.Works, func(work adminWork) bool { return work.ID == uniqueID }) {
		t.Fatal("original nomination overview no longer shows the work")
	}

	state = c.admin("reopen", nil)
	if state.Phase != "nomination" {
		t.Fatal("failed to reopen nominations after deletion")
	}
	if state = c.admin("freeze", nil); len(state.Candidates) != 53 {
		t.Fatalf("refreeze did not restore all original candidates: %d", len(state.Candidates))
	}
	state = c.admin("open_audition", nil)
	c.call("admin", "POST", contestAdminURL, map[string]any{
		"action": "delete", "ids": []int64{state.Candidates[0].ID}, "revision": c.revision,
	}, 409, nil)
}

func TestContestHTTPBallotLifecycle(t *testing.T) {
	for _, count := range []int{2, 4} {
		t.Run(fmt.Sprintf("%d-groups", count), func(t *testing.T) {
			c := newContestTestClient(t, 5)
			c.admin("", nil)
			c.admin("freeze", nil)
			state := c.admin("merge", map[string]any{"left": c.works[0], "right": c.works[1]})
			if len(state.Candidates) != 52 || state.Count != 2 || state.Min != 9 || state.Max != 12 {
				t.Fatal("wrong number of candidates or default limits")
			}
			c.call("admin", "POST", contestAdminURL, map[string]any{"action": "configure", "count": 3, "min": 9, "max": 12, "revision": c.revision}, 0, nil)
			state = c.admin("configure", map[string]any{"count": count, "min": 9, "max": 12})
			a, b := state.Groups[0][0], state.Groups[1][0]
			state = c.admin("swap", map[string]any{"left": a, "right": b})
			if state.Groups[0][0] != b || state.Groups[1][0] != a {
				t.Fatal("group swap failed")
			}
			seed := state.Seed
			state = c.admin("open_audition", nil)
			if state.Phase != "audition" || seed == "" || state.Seed != seed || state.Groups[0][0] != b {
				t.Fatal("opening lost the preview or its draw seed")
			}
			c.call("admin", "POST", contestAdminURL, map[string]any{"action": "split", "left": a, "revision": c.revision}, 0, nil)
			c.call("admin", "POST", contestAdminURL, map[string]any{"action": "close_audition", "revision": c.revision}, 0, nil)

			// One complete ballot, then an unsent change. The last saved
			// submission must remain valid until a whole replacement arrives.
			var shape ballotView
			c.call("first", "GET", "/api/audition", nil, 200, &shape)
			if len(shape.Groups) != count || shape.Submitted != nil {
				t.Fatal("unexpected initial ballot")
			}
			choices := make([][]int64, count)
			for g, group := range shape.Groups {
				if len(group) != 52/count {
					t.Fatalf("audition %d has %d works", g, len(group))
				}
				for _, work := range group[:9] {
					choices[g] = append(choices[g], work.ID)
				}
			}
			body := map[string]any{"revision": shape.Revision, "groups": choices}
			original := choices[0][0]
			valid := choices[0]
			over := slices.Clone(valid)
			for _, work := range shape.Groups[0][9:13] {
				over = append(over, work.ID)
			}
			for _, bad := range [][]int64{nil, valid[:8], append(slices.Clone(valid), valid[1]), over} {
				choices[0] = bad
				c.call("first", "POST", "/api/audition/submit", body, 0, nil)
				choices[0] = valid
			}
			choices[0][0] = choices[1][0]
			c.call("first", "POST", "/api/audition/submit", body, 0, nil)
			choices[0][0] = original
			c.call("foreign:first", "POST", "/api/audition/submit", body, 403, nil)
			var saved struct{ Revision int }
			c.call("first", "POST", "/api/audition/submit", body, 200, &saved)
			c.call("first", "POST", "/api/audition/submit", body, 409, nil)
			body["revision"] = saved.Revision
			replacement := shape.Groups[0][9].ID
			choices[0][0] = replacement
			c.call("first", "PUT", "/api/audition/draft", body, 200, &saved)
			c.call("first", "GET", "/api/audition", nil, 200, &shape)
			if shape.Submitted == nil || shape.Draft == nil || !slices.Contains(shape.Submitted.Groups[0], replacement) ||
				!slices.Contains(shape.Draft.Groups[0], replacement) || slices.Contains(shape.Draft.Groups[0], original) {
				t.Fatal("complete autosave did not update the vote")
			}
			body["revision"] = saved.Revision
			c.call("first", "POST", "/api/audition/submit", body, 200, &saved)
			state = c.admin("close_audition", nil)
			if state.Phase != "qualified" || state.AuditionBallots != 1 || len(state.FinalGroups) != 4 || len(state.Standings) != count || state.Seed != seed {
				t.Fatal("audition failed to close with one ballot and four formal groups")
			}
			for g, rows := range state.Standings {
				if len(rows) != 52/count {
					t.Fatalf("wrong standings length in group %d", g)
				}
				for j, row := range rows {
					if row.Qualified != (j < 48/count) || row.Rank != j+1 || row.Votes != 0 && row.Votes != 1 || (row.Votes == 1) != slices.Contains(choices[g], row.ID) {
						t.Fatalf("wrong audition tally in group %d: %+v", g, row)
					}
				}
			}
			if csv := c.csv("admin", contestAdminURL+".csv?kind=audition", 52); !strings.Contains(csv, "'=7+7") {
				t.Fatal("formula-like title was not escaped")
			}
			body["revision"] = saved.Revision
			c.call("first", "PUT", "/api/audition/draft", body, 0, nil)
			state = c.admin("open_voting", nil)
			if state.Phase != "voting" {
				t.Fatal("voting did not open")
			}
			c.call("admin", "POST", contestAdminURL, map[string]any{"action": "close_voting", "revision": c.revision}, 0, nil)
			c.checkFinalVote(state.FinalGroups)
		})
	}
}

func TestContestAdminVoterReport(t *testing.T) {
	c := newContestTestClient(t, 5)
	c.admin("", nil)
	if state := c.admin("freeze", nil); state.Phase != "review" || len(state.Candidates) != 53 {
		t.Fatalf("unexpected review state: phase=%s candidates=%d", state.Phase, len(state.Candidates))
	}
	if state := c.admin("open_audition", nil); state.Phase != "audition" {
		t.Fatalf("audition did not open: %s", state.Phase)
	}
	var shape ballotView
	c.call("first", "GET", "/api/audition", nil, 200, &shape)
	if len(shape.Groups) != 2 {
		t.Fatalf("expected 2 groups, got %d", len(shape.Groups))
	}
	choices := make([][]int64, 2)
	for g, group := range shape.Groups {
		for _, work := range group[:9] {
			choices[g] = append(choices[g], work.ID)
		}
	}
	// Include the formula-looking title so the member CSV exercises escaping too.
	for g, group := range shape.Groups {
		for _, work := range group {
			if work.ID == c.works[2] && !slices.Contains(choices[g], work.ID) {
				choices[g][len(choices[g])-1] = work.ID
			}
		}
	}
	var saved struct{ Revision int }
	c.call("first", "POST", "/api/audition/submit", map[string]any{
		"revision": shape.Revision, "groups": choices,
	}, 200, &saved)

	modified := make([][]int64, 2)
	for g := range choices {
		modified[g] = slices.Clone(choices[g])
	}
	for g, group := range shape.Groups {
		chosen := map[int64]bool{}
		for _, id := range modified[g] {
			chosen[id] = true
		}
		for _, work := range group {
			if !chosen[work.ID] {
				modified[g][len(modified[g])-1] = work.ID
				break
			}
		}
	}
	modified[0] = modified[0][:8]
	c.call("first", "PUT", "/api/audition/draft", map[string]any{
		"revision": saved.Revision, "groups": modified,
	}, 200, &saved)

	var draftShape ballotView
	c.call("user0", "GET", "/api/audition", nil, 200, &draftShape)
	c.call("user0", "PUT", "/api/audition/draft", map[string]any{
		"revision": draftShape.Revision,
		"groups":   [][]int64{{draftShape.Groups[0][0].ID, draftShape.Groups[0][1].ID}, {}},
	}, 200, nil)

	state := c.admin("", nil)
	if state.AuditionBallots != 1 {
		t.Fatalf("drafts must not count as effective ballots: %d", state.AuditionBallots)
	}
	var report voterReport
	c.call("admin", "GET", contestAdminURL+"/ballots", nil, 200, &report)
	if report.Phase != "audition" || report.Stage != "audition" || report.TotalMembers != 7 ||
		report.EligibleMembers != 6 || report.Submitted != 1 || report.Draft != 1 ||
		report.NotStarted != 5 || report.Modified != 1 || len(report.Voters) != 7 {
		t.Fatalf("unexpected voter totals: %+v", report)
	}
	byName := map[string]memberBallot{}
	for _, voter := range report.Voters {
		byName[voter.Name] = voter
	}
	first := byName["first"]
	if first.Status != "submitted" || !first.Eligible || !first.Modified || first.Submitted == nil ||
		first.Draft == nil || first.SubmittedAt <= 0 || first.Revision != 2 {
		t.Fatalf("unexpected submitted member report: %+v", first)
	}
	if !slices.Equal(first.Submitted.Groups[0], choices[0]) || !slices.Equal(first.Submitted.Groups[1], choices[1]) {
		t.Fatal("effective submitted ballot was overwritten by later draft")
	}
	if slices.Equal(first.Draft.Groups[0], choices[0]) && slices.Equal(first.Draft.Groups[1], choices[1]) {
		t.Fatal("modified draft matches the submitted ballot")
	}
	user0 := byName["user0"]
	if user0.Status != "draft" || !user0.Eligible || user0.Submitted != nil || user0.Draft == nil ||
		user0.Modified || user0.SubmittedAt != 0 {
		t.Fatalf("unexpected draft member report: %+v", user0)
	}
	if user1 := byName["user1"]; user1.Status != "none" || !user1.Eligible || user1.Draft != nil || user1.Submitted != nil {
		t.Fatalf("unexpected not-started member report: %+v", user1)
	}
	if admin := byName["admin"]; admin.Status != "none" || admin.Eligible {
		t.Fatalf("unexpected admin member report: %+v", admin)
	}

	csvBody := c.csv("admin", contestAdminURL+".csv?kind=audition_voters", 2)
	if !strings.Contains(csvBody, "成员,状态,提交时间,有未提交改动,A组选择,B组选择") ||
		!strings.Contains(csvBody, "first,已提交") || !strings.Contains(csvBody, "'=7+7") {
		t.Fatalf("unexpected voter CSV: %.500s", csvBody)
	}
}

func (c *contestTestClient) checkFinalVote(groups [][]int64) {
	t := c.t
	const submit = "/api/voting/submit"
	const save = "/api/voting/draft"
	var first, second ballotView
	c.call("first", "GET", "/api/voting", nil, 200, &first)
	if len(first.Groups) != 4 {
		t.Fatal("missing voting groups")
	}
	var saved struct{ Revision int }
	answers := []string{"12", "", "", ""}
	body := map[string]any{"revision": first.Revision, "groups": make([][]int64, 4), "answers": answers}
	c.call("first", "PUT", save, body, 200, &saved)
	c.call("first", "GET", "/api/voting", nil, 200, &first)
	if first.Draft == nil || !slices.Equal(first.Draft.Answers, answers) || first.Submitted != nil || first.Revision != saved.Revision {
		t.Fatal("comparison progress was not restored")
	}
	body["revision"] = saved.Revision
	c.call("first", "POST", submit, body, 0, nil)
	// Exercise a strict ballot against the actual shuffled order. Choosing
	// left at every merge takes 20 comparisons and preserves the input order.
	strict := make([][]int64, 4)
	for g, group := range first.Groups {
		for _, work := range group {
			strict[g] = append(strict[g], work.ID)
		}
		answers[g] = strings.Repeat("1", 20)
	}
	body["groups"] = strict
	strict[0][0], strict[0][11] = strict[0][11], strict[0][0]
	c.call("first", "POST", submit, body, 400, nil)
	strict[0][0], strict[0][11] = strict[0][11], strict[0][0]
	c.call("first", "POST", submit, body, 200, &saved)
	body["revision"] = saved.Revision
	// All pairs tied in the replacement, so either voter may choose their own order.
	for g, group := range groups {
		if len(group) != 12 {
			t.Fatalf("expected 12 works for formal group %d", g)
		}
		answers[g] = strings.Repeat("3", 11)
	}
	body["groups"] = groups
	answers[0] = "3"
	c.call("first", "POST", submit, body, 0, nil)
	answers[0] = answers[1]
	groups[0][0], groups[1][0] = groups[1][0], groups[0][0]
	c.call("first", "POST", submit, body, 0, nil)
	groups[0][0], groups[1][0] = groups[1][0], groups[0][0]
	for _, group := range groups {
		slices.Reverse(group)
	}
	c.call("first", "POST", submit, body, 200, &saved)
	body["revision"] = saved.Revision
	for _, group := range groups {
		slices.Reverse(group)
	}
	c.call("first", "PUT", save, body, 200, &saved)
	c.call("user0", "GET", "/api/voting", nil, 200, &second)
	if second.Draft != nil || second.Submitted != nil || len(second.Results) != 0 {
		t.Fatal("another voter's draft, submission or unpublished standings were exposed")
	}
	for _, group := range groups {
		slices.Reverse(group)
	}
	body["revision"] = second.Revision
	c.call("user0", "POST", submit, body, 200, &saved)
	state := c.admin("close_voting", nil)
	if state.Phase != "closed" || state.VotingBallots != 2 || len(state.Results) != 48 {
		t.Fatal("expected two counted formal ballots")
	}
	body["revision"] = saved.Revision
	c.call("user0", "POST", submit, body, 0, nil)
	c.call("user0", "GET", "/api/voting", nil, 200, &second)
	if len(second.Results) != 0 {
		t.Fatal("unpublished results visible to a participant")
	}
	c.call("user0", "GET", "/api/results.csv", nil, 0, nil)
	c.csv("admin", contestAdminURL+".csv?kind=voting", 48)
	c.admin("publish", nil)
	c.call("user0", "GET", "/api/voting", nil, 200, &second)
	if second.Phase != "published" || second.Ballots != 2 || !slices.Equal(state.Results, second.Results) {
		t.Fatal("published results differ from closed results")
	}
	// Opposite orders yield 5 points for every work. S+C outranks A+B,
	// including all 24 first-place ties across the top-12 boundary.
	for i, row := range second.Results {
		if row.Points != 5 || (i < 24 && (row.Rank != 1 || row.S != 1 || row.C != 1)) || (i >= 24 && (row.Rank != 25 || row.A != 1 || row.B != 1)) {
			t.Fatalf("incorrect rank for final row %d: %+v", i, row)
		}
	}
	c.csv("user0", "/api/results.csv", 48)
}
