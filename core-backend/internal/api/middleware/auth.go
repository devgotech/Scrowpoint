package middleware

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"core-backend/internal/api/handlers"
	"core-backend/internal/db"
)

type contextKey string

const (
	UserClaimsKey contextKey = "user_claims"
)

type CustomClaims struct {
	UserID    uuid.UUID   `json:"userId"`
	Email     string      `json:"email"`
	Role      db.UserRole `json:"role"`
	SessionID uuid.UUID   `json:"sessionId"`
	jwt.RegisteredClaims
}

// SessionValidator confirms a token's server-side session is still live and
// returns the account's current role. *services.AuthService implements it.
type SessionValidator interface {
	ValidateSession(ctx context.Context, userID, sessionID uuid.UUID) (db.UserRole, error)
}

type AuthMiddleware struct {
	jwtSecret []byte
	sessions  SessionValidator
}

// SetSessionValidator enables per-request session checks, so logging out,
// revoking a session, suspending an account, or changing a role takes effect
// immediately instead of when the token expires.
func (m *AuthMiddleware) SetSessionValidator(v SessionValidator) {
	m.sessions = v
}

func NewAuthMiddleware(secret string) *AuthMiddleware {
	return &AuthMiddleware{
		jwtSecret: []byte(secret),
	}
}

func (m *AuthMiddleware) GenerateToken(user *db.User, sessionID uuid.UUID, ttl time.Duration) (string, error) {
	claims := CustomClaims{
		UserID:    user.ID,
		Email:     user.Email,
		Role:      user.Role,
		SessionID: sessionID,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(ttl)),
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			NotBefore: jwt.NewNumericDate(time.Now()),
			Issuer:    "scrowpoint-escrow",
			Subject:   user.ID.String(),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(m.jwtSecret)
}

func (m *AuthMiddleware) Authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// A Bearer header (API clients, the short-lived 2FA challenge token)
		// wins; browsers otherwise send the httpOnly session cookie.
		var tokenStr string
		fromCookie := false
		if authHeader := r.Header.Get("Authorization"); authHeader != "" {
			parts := strings.SplitN(authHeader, " ", 2)
			if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
				handlers.JSONError(w, http.StatusUnauthorized, "Invalid Authorization header format. Expected Bearer <token>")
				return
			}
			tokenStr = parts[1]
		} else if cookie, err := r.Cookie(handlers.SessionCookieName); err == nil && cookie.Value != "" {
			tokenStr = cookie.Value
			fromCookie = true
		} else {
			handlers.JSONError(w, http.StatusUnauthorized, "Missing Authorization header")
			return
		}

		// Cookies are sent automatically, so a cookie-authenticated request that
		// changes something must also carry the client header, which other
		// sites can't add (cross-site request forgery protection).
		if fromCookie && !isSafeMethod(r.Method) && r.Header.Get(handlers.ClientHeader) == "" {
			handlers.JSONError(w, http.StatusForbidden, "Missing "+handlers.ClientHeader+" header")
			return
		}

		claims := &CustomClaims{}

		token, err := jwt.ParseWithClaims(tokenStr, claims, func(t *jwt.Token) (interface{}, error) {
			if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
				return nil, errors.New("unexpected signing method")
			}
			return m.jwtSecret, nil
		})

		if err != nil || !token.Valid {
			if fromCookie {
				handlers.ClearSessionCookie(w, r)
			}
			handlers.JSONError(w, http.StatusUnauthorized, "Invalid or expired token")
			return
		}

		if m.sessions != nil {
			role, err := m.sessions.ValidateSession(r.Context(), claims.UserID, claims.SessionID)
			if err != nil {
				if fromCookie {
					handlers.ClearSessionCookie(w, r)
				}
				handlers.JSONError(w, http.StatusUnauthorized, "Session expired or revoked. Please sign in again.")
				return
			}
			// Trust the stored role, not the one baked into the token.
			claims.Role = role
		}

		ctx := context.WithValue(r.Context(), UserClaimsKey, claims)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func RequireRole(roles ...db.UserRole) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := r.Context().Value(UserClaimsKey).(*CustomClaims)
			if !ok || claims == nil {
				handlers.JSONError(w, http.StatusUnauthorized, "Unauthorized: authentication required")
				return
			}

			allowed := false
			for _, role := range roles {
				if claims.Role == role {
					allowed = true
					break
				}
			}

			if !allowed {
				handlers.JSONError(w, http.StatusForbidden, "Forbidden: insufficient permissions")
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

func GetUserClaims(ctx context.Context) (*CustomClaims, error) {
	claims, ok := ctx.Value(UserClaimsKey).(*CustomClaims)
	if !ok || claims == nil {
		return nil, errors.New("no user claims present in context")
	}
	return claims, nil
}

func isSafeMethod(method string) bool {
	return method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions
}
