package main

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestContestPreview is opt-in. None of the listeners, test identities or sample
// data are present in a release build. No database or issuer settings are read.
func TestContestPreview(t *testing.T) {
	if os.Getenv("YANQI_TEST_PREVIEW") != "1" {
		t.Skip("set YANQI_TEST_PREVIEW=1 to run the local browser fixture")
	}
	const appAddr, issuerAddr = "127.0.0.1:18191", "127.0.0.1:18190"
	cfg := config{
		address: appAddr, publicOrigin: "http://" + appAddr, issuer: "http://" + issuerAddr,
		embeddedLogin: true, clientID: "twelve-yanqi", clientSecret: strings.Repeat("p", 43),
	}
	db, err := openStore(context.Background(), filepath.Join(t.TempDir(), "preview.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	a := newApp(cfg, db)
	a.catalog.bangumiURL, a.catalog.vndbURL = cfg.issuer, cfg.issuer
	mock := http.NewServeMux()
	previewCatalog(t, a, mock)
	previewLogin(cfg, mock)

	stop := make(chan struct{}, 1)
	mock.HandleFunc("POST /stop", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Preview-Stop") != "1" {
			http.Error(w, "missing preview header", http.StatusForbidden)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		select {
		case stop <- struct{}{}:
		default:
		}
	})
	failed := make(chan error, 2)
	for address, handler := range map[string]http.Handler{issuerAddr: mock, appAddr: previewCookies(a)} {
		listener, err := net.Listen("tcp", address)
		if err != nil {
			t.Fatal(err)
		}
		server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second}
		defer func() {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			if err := server.Shutdown(ctx); err != nil {
				t.Error(err)
			}
		}()
		go func() { failed <- server.Serve(listener) }()
	}
	t.Logf("本地模拟活动 %s/ → VNF 账号登录 → 模拟管理员登录 或 模拟成员登录", cfg.publicOrigin)
	t.Logf("停止预览：Invoke-RestMethod -Method Post -Uri %s/stop -Headers @{'X-Preview-Stop'='1'}", cfg.issuer)
	select {
	case err := <-failed:
		t.Fatal(err)
	case <-stop:
	case <-time.After(45 * time.Minute):
	}
}

// Loopback cookies are shared across ports. Keep preview logins separate from
// users' other local Yanqi instances on the same host.
func previewCookies(next http.Handler) http.Handler {
	const prefix = "yanqi_preview_"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookies := r.Cookies()
		r.Header.Del("Cookie")
		for _, c := range cookies {
			if name, ok := strings.CutPrefix(c.Name, prefix); ok {
				c.Name = name
				r.AddCookie(c)
			}
		}
		rec := httptest.NewRecorder()
		next.ServeHTTP(rec, r)
		for name, values := range rec.Header() {
			for _, value := range values {
				if name == "Set-Cookie" {
					value = prefix + value
				}
				w.Header().Add(name, value)
			}
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(rec.Body.Bytes())
	})
}

func previewLogin(cfg config, mock *http.ServeMux) {
	type grant struct {
		user      identity
		challenge string
	}
	var codes sync.Map
	mock.HandleFunc(authorizePath, func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("redirect_uri") != cfg.publicOrigin+callbackPath || q.Get("client_id") != cfg.clientID ||
			!validToken(q.Get("state")) || !validToken(q.Get("code_challenge")) {
			http.Error(w, "unexpected authorization request", http.StatusBadRequest)
			return
		}
		if r.Method == http.MethodGet {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地模拟登录</title>
<style>body{padding:6%;font:16px system-ui;color:#24392a}button{padding:12px 18px;margin:6px;border:0;border-radius:8px;background:#2d6a4f;color:white;cursor:pointer}</style>
<h2>十二盐器 · 本地联调</h2><p>仅使用临时测试数据，无需填写账号。</p>
<form method="post"><button name="role" value="manager">模拟管理员登录</button><button name="role" value="member">模拟成员登录</button></form></html>`)
			return
		}
		user := identity{Issuer: cfg.issuer, Subject: "9001", Name: "测试成员"}
		if r.PostFormValue("role") == "manager" {
			user.Name, user.Subject, user.ClubRole = "测试管理员", "9002", "manager"
		}
		code, err := secureToken()
		if err != nil {
			http.Error(w, "could not create code", http.StatusInternalServerError)
			return
		}
		codes.Store(code, grant{user, q.Get("code_challenge")})
		callback := url.Values{"iss": {cfg.issuer}, "state": {q.Get("state")}, "code": {code}}
		http.Redirect(w, r, cfg.publicOrigin+callbackPath+"?"+callback.Encode(), http.StatusSeeOther)
	})
	mock.HandleFunc("POST "+tokenPath, func(w http.ResponseWriter, r *http.Request) {
		id, secret, ok := r.BasicAuth()
		raw, exists := codes.LoadAndDelete(r.FormValue("code"))
		hash := sha256.Sum256([]byte(r.FormValue("code_verifier")))
		if !ok || id != cfg.clientID || secret != cfg.clientSecret || !exists ||
			r.FormValue("redirect_uri") != cfg.publicOrigin+callbackPath ||
			base64.RawURLEncoding.EncodeToString(hash[:]) != raw.(grant).challenge {
			http.Error(w, "invalid grant", http.StatusBadRequest)
			return
		}
		writeCatalogJSON(w, http.StatusOK, raw.(grant).user)
	})
}

// Ten complete lists cover 100 works. The eleventh qualifies with three
// original entries, two of which point to the same work. The last is too short.
func previewCatalog(t *testing.T, a *app, mock *http.ServeMux) {
	t.Helper()
	titles := strings.Fields(`
	白色相簿2 星之梦 夏日口袋 海底的亚托莉 候鸟 小镇夜曲 悠久之翼 月光下的约定 水仙 樱之诗
	星空列车与白的旅行 昨日的足迹 奇想联结 海市蜃楼之馆 泡沫冬景 纸上的魔法使 暖雪之森 少女理论及其周边 秋之回忆 雨音开关
	遥远的未来 日落之前 风之信笺 碧蓝花园 玻璃之海 红叶坡 静谧午后 白昼流星 当夏蝉鸣泣时 昨夜星辰
	向日葵 迷途的羊 春风十里 幻想航线 无人的月台 灰色记忆 琥珀之城 千年回廊 世界尽头的歌声 飞向青空
	初雪樱 流光之庭 旅人日记 斑斓绘卷 银杏树下 记忆碎片 银河邮局 澄空物语 漫长的星期四 琉璃梦境
	月影魅像 冬日树影 黄昏电车 山茶花开时 返乡之路 深海来信 零点航班 独奏曲 青石巷 萤火之夏
	春天的脚步 苍之彼方的四重奏 幽灵镇 我们的放学后 夏空的英仙座 远方灯塔 水彩时光 黎明之前 无名小岛 万华镜
	日向的纸飞机 秋色恋华 近月少女的礼仪 彩虹尽头 雪人谜语 车站的猫 校园回声 透明的世界 樱花裁决 夜行旅客
	来自风平浪静的明天 七月钟声 梦见之药 遥仰凰华 时间的齿轮 太阳雨 魔法使之夜 海风轻拂 白日长梦 暗夜花火
	青空下的约定 夏日重现 风铃草的记忆 凌晨三点 流星世界线 冰雪融化之际 唱片店的秘密 群青的旋律 猫与红茶 终点站的约定
	`)
	if len(titles) != 100 {
		t.Fatalf("expected 100 preview titles, got %d", len(titles))
	}
	ctx := context.Background()
	art := []string{"/wallpapers/white-album-2.webp", "/wallpaper.webp", "/wallpapers/summer-pockets.webp", "/wallpapers/atri.webp"}
	ids := make([]int64, 101)
	type record struct {
		title string
		raw   json.RawMessage
	}
	records := make(map[string]record)
	for i, title := range append(titles, titles[0]) {
		n := i + 100001
		source, key := bangumi, strconv.Itoa(n)
		var data any = map[string]any{"id": n, "type": 4, "name": title, "name_cn": title, "summary": "本地测试用作品资料。"}
		if i%2 == 1 || i == 100 {
			source, key = vndb, "v"+key
			data = map[string]any{"id": key, "title": title, "description": "本地测试用作品资料。"}
		}
		raw, err := json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
		records[key] = record{title, raw}
		work := catalogWork{Source: source, SourceID: key, Title: title, CoverURL: a.cfg.publicOrigin + art[(i%100)%len(art)]}
		ids[i], err = a.saveCatalogWork(ctx, work, raw)
		if err != nil {
			t.Fatal(err)
		}
	}

	for n := 0; n < 12; n++ {
		var list []int64
		switch n {
		case 10:
			list = []int64{ids[0], ids[100], ids[2]}
		case 11:
			list = []int64{ids[0], ids[1]}
		default:
			list = ids[n*10 : n*10+10]
		}
		user := identity{Issuer: a.cfg.issuer, Subject: strconv.Itoa(n + 1), Name: fmt.Sprintf("提名成员 %02d", n+1)}
		token := "preview-member-" + user.Subject
		if err := a.saveSession(ctx, user, token, ""); err != nil {
			t.Fatal(err)
		}
		m, err := a.lookupSession(ctx, token)
		if err != nil {
			t.Fatal(err)
		}
		for _, id := range list {
			if _, status, err := a.saveNominationChange(ctx, m.ID, id, true); err != nil || status != http.StatusOK {
				t.Fatalf("seed nomination: %d %v", status, err)
			}
		}
	}

	// Keep the details dialog and search local as well.
	mock.HandleFunc("GET /v0/subjects/{id}", func(w http.ResponseWriter, r *http.Request) {
		writeCatalogJSON(w, http.StatusOK, records[r.PathValue("id")].raw)
	})
	search := func(w http.ResponseWriter, r *http.Request) {
		var query struct {
			Keyword string   `json:"keyword"`
			Filters []string `json:"filters"`
		}
		_ = json.NewDecoder(r.Body).Decode(&query)
		isVNDB := r.URL.Path == "/vn"
		responseKey := "data"
		if isVNDB {
			responseKey = "results"
			if len(query.Filters) == 3 {
				query.Keyword = query.Filters[2]
			}
		}
		rows := []json.RawMessage{}
		for key, item := range records {
			if strings.HasPrefix(key, "v") == isVNDB && (query.Keyword == key || strings.Contains(item.title, query.Keyword)) {
				rows = append(rows, item.raw)
			}
		}
		writeCatalogJSON(w, http.StatusOK, map[string]any{responseKey: rows})
	}
	mock.HandleFunc("POST /v0/search/subjects", search)
	mock.HandleFunc("POST /vn", search)
}
