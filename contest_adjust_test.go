package main

import (
	"slices"
	"strings"
	"testing"
)

func prepareRanking(t *testing.T) (*contestTestClient, ballot) {
	c := newContestTestClient(t, 5)
	c.admin("", nil)
	c.admin("freeze", nil)
	state := c.admin("open_audition", nil)
	picks := [][]int64{state.Groups[0][:10], state.Groups[1][:10]}
	c.call("admin", "POST", "/api/audition/submit", ballot{Groups: picks}, 200, nil)
	state = c.admin("merge", map[string]any{"adjust": true, "left": picks[0][0], "right": picks[0][1]})
	var view ballotView
	c.call("admin", "GET", "/api/audition", nil, 200, &view)
	if len(view.Submitted.Groups[0]) != 9 || view.Revision != 2 || state.AuditionBallots != 1 {
		t.Fatal("duplicate audition vote not reconciled")
	}
	c.admin("delete", map[string]any{"adjust": true, "ids": []int64{picks[1][0]}})
	c.admin("close_audition", nil)
	c.admin("open_voting", nil)
	view = ballotView{}
	c.call("admin", "GET", "/api/voting", nil, 200, &view)
	vote := ballot{Groups: make([][]int64, 4), Answers: make([]string, 4)}
	for i, g := range view.Groups {
		for _, w := range g {
			vote.Groups[i] = append(vote.Groups[i], w.ID)
		}
		vote.Answers[i] = strings.Repeat("1", 20)
	}
	vote.Groups[0][0], vote.Groups[0][11] = vote.Groups[0][11], vote.Groups[0][0]
	vote.Answers[0] += "!"
	c.call("admin", "POST", "/api/voting/submit", vote, 200, nil)
	return c, vote
}

func TestRankingAdjustments(t *testing.T) {
	c, b := prepareRanking(t)
	var report voterReport
	c.call("admin", "GET", contestAdminURL+"/ballots?stage=voting", nil, 200, &report)
	if report.Submitted != 1 || report.Stage != "voting" {
		t.Fatal("missing ranking participant")
	}
	if !strings.Contains(c.csv("admin", contestAdminURL+".csv?kind=voting_voters", 1), "S · ") {
		t.Fatal("missing tiers")
	}
	c.call("user0", "PUT", "/api/voting/draft", ballot{Groups: make([][]int64, 4), Answers: []string{"i1", "i2", "i", "i"}}, 200, nil)
	group := b.Groups[0]
	state := c.admin("merge", map[string]any{"adjust": true, "left": group[9], "right": group[0], "title": "合并作品"})
	if len(state.Results) != 47 || len(state.FinalCandidates) != 47 || len(state.Candidates) != 51 {
		t.Fatal("wrong stage roster")
	}
	var view ballotView
	c.call("admin", "GET", "/api/voting", nil, 200, &view)
	if view.Submitted.Groups[0][0] != group[9] || len(view.Draft.Groups[0]) != 11 || !slices.Equal(view.Draft.Groups[1], b.Groups[1]) {
		t.Fatal("failed to keep higher position or preserve other group")
	}
	var partial ballotView
	c.call("user0", "GET", "/api/voting", nil, 200, &partial)
	if partial.Draft.Answers[0] != "i" || partial.Draft.Answers[1] != "i2" {
		t.Fatal("wrong partial reset")
	}
	body := map[string]any{"groups": view.Draft.Groups, "answers": view.Draft.Answers, "revision": 1}
	c.call("user0", "POST", "/api/voting/submit", body, 400, nil)
	c.call("admin", "POST", "/api/voting/submit", body, 409, nil)
	body["revision"] = view.Revision
	c.call("admin", "POST", "/api/voting/submit", body, 200, nil)
	state = c.admin("close_voting", nil)
	state = c.admin("delete", map[string]any{"adjust": true, "ids": []int64{group[1]}})
	if len(state.Results) != 46 || state.Results[0].Points != 4 || state.VotingBallots != 1 {
		t.Fatal("invalid adjusted scores")
	}
	c.call("admin", "POST", contestAdminURL, map[string]any{"revision": c.revision, "action": "delete", "adjust": true, "ids": []int64{group[2]}}, 400, nil)
	c.admin("publish", nil)
	c.call("admin", "POST", contestAdminURL, map[string]any{"revision": c.revision, "action": "delete", "adjust": true, "ids": []int64{group[3]}}, 409, nil)
}

func TestManualTierSwaps(t *testing.T) {
	ids := []int64{1, 2, 3}
	if !checkAwardComparison(ids, "i22!", []int64{3, 2, 1}) || checkAwardComparison(ids, "i2!", ids) || checkAwardComparison(ids, "i22!", []int64{1, 1, 3}) {
		t.Fatal("award manual swap validation")
	}
	group := []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}
	if checkComparison(group, "i1!", group) || checkComparison(group, "i"+strings.Repeat("3", 11)+"!", append(group[:11:11], 1)) {
		t.Fatal("incomplete or duplicate swap")
	}
}
