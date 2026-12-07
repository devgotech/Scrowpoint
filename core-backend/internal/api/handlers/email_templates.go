package handlers

import (
	"os"
	"strings"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// renderEmail builds a message from a template in internal/emails, with links
// to base (the website). An empty base uses FRONTEND_BASE_URL.
func renderEmail(base, to string, email emails.Email) (services.EmailMessage, error) {
	if base == "" {
		base = strings.TrimSpace(os.Getenv("FRONTEND_BASE_URL"))
	}
	renderer, err := emails.New(base)
	if err != nil {
		return services.EmailMessage{}, err
	}
	return renderer.Message(to, email)
}
