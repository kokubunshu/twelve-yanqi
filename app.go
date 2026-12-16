package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const (
	flowLifetime    = 10 * time.Minute
	sessionLifetime = 12 * time.Hour
	flowCookie      = "yanqi_flow"
	popupCookie     = "yanqi_popup"
	sessionCookie   = "yanqi_session"
)

//go:embed web/index.tmpl
var indexHTML string

//go:embed web/styles.css
var siteCSS string

//go:embed web/catalog.js
var catalogJS string

//go:embed web/work-details.js
var workDetailsJS string

//go:embed web/nomination-export.js
var nominationExportJS string

//go:embed web/view-transition.js
var viewTransitionJS string

//go:embed web/navigation.js
var navigationJS string

//go:embed web/login.js
var loginJS string

//go:embed web/login-complete.js
var loginCompleteJS string

//go:embed web/wallpaper.webp
var eventWallpaper []byte

//go:embed web/wallpapers/*.webp
var eventWallpapers embed.FS

//go:embed web/wallpapers.js
var wallpaperJS string

//go:embed web/club-logo.png
var clubLogo []byte

//go:embed web/poster-emblem.png
var posterEmblem []byte

//go:embed web/admin.tmpl
var adminHTML string

//go:embed web/admin.css
var adminCSS string

//go:embed web/motion.css
var motionCSS string

//go:embed web/motion.js
var motionJS string

//go:embed web/pool.css
var poolCSS string

//go:embed web/pool.js
var poolJS string

//go:embed web/theme.js
var themeJS string

//go:embed web/chibi/*.webp
var stageChibis embed.FS

var indexPage = template.Must(template.New("index").Parse(indexHTML))

var adminPage = template.Must(template.New("admin").Parse(adminHTML))

// 阶段下的二级视图。提名阶段目前有提名表和实时提名池，其他阶段后续可以照此添加。
type eventSubtab struct {
	Key, Name string
}

type eventStage struct {
	Path, Name, State, Description, Chibi string
	Open                                  bool
	Subtabs                               []eventSubtab
}

var eventStages = []eventStage{
	{"/nomination", "提名", "已开放", "搜索视觉小说，整理你的提名名单。", "chibi-127.webp", true,
		[]eventSubtab{{"form", "提名表"}, {"pool", "实时提名池"}}},
	{"/audition", "海选", "暂未开放", "提名阶段结束后，将公布海选安排。", "chibi-12.webp", false, nil},
	{"/voting", "投票", "暂未开放", "海选阶段结束后，将公布投票安排。", "chibi-66.webp", false, nil},
}

type app struct {
	cfg     config
	db      *sql.DB
	http    *http.Client
	mux     *http.ServeMux
	catalog catalogClient
}

func newApp(cfg config, db *sql.DB) *app {
	a := &app{
		cfg: cfg, db: db, mux: http.NewServeMux(),
		http: &http.Client{
			Timeout: 8 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
	a.mux.HandleFunc("GET /{$}", a.index)
	a.mux.HandleFunc("GET /dashboard", a.index)
	a.mux.HandleFunc("GET /awards", a.index)
	for _, stage := range eventStages {
		a.mux.HandleFunc("GET "+stage.Path, a.index)
	}
	a.mux.HandleFunc("GET /styles.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		_, _ = io.WriteString(w, siteCSS)
	})
	a.mux.HandleFunc("GET /catalog.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, catalogJS)
	})
	a.mux.HandleFunc("GET /work-details.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, workDetailsJS)
	})
	a.mux.HandleFunc("GET /nomination-export.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, nominationExportJS)
	})
	a.mux.HandleFunc("GET /view-transition.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, viewTransitionJS)
	})
	a.mux.HandleFunc("GET /navigation.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, navigationJS)
	})
	a.mux.HandleFunc("GET /login.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, loginJS)
	})
	a.mux.HandleFunc("GET /login-complete.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, loginCompleteJS)
	})
	a.mux.HandleFunc("GET /wallpaper.webp", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/webp")
		_, _ = w.Write(eventWallpaper)
	})
	a.mux.HandleFunc("GET /wallpapers/{name}", func(w http.ResponseWriter, r *http.Request) {
		art, err := eventWallpapers.ReadFile("web/wallpapers/" + r.PathValue("name"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/webp")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_, _ = w.Write(art)
	})
	a.mux.HandleFunc("GET /wallpapers.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, wallpaperJS)
	})
	a.mux.HandleFunc("GET /club-logo.png", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(clubLogo)
	})
	a.mux.HandleFunc("GET /poster-emblem.png", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(posterEmblem)
	})
	a.mux.HandleFunc("GET /chibi/{name}", func(w http.ResponseWriter, r *http.Request) {
		art, err := stageChibis.ReadFile("web/chibi/" + r.PathValue("name"))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/webp")
		_, _ = w.Write(art)
	})
	a.catalog = catalogClient{
		http: a.http, bangumiURL: "https://api.bgm.tv", vndbURL: "https://api.vndb.org/kana",
	}
	a.mux.HandleFunc("GET /api/catalog/search", a.searchCatalog)
	a.mux.HandleFunc("GET /api/catalog/bangumi-cover", a.getBangumiCover)
	a.mux.HandleFunc("GET /api/catalog/works/{source}/{id}", a.catalogWorkDetails)
	a.mux.HandleFunc("POST /api/catalog/import", a.importCatalogWork)
	a.mux.HandleFunc("GET /api/nomination/draft", a.getNominationDraft)
	a.mux.HandleFunc("GET /api/nomination/pool", a.getNominationPool)
	a.mux.HandleFunc("GET /api/nomination/draft/{work}/artwork", a.getNominationArtwork)
	a.mux.HandleFunc("PUT /api/nomination/draft/{work}", a.changeNominationDraft)
	a.mux.HandleFunc("DELETE /api/nomination/draft/{work}", a.changeNominationDraft)
	a.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if err := a.db.PingContext(r.Context()); err != nil {
			http.Error(w, "unavailable", http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, "ok\n")
	})
	a.mux.HandleFunc("GET /auth/vnf", a.beginLogin)
	a.mux.HandleFunc("GET /auth/qq", a.beginLogin)
	a.mux.HandleFunc("GET "+callbackPath, a.finishLogin)
	a.mux.HandleFunc("POST /auth/logout", a.logout)
	a.mux.HandleFunc("GET /api/session", a.session)
	a.mux.HandleFunc("GET /admin", a.adminIndex)
	a.mux.HandleFunc("GET /admin.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		_, _ = io.WriteString(w, adminCSS)
	})
	a.mux.HandleFunc("GET /api/admin/overview", a.adminOverview)
	a.mux.HandleFunc("GET /api/admin/export.csv", a.adminExport)
	a.mux.HandleFunc("GET /motion.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		_, _ = io.WriteString(w, motionCSS)
	})
	a.mux.HandleFunc("GET /motion.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, motionJS)
	})
	a.mux.HandleFunc("GET /pool.css", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
		_, _ = io.WriteString(w, poolCSS)
	})
	a.mux.HandleFunc("GET /pool.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, poolJS)
	})
	a.mux.HandleFunc("GET /theme.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		_, _ = io.WriteString(w, themeJS)
	})
	a.registerContest()
	a.registerAwards()
	return a
}

func (a *app) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' "+bangumiCoverOrigin+" "+vndbCoverOrigin+"; frame-src 'self' "+a.cfg.issuer+" https://graph.qq.com https://xui.ptlogin2.qq.com https://ssl.ptlogin2.qq.com; form-action 'self'; frame-ancestors 'self'; base-uri 'none'")
	w.Header().Set("Cache-Control", "no-store")
	a.mux.ServeHTTP(w, r)
}

func (a *app) index(w http.ResponseWriter, r *http.Request) {
	m, err := a.lookupSession(r.Context(), a.readCookie(r, sessionCookie))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		http.Error(w, "暂时无法读取登录状态。", http.StatusServiceUnavailable)
		return
	}
	signedIn := err == nil
	if signedIn && r.URL.Path == "/" {
		http.Redirect(w, r, "/dashboard", http.StatusSeeOther)
		return
	}
	if !signedIn && r.URL.Path != "/" {
		http.Redirect(w, r, "/", http.StatusSeeOther)
		return
	}
	stages, phase, err := a.currentStages(r.Context())
	if err != nil {
		http.Error(w, "暂时无法读取活动。", http.StatusServiceUnavailable)
		return
	}
	awardsPhase, err := readAwardsPhase(r.Context(), a.db)
	if err != nil {
		http.Error(w, "暂时无法读取单项奖。", http.StatusServiceUnavailable)
		return
	}
	lead, entry, action := stageLead(phase)
	var current eventStage
	if r.URL.Path == "/awards" {
		current = eventStage{Path: "/awards", Name: "年度单项奖"}
	} else {
		for _, stage := range stages {
			if stage.Path == r.URL.Path {
				current = stage
				break
			}
		}
	}
	status := map[string]string{
		"cancelled": "已取消 VNF 授权。",
		"expired":   "登录流程已失效，请重新登录。",
		"failed":    "暂时无法完成登录，请重试。",
	}[r.URL.Query().Get("login")]
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_ = indexPage.Execute(w, struct {
		SignedIn                   bool
		Name                       string
		Status                     string
		Path                       string
		Current                    eventStage
		Stages                     []eventStage
		Admin                      bool
		EmbeddedLogin              bool
		AwardsOpen                 bool
		AwardsPhase                string
		Phase, Lead, Entry, Action string
	}{signedIn, m.Name, status, r.URL.Path, current, stages, signedIn && normalizeClubRole(m.ClubRole) != "", a.cfg.embeddedLogin, awardsOpenForPhase(awardsPhase), awardsPhase, phase, lead, entry, action})
}

func (a *app) session(w http.ResponseWriter, r *http.Request) {
	m, err := a.lookupSession(r.Context(), a.readCookie(r, sessionCookie))
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		http.Error(w, "暂时无法读取登录状态。", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	result := struct {
		LoggedIn bool    `json:"logged_in"`
		Member   *member `json:"member,omitempty"`
	}{LoggedIn: err == nil}
	if result.LoggedIn {
		result.Member = &m
	}
	_ = json.NewEncoder(w).Encode(result)
}

func secureToken() (string, error) {
	var token [32]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(token[:]), nil
}

func validToken(token string) bool {
	if len(token) != 43 {
		return false
	}
	_, err := base64.RawURLEncoding.Strict().DecodeString(token)
	return err == nil
}

func (a *app) beginLogin(w http.ResponseWriter, r *http.Request) {
	tokens := make([]string, 3)
	for i := range tokens {
		token, err := secureToken()
		if err != nil {
			http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
			return
		}
		tokens[i] = token
	}
	state, browser, verifier := tokens[0], tokens[1], tokens[2]
	if err := a.saveFlow(r.Context(), state, browser, verifier); err != nil {
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	a.setCookie(w, flowCookie, browser, flowLifetime)
	if r.URL.Path == "/auth/qq" && r.URL.Query().Get("popup") == "1" {
		a.setCookie(w, popupCookie, state, flowLifetime)
	}
	challenge := sha256.Sum256([]byte(verifier))
	query := url.Values{
		"client_id": {a.cfg.clientID}, "redirect_uri": {a.cfg.publicOrigin + callbackPath},
		"response_type": {"code"}, "state": {state},
		"code_challenge":        {base64.RawURLEncoding.EncodeToString(challenge[:])},
		"code_challenge_method": {"S256"},
	}
	if r.URL.Query().Get("embedded") == "1" {
		query.Set("embedded", "1")
	}
	authorizeTarget := authorizePath + "?" + query.Encode()
	if r.URL.Path == "/auth/qq" {
		qqParams := url.Values{
			"action": {"qq_auth"}, "mode": {"login"},
			"return_to": {strings.TrimPrefix(authorizeTarget, "/")},
		}
		authorizeTarget = "/api/auth.php?" + qqParams.Encode()
	}
	http.Redirect(w, r, a.cfg.issuer+authorizeTarget, http.StatusSeeOther)
}

func (a *app) finishLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	query := r.URL.Query()
	state, browser := query.Get("state"), a.readCookie(r, flowCookie)
	if query.Get("iss") != a.cfg.issuer || !validToken(state) || !validToken(browser) {
		http.Redirect(w, r, "/?login=expired", http.StatusSeeOther)
		return
	}
	verifier, err := a.takeFlow(r.Context(), state, browser)
	if errors.Is(err, sql.ErrNoRows) {
		http.Redirect(w, r, "/?login=expired", http.StatusSeeOther)
		return
	}
	if err != nil {
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	a.setCookie(w, flowCookie, "", -1)
	popup := a.readCookie(r, popupCookie) == state
	if popup {
		a.setCookie(w, popupCookie, "", -1)
	}
	switch query.Get("error") {
	case "access_denied":
		http.Redirect(w, r, "/?login=cancelled", http.StatusSeeOther)
		return
	case "":
	default:
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	code := query.Get("code")
	if !validToken(code) {
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	id, err := a.exchange(r.Context(), code, verifier)
	if err != nil {
		slog.Warn("VNF identity exchange failed", "error", err)
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	token, err := secureToken()
	if err != nil {
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	if err := a.saveSession(r.Context(), id, token, a.readCookie(r, sessionCookie)); err != nil {
		http.Redirect(w, r, "/?login=failed", http.StatusSeeOther)
		return
	}
	a.setCookie(w, sessionCookie, token, sessionLifetime)
	if popup {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>授权完成 · 十二盐器</title><link rel="stylesheet" href="/styles.css"><script src="/login-complete.js" defer></script><main class="login-complete"><h1>授权完成</h1><p>正在返回十二盐器。</p><a href="/dashboard" class="button">进入活动中控</a></main></html>`)
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

func (a *app) exchange(ctx context.Context, code, verifier string) (identity, error) {
	form := url.Values{
		"grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier},
		"redirect_uri": {a.cfg.publicOrigin + callbackPath},
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, a.cfg.issuer+tokenPath, strings.NewReader(form.Encode()))
	if err != nil {
		return identity{}, err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	request.Header.Set("Accept", "application/json")
	request.SetBasicAuth(a.cfg.clientID, a.cfg.clientSecret)
	response, err := a.http.Do(request)
	if err != nil {
		return identity{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return identity{}, fmt.Errorf("VNF returned HTTP %d", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, 4097))
	if err != nil {
		return identity{}, err
	}
	var id identity
	if len(body) > 4096 || json.Unmarshal(body, &id) != nil {
		return identity{}, errors.New("invalid VNF identity response")
	}
	subject, err := strconv.ParseInt(id.Subject, 10, 64)
	if err != nil || subject <= 0 || strconv.FormatInt(subject, 10) != id.Subject || id.Issuer != a.cfg.issuer {
		return identity{}, errors.New("VNF identity did not match the configured issuer or subject")
	}
	return id, nil
}

func (a *app) sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		if referer, err := url.Parse(r.Referer()); err == nil && referer.User == nil {
			origin = referer.Scheme + "://" + referer.Host
		}
	}
	return origin == a.cfg.publicOrigin
}

func (a *app) logout(w http.ResponseWriter, r *http.Request) {
	if !a.sameOrigin(r) {
		http.Error(w, "请求来源无效。", http.StatusForbidden)
		return
	}
	if token := a.readCookie(r, sessionCookie); token != "" {
		if _, err := a.db.ExecContext(r.Context(), "DELETE FROM sessions WHERE token_hash = ?", tokenHash(token)); err != nil {
			http.Error(w, "暂时无法退出登录。", http.StatusServiceUnavailable)
			return
		}
	}
	a.setCookie(w, sessionCookie, "", -1)
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

func (a *app) cookieName(name string) string {
	if strings.HasPrefix(a.cfg.publicOrigin, "https://") {
		return "__Host-" + name
	}
	return name
}

func (a *app) readCookie(r *http.Request, name string) string {
	cookie, err := r.Cookie(a.cookieName(name))
	if err != nil || !validToken(cookie.Value) {
		return ""
	}
	return cookie.Value
}

func (a *app) setCookie(w http.ResponseWriter, name, value string, maxAge time.Duration) {
	cookie := &http.Cookie{
		Name: a.cookieName(name), Value: value, Path: "/", HttpOnly: true,
		Secure: strings.HasPrefix(a.cfg.publicOrigin, "https://"), SameSite: http.SameSiteLaxMode,
		MaxAge: int(maxAge.Seconds()),
	}
	if maxAge < 0 {
		cookie.MaxAge = -1
		cookie.Expires = time.Unix(1, 0)
	}
	http.SetCookie(w, cookie)
}
