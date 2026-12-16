package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/url"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

type identity struct {
	Issuer   string `json:"iss"`
	Subject  string `json:"sub"`
	Name     string `json:"name"`
	ClubRole string `json:"club_role"`
}

type member struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	ClubRole string `json:"club_role,omitempty"`
}

func openStore(ctx context.Context, path string) (*sql.DB, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(abs), 0o700); err != nil {
		return nil, err
	}
	// SQLite file URIs use a leading slash before Windows drive letters.
	dbPath := filepath.ToSlash(abs)
	if filepath.VolumeName(abs) != "" && dbPath[0] != '/' {
		dbPath = "/" + dbPath
	}
	dbURL := url.URL{Scheme: "file", Path: dbPath}
	options := url.Values{"_pragma": {"busy_timeout(5000)", "foreign_keys(1)", "journal_mode(WAL)"}}
	dbURL.RawQuery = options.Encode()
	db, err := sql.Open("sqlite", dbURL.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS members (
			id INTEGER PRIMARY KEY, issuer TEXT NOT NULL, subject TEXT NOT NULL,
			name TEXT NOT NULL, UNIQUE (issuer, subject)
		);
		CREATE TABLE IF NOT EXISTS sessions (
			token_hash TEXT NOT NULL PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id),
			expires_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
		CREATE TABLE IF NOT EXISTS login_flows (
			state TEXT NOT NULL PRIMARY KEY, browser_hash TEXT NOT NULL,
			verifier TEXT NOT NULL, expires_at INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS login_flow_expiry ON login_flows(expires_at);
		CREATE TABLE IF NOT EXISTS works (
			id INTEGER PRIMARY KEY,
			source TEXT NOT NULL CHECK (source IN ('bangumi', 'vndb')),
			source_id TEXT NOT NULL,
			title TEXT NOT NULL,
			original_title TEXT NOT NULL,
			cover_url TEXT NOT NULL,
			details_json TEXT NOT NULL,
			updated_at INTEGER NOT NULL,
			UNIQUE (source, source_id)
		);
		CREATE TABLE IF NOT EXISTS nomination_draft_works (
			id INTEGER PRIMARY KEY,
			member_id INTEGER NOT NULL REFERENCES members(id),
			work_id INTEGER NOT NULL REFERENCES works(id),
			UNIQUE (member_id, work_id)
		);
		CREATE TABLE IF NOT EXISTS member_club_roles (
			member_id INTEGER PRIMARY KEY REFERENCES members(id),
			club_id INTEGER NOT NULL,
			country TEXT NOT NULL,
			role TEXT NOT NULL,
			checked_at INTEGER NOT NULL
		);
	`+contestSchema+awardsSchema)
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (a *app) saveFlow(ctx context.Context, state, browser, verifier string) error {
	now := time.Now()
	if _, err := a.db.ExecContext(ctx, "DELETE FROM login_flows WHERE expires_at <= ?", now.Unix()); err != nil {
		return err
	}
	_, err := a.db.ExecContext(ctx, `INSERT INTO login_flows (state, browser_hash, verifier, expires_at)
		VALUES (?, ?, ?, ?)`, state, tokenHash(browser), verifier, now.Add(flowLifetime).Unix())
	return err
}

func (a *app) takeFlow(ctx context.Context, state, browser string) (string, error) {
	var verifier string
	err := a.db.QueryRowContext(ctx, `DELETE FROM login_flows
		WHERE state = ? AND browser_hash = ? AND expires_at > ?
		RETURNING verifier`, state, tokenHash(browser), time.Now().Unix()).Scan(&verifier)
	return verifier, err
}

func (a *app) saveSession(ctx context.Context, id identity, token, previous string) error {
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var memberID int64
	if err := tx.QueryRowContext(ctx, `INSERT INTO members (issuer, subject, name) VALUES (?, ?, ?)
		ON CONFLICT (issuer, subject) DO UPDATE SET name = excluded.name
		RETURNING id`, id.Issuer, id.Subject, id.Name).Scan(&memberID); err != nil {
		return err
	}
	now := time.Now()
	// The club role is a snapshot of what VNF reported at this login. An empty
	// role removes any earlier grant so a revoked manager loses access on the
	// next login instead of keeping a stale row.
	if role := normalizeClubRole(id.ClubRole); role == "" {
		if _, err := tx.ExecContext(ctx, "DELETE FROM member_club_roles WHERE member_id = ?", memberID); err != nil {
			return err
		}
	} else if _, err := tx.ExecContext(ctx, `INSERT INTO member_club_roles (member_id, club_id, country, role, checked_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (member_id) DO UPDATE SET club_id = excluded.club_id, country = excluded.country,
			role = excluded.role, checked_at = excluded.checked_at`,
		memberID, adminClubID, adminClubCountry, role, now.Unix()); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?", now.Unix(), tokenHash(previous)); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO sessions VALUES (?, ?, ?)",
		tokenHash(token), memberID, now.Add(sessionLifetime).Unix()); err != nil {
		return err
	}
	return tx.Commit()
}

func (a *app) lookupSession(ctx context.Context, token string) (member, error) {
	var m member
	if token == "" {
		return m, sql.ErrNoRows
	}
	err := a.db.QueryRowContext(ctx, `SELECT members.id, members.name, COALESCE(roles.role, '') FROM sessions
		JOIN members ON members.id = sessions.member_id
		LEFT JOIN member_club_roles AS roles
			ON roles.member_id = members.id AND roles.club_id = ? AND roles.country = ?
		WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
		adminClubID, adminClubCountry, tokenHash(token), time.Now().Unix()).Scan(&m.ID, &m.Name, &m.ClubRole)
	return m, err
}
