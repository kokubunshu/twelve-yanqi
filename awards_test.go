package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestAwardsFlowLimitsCharacterAndAdmin(t *testing.T) {
	ctx := context.Background()
	db, err := openStore(ctx, filepath.Join(t.TempDir(), "awards.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	cfg := config{publicOrigin: "http://127.0.0.1:8091"}
	a := newApp(cfg, db)

	memberToken := strings.Repeat("A", 43)
	adminToken := strings.Repeat("Q", 43)
	if err := a.saveSession(ctx, identity{Issuer: "test", Subject: "m1", Name: "成员甲"}, memberToken, ""); err != nil {
		t.Fatal(err)
	}
	if err := a.saveSession(ctx, identity{Issuer: "test", Subject: "m2", Name: "管理员乙", ClubRole: "manager"}, adminToken, ""); err != nil {
		t.Fatal(err)
	}

	var workIDs []int64
	for i := 1; i <= 4; i++ {
		sid := "v" + strconv.Itoa(i)
		id, err := a.saveCatalogWork(ctx, catalogWork{
			Source: vndb, SourceID: sid, Title: "作品 " + sid, OriginalTitle: "Orig " + sid,
		}, []byte("{}"))
		if err != nil {
			t.Fatal(err)
		}
		workIDs = append(workIDs, id)
	}

	req := func(method, path, token, origin string, body any) *httptest.ResponseRecorder {
		var reader *bytes.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			reader = bytes.NewReader(raw)
		} else {
			reader = bytes.NewReader(nil)
		}
		r := httptest.NewRequest(method, cfg.publicOrigin+path, reader)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if body != nil {
			r.Header.Set("Content-Type", "application/json")
		}
		if token != "" {
			r.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		}
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		return w
	}

	if got := req(http.MethodGet, "/api/awards", "", "", nil).Code; got != http.StatusUnauthorized {
		t.Fatalf("anonymous /api/awards got HTTP %d", got)
	}
	if got := req(http.MethodPost, "/api/awards/music", memberToken, "https://other.example", map[string]any{"work_id": workIDs[0]}).Code; got != http.StatusForbidden {
		t.Fatalf("cross-origin POST got HTTP %d", got)
	}

	// Music: 3 works max, no duplicate work, supports optional note (recommended track).
	for i := 0; i < 3; i++ {
		res := req(http.MethodPost, "/api/awards/music", memberToken, cfg.publicOrigin, map[string]any{
			"work_id": workIDs[i],
			"note":    "Track " + strconv.Itoa(i+1),
		})
		if res.Code != http.StatusOK {
			t.Fatalf("add music %d failed: %d %s", i, res.Code, res.Body.String())
		}
	}
	if got := req(http.MethodPost, "/api/awards/music", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0]}).Code; got != http.StatusConflict {
		t.Fatalf("duplicate or over-limit music got HTTP %d", got)
	}
	if got := req(http.MethodPost, "/api/awards/music", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[3]}).Code; got != http.StatusConflict {
		t.Fatalf("4th music entry got HTTP %d", got)
	}

	// Practical: same work allowed across different categories.
	if got := req(http.MethodPost, "/api/awards/practical", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0], "note": "实用"}).Code; got != http.StatusOK {
		t.Fatalf("add practical failed: HTTP %d", got)
	}

	// Character: requires character_name, allows multiple distinct characters from the same work.
	if got := req(http.MethodPost, "/api/awards/character", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0], "character_name": "   "}).Code; got != http.StatusBadRequest {
		t.Fatalf("empty character_name got HTTP %d", got)
	}
	if got := req(http.MethodPost, "/api/awards/character", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0], "character_name": "亚托莉"}).Code; got != http.StatusOK {
		t.Fatalf("add first character failed: HTTP %d", got)
	}
	if got := req(http.MethodPost, "/api/awards/character", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0], "character_name": "亚托莉"}).Code; got != http.StatusConflict {
		t.Fatalf("duplicate character on same work got HTTP %d", got)
	}
	resChar2 := req(http.MethodPost, "/api/awards/character", memberToken, cfg.publicOrigin, map[string]any{"work_id": workIDs[0], "character_name": "夏生"})
	if resChar2.Code != http.StatusOK {
		t.Fatalf("second character on same work failed: HTTP %d", resChar2.Code)
	}

	var state awardsState
	if err := json.Unmarshal(resChar2.Body.Bytes(), &state); err != nil {
		t.Fatal(err)
	}
	if len(state.Entries["music"]) != 3 || len(state.Entries["character"]) != 2 || len(state.Entries["practical"]) != 1 {
		t.Fatalf("unexpected entry counts: %+v", state.Entries)
	}

	// Update note on first music entry.
	musicID := state.Entries["music"][0].ID
	patchRes := req(http.MethodPatch, "/api/awards/music/"+strconv.FormatInt(musicID, 10), memberToken, cfg.publicOrigin, map[string]any{
		"note": "白金之森",
	})
	if patchRes.Code != http.StatusOK {
		t.Fatalf("patch note failed: %d %s", patchRes.Code, patchRes.Body.String())
	}

	// Admin awards JSON & CSV.
	if got := req(http.MethodGet, "/api/admin/awards", memberToken, "", nil).Code; got != http.StatusForbidden {
		t.Fatalf("non-admin /api/admin/awards got HTTP %d", got)
	}
	adminRes := req(http.MethodGet, "/api/admin/awards", adminToken, "", nil)
	if adminRes.Code != http.StatusOK {
		t.Fatalf("admin /api/admin/awards failed: %d", adminRes.Code)
	}
	var adminData adminAwardsData
	if err := json.Unmarshal(adminRes.Body.Bytes(), &adminData); err != nil {
		t.Fatal(err)
	}
	if adminData.Totals.Members != 1 || adminData.Totals.Entries != 6 {
		t.Fatalf("unexpected admin totals: %+v", adminData.Totals)
	}
	csvRes := req(http.MethodGet, "/api/admin/awards.csv?category=music", adminToken, "", nil)
	if csvRes.Code != http.StatusOK || !strings.Contains(csvRes.Body.String(), "白金之森") {
		t.Fatalf("unexpected awards csv: %d %s", csvRes.Code, csvRes.Body.String())
	}

	// Freezing awards nominations transitions to review and blocks further nomination edits.
	adminPost := func(path string, body any) *httptest.ResponseRecorder {
		return req(http.MethodPost, path, adminToken, cfg.publicOrigin, body)
	}
	freezeRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "freeze", "revision": 0})
	if freezeRes.Code != http.StatusOK {
		t.Fatalf("freeze failed: %d %s", freezeRes.Code, freezeRes.Body.String())
	}
	if got := req(http.MethodDelete, "/api/awards/music/"+strconv.FormatInt(musicID, 10), memberToken, cfg.publicOrigin, nil).Code; got != http.StatusConflict {
		t.Fatalf("delete after freeze got HTTP %d", got)
	}

	var contest awardsContestState
	if err := json.Unmarshal(freezeRes.Body.Bytes(), &contest); err != nil {
		t.Fatal(err)
	}
	if contest.Phase != "review" || len(contest.Candidates["music"]) != 3 || len(contest.Candidates["character"]) != 2 {
		t.Fatalf("unexpected frozen state: phase=%s music=%d char=%d", contest.Phase, len(contest.Candidates["music"]), len(contest.Candidates["character"]))
	}

	// Open audition, submit member ballot, close audition, open voting, submit pairwise ballot, close & publish.
	openAudRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "open_audition", "revision": contest.Revision})
	if openAudRes.Code != http.StatusOK {
		t.Fatalf("open_audition failed: %d %s", openAudRes.Code, openAudRes.Body.String())
	}
	_ = json.Unmarshal(openAudRes.Body.Bytes(), &contest)

	audViewRes := req(http.MethodGet, "/api/awards/audition", memberToken, "", nil)
	if audViewRes.Code != http.StatusOK {
		t.Fatalf("get audition view failed: %d", audViewRes.Code)
	}
	var audView awardsBallotView
	if err := json.Unmarshal(audViewRes.Body.Bytes(), &audView); err != nil {
		t.Fatal(err)
	}
	audSubmitRes := req(http.MethodPost, "/api/awards/audition/submit", memberToken, cfg.publicOrigin, map[string]any{
		"revision": 0,
		"categories": map[string][]int64{
			"music":     {audView.Candidates["music"][0].ID, audView.Candidates["music"][1].ID},
			"character": {audView.Candidates["character"][0].ID, audView.Candidates["character"][1].ID},
		},
	})
	if audSubmitRes.Code != http.StatusOK {
		t.Fatalf("submit audition failed: %d %s", audSubmitRes.Code, audSubmitRes.Body.String())
	}

	closeAudRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "close_audition", "revision": contest.Revision})
	if closeAudRes.Code != http.StatusOK {
		t.Fatalf("close_audition failed: %d %s", closeAudRes.Code, closeAudRes.Body.String())
	}
	_ = json.Unmarshal(closeAudRes.Body.Bytes(), &contest)

	openVoteRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "open_voting", "revision": contest.Revision})
	if openVoteRes.Code != http.StatusOK {
		t.Fatalf("open_voting failed: %d %s", openVoteRes.Code, openVoteRes.Body.String())
	}
	_ = json.Unmarshal(openVoteRes.Body.Bytes(), &contest)

	voteViewRes := req(http.MethodGet, "/api/awards/voting", memberToken, "", nil)
	if voteViewRes.Code != http.StatusOK {
		t.Fatalf("get voting view failed: %d", voteViewRes.Code)
	}
	var voteView awardsBallotView
	if err := json.Unmarshal(voteViewRes.Body.Bytes(), &voteView); err != nil {
		t.Fatal(err)
	}
	charCands := voteView.Candidates["character"]
	if len(charCands) != 2 {
		t.Fatalf("expected 2 character finalists, got %d", len(charCands))
	}
	voteSubmitRes := req(http.MethodPost, "/api/awards/voting/submit", memberToken, cfg.publicOrigin, map[string]any{
		"revision": 0,
		"categories": map[string]any{
			"character": map[string]any{
				"answers": "i1",
				"order":   []int64{charCands[1].ID, charCands[0].ID},
			},
			"music": map[string]any{"skipped": true},
		},
	})
	if voteSubmitRes.Code != http.StatusOK {
		t.Fatalf("submit voting failed: %d %s", voteSubmitRes.Code, voteSubmitRes.Body.String())
	}

	closeVoteRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "close_voting", "revision": contest.Revision})
	if closeVoteRes.Code != http.StatusOK {
		t.Fatalf("close_voting failed: %d %s", closeVoteRes.Code, closeVoteRes.Body.String())
	}
	_ = json.Unmarshal(closeVoteRes.Body.Bytes(), &contest)
	pubRes := adminPost("/api/admin/awards/contest", map[string]any{"action": "publish", "revision": contest.Revision})
	if pubRes.Code != http.StatusOK {
		t.Fatalf("publish failed: %d %s", pubRes.Code, pubRes.Body.String())
	}
	_ = json.Unmarshal(pubRes.Body.Bytes(), &contest)
	if len(contest.Finalists["music"]) == 0 || len(contest.Results["music"]) != 0 {
		t.Fatal("skipped award must have finalists but no ranked winners")
	}
	csvRes = req(http.MethodGet, "/api/admin/awards/contest.csv?kind=voting", adminToken, "", nil)
	if csvRes.Code != http.StatusOK || !strings.Contains(csvRes.Body.String(), "最佳音乐,本届空缺") {
		t.Fatal("missing vacant music award in results CSV")
	}
	if contest.Phase != "published" || len(contest.Results["character"]) != 2 || contest.Results["character"][0].Candidate.ID != charCands[1].ID {
		t.Fatalf("unexpected published character results: %+v", contest.Results["character"])
	}
}
