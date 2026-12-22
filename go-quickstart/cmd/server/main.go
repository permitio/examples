// Command server runs the blog API on PORT (default 8080).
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

	"goquickstart/internal/blog"
	"goquickstart/internal/config"
	"goquickstart/internal/demo"
	"goquickstart/internal/permitclient"
	"goquickstart/internal/server"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))
	if err := run(log); err != nil {
		log.Error("The server stopped", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	settings, err := config.Load(".env", os.LookupEnv)
	if err != nil {
		return err
	}
	client, err := permitclient.New(settings)
	if err != nil {
		return err
	}
	defer client.Close()
	blogs := blog.NewStore()
	for _, seed := range demo.Blogs {
		blogs.Create(seed.Title, seed.Author)
	}
	httpServer := &http.Server{
		Addr:              ":" + settings.Port,
		Handler:           server.New(client, blogs, log),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	served := make(chan error, 1)
	go func() {
		log.Info("Listening", "port", settings.Port, "pdp", settings.PDPURL)
		served <- httpServer.ListenAndServe()
	}()

	select {
	case err := <-served:
		return err
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err = httpServer.Shutdown(shutdownCtx)
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}
