package services

import (
	"context"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// SocialIdentity is a verified identity from a sign-in provider. Subject is
// the provider's stable account ID; email can change.
type SocialIdentity struct {
	Subject string
	Email   string
	Name    string
	// InviteCode comes from the sign-up link, not from the provider. It's only
	// read when the sign-in would create a new account while sign-ups are
	// invite-only.
	InviteCode string
}

// GoogleIdentity is a SocialIdentity verified from a Google ID token.
type GoogleIdentity = SocialIdentity

// GoogleCertsURL is where Google publishes the RSA keys that sign ID tokens.
const GoogleCertsURL = "https://www.googleapis.com/oauth2/v3/certs"

var googleIssuers = []string{"accounts.google.com", "https://accounts.google.com"}

// GoogleKeySource resolves a token's "kid" header to Google's signing key.
// Tests replace it with a static key.
var GoogleKeySource interface {
	Key(ctx context.Context, kid string) (*rsa.PublicKey, error)
} = &googleJWKS{url: GoogleCertsURL, client: &http.Client{Timeout: 10 * time.Second}}

type googleClaims struct {
	Email         string `json:"email"`
	EmailVerified any    `json:"email_verified"`
	Name          string `json:"name"`
	jwt.RegisteredClaims
}

// VerifyGoogleIdentity checks a Google Identity Services credential (an ID
// token) for signature, issuer, audience, and expiry, and requires a verified
// email address.
func VerifyGoogleIdentity(ctx context.Context, credential, clientID string) (*GoogleIdentity, error) {
	clientID = strings.TrimSpace(clientID)
	if clientID == "" {
		return nil, errors.New("Google sign-in is not configured")
	}

	claims := &googleClaims{}
	_, err := jwt.ParseWithClaims(
		credential,
		claims,
		func(token *jwt.Token) (any, error) {
			kid, _ := token.Header["kid"].(string)
			if kid == "" {
				return nil, errors.New("missing key id")
			}
			return GoogleKeySource.Key(ctx, kid)
		},
		jwt.WithValidMethods([]string{"RS256"}),
		jwt.WithAudience(clientID),
		jwt.WithExpirationRequired(),
		jwt.WithLeeway(30*time.Second),
	)
	if err != nil {
		return nil, errors.New("invalid Google credential")
	}

	issuerOK := false
	for _, iss := range googleIssuers {
		if claims.Issuer == iss {
			issuerOK = true
			break
		}
	}
	if !issuerOK || claims.Subject == "" {
		return nil, errors.New("invalid Google credential")
	}

	// Google sends email_verified as a boolean, but older tokens used a string.
	verified := claims.EmailVerified == true || claims.EmailVerified == "true"
	email := strings.ToLower(strings.TrimSpace(claims.Email))
	if email == "" || !verified {
		return nil, errors.New("your Google account email is not verified")
	}

	return &GoogleIdentity{Subject: claims.Subject, Email: email, Name: strings.TrimSpace(claims.Name)}, nil
}

// googleJWKS caches Google's signing keys for as long as Google's
// Cache-Control header allows, refetching when an unknown key ID appears.
type googleJWKS struct {
	url    string
	client *http.Client

	mu        sync.Mutex
	keys      map[string]*rsa.PublicKey
	expiresAt time.Time
}

func (j *googleJWKS) Key(ctx context.Context, kid string) (*rsa.PublicKey, error) {
	j.mu.Lock()
	defer j.mu.Unlock()

	if key, ok := j.keys[kid]; ok && time.Now().Before(j.expiresAt) {
		return key, nil
	}
	if err := j.refreshLocked(ctx); err != nil {
		return nil, err
	}
	if key, ok := j.keys[kid]; ok {
		return key, nil
	}
	return nil, fmt.Errorf("unknown Google signing key %q", kid)
}

func (j *googleJWKS) refreshLocked(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, j.url, nil)
	if err != nil {
		return err
	}
	res, err := j.client.Do(req)
	if err != nil {
		return fmt.Errorf("fetch Google signing keys: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("fetch Google signing keys: status %d", res.StatusCode)
	}

	var doc struct {
		Keys []struct {
			Kid string `json:"kid"`
			Kty string `json:"kty"`
			N   string `json:"n"`
			E   string `json:"e"`
		} `json:"keys"`
	}
	if err := json.NewDecoder(res.Body).Decode(&doc); err != nil {
		return fmt.Errorf("decode Google signing keys: %w", err)
	}

	keys := make(map[string]*rsa.PublicKey, len(doc.Keys))
	for _, k := range doc.Keys {
		if k.Kty != "RSA" {
			continue
		}
		n, errN := base64.RawURLEncoding.DecodeString(k.N)
		e, errE := base64.RawURLEncoding.DecodeString(k.E)
		if errN != nil || errE != nil {
			continue
		}
		keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
	}
	if len(keys) == 0 {
		return errors.New("Google returned no usable signing keys")
	}

	j.keys = keys
	j.expiresAt = time.Now().Add(cacheMaxAge(res.Header.Get("Cache-Control")))
	return nil
}

func cacheMaxAge(header string) time.Duration {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if v, ok := strings.CutPrefix(part, "max-age="); ok {
			var secs int
			if _, err := fmt.Sscanf(v, "%d", &secs); err == nil && secs > 0 {
				return time.Duration(secs) * time.Second
			}
		}
	}
	return time.Hour
}
