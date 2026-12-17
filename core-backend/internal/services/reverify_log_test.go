package services

import (
	"bytes"
	"context"
	"log"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
)

// The reason an admin types is staff text: it is kept in the KYC history but
// must never reach the server log (no request values in log lines).
func TestRequestReverificationLogsNoReason(t *testing.T) {
	service, _, user := kycTestFixture(t)
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })

	reason := "Name changed after marriage: Ada Obi-Okafor"
	if _, err := service.RequestReverification(context.Background(), uuid.New(), user.ID, reason); err != nil {
		t.Fatalf("RequestReverification: %v", err)
	}
	out := buf.String()
	if !strings.Contains(out, "requested re-verification") {
		t.Fatalf("expected a re-verification log line, got %q", out)
	}
	if strings.Contains(out, "marriage") || strings.Contains(out, "Okafor") {
		t.Fatalf("the admin's reason reached the log: %q", out)
	}
}
