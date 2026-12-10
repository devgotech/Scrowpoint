package main

import (
	"testing"
	"time"
)

func TestReplacedExitGrace(t *testing.T) {
	for _, test := range []struct {
		name string
		raw  string
		want time.Duration
	}{
		{"empty", "", 20 * time.Second},
		{"not a number", "soon", 20 * time.Second},
		{"decimal", "1.5", 20 * time.Second},
		{"zero", "0", 20 * time.Second},
		{"negative", "-5", 20 * time.Second},
		{"valid", "45", 45 * time.Second},
		{"padded", " 7 ", 7 * time.Second},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := replacedExitGrace(test.raw); got != test.want {
				t.Fatalf("replacedExitGrace(%q) = %s, want %s", test.raw, got, test.want)
			}
		})
	}
}

func TestShutdownOnceRunsOnce(t *testing.T) {
	shutdown := newShutdownOnce()
	runs := 0
	shutdown.Run(func() { runs++ })
	shutdown.Run(func() { runs++ })
	shutdown.Wait()
	if runs != 1 {
		t.Fatalf("shutdown ran %d times, want 1", runs)
	}
}
