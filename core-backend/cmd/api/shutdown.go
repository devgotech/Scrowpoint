package main

import (
	"strconv"
	"strings"
	"sync"
	"time"
)

// defaultReplacedExitGrace is how long a replaced server stays up before it
// exits, so the host can move traffic to the new server first.
const defaultReplacedExitGrace = 20 * time.Second

// replacedExitGrace reads REPLACED_EXIT_AFTER_SECONDS: whole seconds above
// zero. Anything else gives the default.
func replacedExitGrace(raw string) time.Duration {
	seconds, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || seconds <= 0 {
		return defaultReplacedExitGrace
	}
	return time.Duration(seconds) * time.Second
}

// shutdownOnce makes sure the shutdown steps run once, whether a signal or a
// replaced server starts them first.
type shutdownOnce struct {
	once sync.Once
	done chan struct{}
}

func newShutdownOnce() *shutdownOnce {
	return &shutdownOnce{done: make(chan struct{})}
}

// Run runs fn if nothing has started a shutdown yet; later callers wait for
// the first one to finish.
func (s *shutdownOnce) Run(fn func()) {
	s.once.Do(func() {
		defer close(s.done)
		fn()
	})
	<-s.done
}

// Wait blocks until the shutdown has finished. Main calls it once the server
// has closed, which only a shutdown causes.
func (s *shutdownOnce) Wait() {
	<-s.done
}
