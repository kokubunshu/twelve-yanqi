package main

import (
	"context"
	"embed"
	"io/fs"
	"net/http"
	"slices"
)

//go:embed web/ballot.css web/tier-swaps.js web/ballot.js web/contest-admin.css web/contest-admin.js
var contestAssets embed.FS

func (a *app) registerContest() {
	assets, err := fs.Sub(contestAssets, "web")
	if err != nil {
		panic(err)
	}
	for _, name := range []string{"ballot.css", "tier-swaps.js", "ballot.js", "contest-admin.css", "contest-admin.js"} {
		a.mux.Handle("GET /"+name, http.FileServerFS(assets))
	}
	a.mux.HandleFunc("GET /api/admin/contest", a.contestAdmin)
	a.mux.HandleFunc("POST /api/admin/contest", a.contestAdmin)
	a.mux.HandleFunc("GET /api/admin/contest/ballots", a.contestBallots)
	a.mux.HandleFunc("GET /api/admin/contest.csv", a.exportContest)
	a.mux.HandleFunc("GET /api/results.csv", a.exportContest)
	for _, stage := range []string{"audition", "voting"} {
		handler := a.ballotHandler(stage)
		a.mux.HandleFunc("GET /api/"+stage, handler)
		a.mux.HandleFunc("PUT /api/"+stage+"/draft", handler)
		a.mux.HandleFunc("POST /api/"+stage+"/submit", handler)
	}
}

// Preserve the existing stage paths. The dashboard and admin page use the
// same labels and each request gets its own slice instead of mutating globals.
func (a *app) currentStages(ctx context.Context) ([]eventStage, string, error) {
	var phase string
	if err := a.db.QueryRowContext(ctx, "SELECT phase FROM contest WHERE id=1").Scan(&phase); err != nil {
		return nil, "", err
	}
	stages := slices.Clone(eventStages)
	if phase != "nomination" {
		stages[0].Open = false
		stages[0].State = "已截止"
		stages[0].Description = "查看你的提名名单和实时提名池。"
	}
	switch phase {
	case "review":
		stages[1].State = "整理中"
		stages[1].Description = "正在核对跨库作品与海选分组。"
	case "audition":
		stages[1].Open = true
		stages[1].State = "已开放"
		stages[1].Description = "分组选择支持的作品，完成全部分组后提交。"
	case "qualified", "voting", "closed", "published":
		stages[1].State = "已截止"
		stages[1].Description = "海选已结束，48 部作品晋级。"
		stages[2].Description = "晋级作品已分为四组，请等待排名投票开放。"
		switch phase {
		case "voting":
			stages[2].Open = true
			stages[2].State = "已开放"
			stages[2].Description = "两两比较，完成四组作品的 S、A、B、C 分档。"
		case "closed":
			stages[2].State = "已截止"
			stages[2].Description = "排名投票已结束，结果将在核对后公布。"
		case "published":
			stages[2].State = "已公布"
			stages[2].Description = "查看十二盐器入选作品、完整排名及各档票数。"
		}
	}
	return stages, phase, nil
}

func stageLead(phase string) (string, string, string) {
	switch phase {
	case "review":
		return "提名已截止，候选作品整理中。", "/nomination", "查看提名"
	case "audition":
		return "海选已开放，分组选择你支持的作品。", "/audition", "进入海选"
	case "qualified":
		return "海选已截止，48 部作品晋级。", "/audition", "查看海选状态"
	case "voting":
		return "排名投票已开放，完成四组作品的两两比较。", "/voting", "进入投票"
	case "closed":
		return "排名投票已截止，等待公布结果。", "/voting", "查看投票状态"
	case "published":
		return "十二盐器最终排名已公布。", "/voting", "查看总榜"
	default:
		return "当前开放提名，海选和投票尚未开放。", "/nomination", "进入提名"
	}
}
