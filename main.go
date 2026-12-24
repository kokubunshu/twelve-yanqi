package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if err := run(); err != nil {
		slog.Error("twelve yanqi", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	startup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	db, err := openStore(startup, cfg.databasePath)
	cancel()
	if err != nil {
		return err
	}
	defer db.Close()
	if err = countSavedBallots(context.Background(), db); err != nil {
		return err
	}

	server := &http.Server{
		Addr: cfg.address, Handler: newApp(cfg, db),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second,
		WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second,
	}
	stopped, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serve := make(chan error, 1)
	go func() {
		slog.Info("twelve yanqi listening", "address", cfg.address)
		serve <- server.ListenAndServe()
	}()
	select {
	case err := <-serve:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-stopped.Done():
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return server.Shutdown(ctx)
	}
}
