package handlers

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// securityEmailTimeout bounds a security alert sent after the response.
const securityEmailTimeout = 30 * time.Second

// sendLater emails to in the background, so a slow mail server never holds
// up signing in or changing a password. A failure is logged (and recorded in
// the email log), not shown to the user.
// welcomeIfNew sends the welcome email once to a new customer account: after
// its sign-up code is confirmed, or when a Google or Facebook sign-in has just
// created it (maxAge). See AuthService.ClaimWelcomeEmail.
func (h *AuthHandler) welcomeIfNew(userID uuid.UUID, maxAge time.Duration) {
	if user, ok := h.authService.ClaimWelcomeEmail(context.Background(), userID, maxAge); ok {
		h.sendLater(user.Email, emails.Welcome{UserName: user.Name})
	}
}

func (h *AuthHandler) sendLater(to string, email emails.Email) {
	if strings.TrimSpace(to) == "" {
		return
	}
	msg, err := renderEmail("", to, email)
	if err != nil {
		log.Printf("[AUTH] render %s: %v", email.Name(), err)
		return
	}
	h.background.Add(1)
	go func() {
		defer h.background.Done()
		ctx, cancel := context.WithTimeout(context.Background(), securityEmailTimeout)
		defer cancel()
		if _, err := h.deliverEmailCtx(ctx, msg); err != nil {
			log.Printf("[AUTH] send %s: %v", email.Name(), err)
		}
	}()
}

// WaitForEmails blocks until every background email has been dealt with.
func (h *AuthHandler) WaitForEmails() { h.background.Wait() }

// alertNewSignIn emails the account when it signs in from a browser or device
// it hasn't used before.
func (h *AuthHandler) alertNewSignIn(user *db.User, session *services.Session) {
	if user == nil || session == nil || !h.authService.IsNewDevice(user.ID, session.ID) {
		return
	}
	h.sendLater(user.Email, emails.NewSignInAlert{Device: deviceName(session.UserAgent), At: session.CreatedAt})
}

// deviceName turns a browser's user agent into "Chrome on Windows". It
// returns "" when it can't tell.
func deviceName(userAgent string) string {
	ua := strings.ToLower(userAgent)
	if ua == "" {
		return ""
	}
	browser := ""
	switch {
	case strings.Contains(ua, "edg/") || strings.Contains(ua, "edga/") || strings.Contains(ua, "edgios/"):
		browser = "Edge"
	case strings.Contains(ua, "opr/") || strings.Contains(ua, "opera"):
		browser = "Opera"
	case strings.Contains(ua, "samsungbrowser/"):
		browser = "Samsung Internet"
	case strings.Contains(ua, "firefox/") || strings.Contains(ua, "fxios/"):
		browser = "Firefox"
	case strings.Contains(ua, "chrome/") || strings.Contains(ua, "crios/"):
		browser = "Chrome"
	case strings.Contains(ua, "safari/"):
		browser = "Safari"
	}
	system := ""
	switch {
	case strings.Contains(ua, "iphone"):
		system = "iPhone"
	case strings.Contains(ua, "ipad"):
		system = "iPad"
	case strings.Contains(ua, "android"):
		system = "Android"
	case strings.Contains(ua, "windows"):
		system = "Windows"
	case strings.Contains(ua, "mac os x") || strings.Contains(ua, "macintosh"):
		system = "Mac"
	case strings.Contains(ua, "cros"):
		system = "Chromebook"
	case strings.Contains(ua, "linux"):
		system = "Linux"
	}
	switch {
	case browser != "" && system != "":
		return browser + " on " + system
	case browser != "":
		return browser
	default:
		return system
	}
}
