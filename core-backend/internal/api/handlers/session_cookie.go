package handlers

import (
	"net/http"
	"os"
	"strings"
	"time"
)

// SessionCookieName holds the session token for browsers. It is httpOnly, so
// page scripts (and any injected script) can never read it; the browser sends
// it with same-site requests. API clients can still use a Bearer header.
const SessionCookieName = "sp_token"

// ClientHeader must accompany state-changing requests that are authenticated
// by the cookie. Browsers only let same-origin pages (or CORS-approved
// origins) add custom headers, which blocks cross-site request forgery.
const ClientHeader = "X-Scrowpoint-Client"

func cookieShouldBeSecure(r *http.Request) bool {
	if env := os.Getenv("ENV"); env != "" && env != "development" {
		return true
	}
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
}

// SetSessionCookie stores a session token in the httpOnly cookie.
func SetSessionCookie(w http.ResponseWriter, r *http.Request, token string, expiresAt time.Time) {
	maxAge := int(time.Until(expiresAt).Seconds())
	if maxAge < 1 {
		maxAge = 1
	}
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   cookieShouldBeSecure(r),
		SameSite: http.SameSiteLaxMode,
	})
}

// ClearSessionCookie removes the session cookie.
func ClearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   cookieShouldBeSecure(r),
		SameSite: http.SameSiteLaxMode,
	})
}

// writeAuthResponse answers a successful sign-in: the session goes into the
// httpOnly cookie, and the JSON body keeps the token for non-browser clients.
func writeAuthResponse(w http.ResponseWriter, r *http.Request, status int, data AuthResponseData) {
	if data.Token != "" {
		SetSessionCookie(w, r, data.Token, data.ExpiresAt)
	}
	JSONSuccess(w, status, data)
}
