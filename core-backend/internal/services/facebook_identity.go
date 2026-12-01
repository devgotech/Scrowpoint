package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// FacebookGraphVersion is the Graph API version used by the backend and, via
// the config endpoint, by the frontend SDK. v26.0 was released July 2026.
const FacebookGraphVersion = "v26.0"

// FacebookGraphBaseURL is overridable so tests can point at a fake Graph API.
var FacebookGraphBaseURL = "https://graph.facebook.com"

var facebookHTTPClient = &http.Client{Timeout: 10 * time.Second}

// VerifyFacebookIdentity checks a Facebook Login user access token with the
// Graph API: it must be valid and issued to this app. It then reads the
// user's ID, name, and email (Facebook only returns confirmed emails).
func VerifyFacebookIdentity(ctx context.Context, accessToken, appID, appSecret string) (*SocialIdentity, error) {
	appID, appSecret = strings.TrimSpace(appID), strings.TrimSpace(appSecret)
	if appID == "" || appSecret == "" {
		return nil, errors.New("Facebook sign-in is not configured")
	}
	accessToken = strings.TrimSpace(accessToken)
	if accessToken == "" {
		return nil, errors.New("invalid Facebook credential")
	}

	var debug struct {
		Data struct {
			AppID   string `json:"app_id"`
			IsValid bool   `json:"is_valid"`
			UserID  string `json:"user_id"`
		} `json:"data"`
	}
	if err := facebookGraphGet(ctx, "/debug_token", url.Values{
		"input_token":  {accessToken},
		"access_token": {appID + "|" + appSecret},
	}, &debug); err != nil {
		return nil, err
	}
	if !debug.Data.IsValid || debug.Data.AppID != appID || debug.Data.UserID == "" {
		return nil, errors.New("invalid Facebook credential")
	}

	mac := hmac.New(sha256.New, []byte(appSecret))
	mac.Write([]byte(accessToken))
	var me struct {
		ID    string `json:"id"`
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if err := facebookGraphGet(ctx, "/me", url.Values{
		"fields":          {"id,name,email"},
		"access_token":    {accessToken},
		"appsecret_proof": {hex.EncodeToString(mac.Sum(nil))},
	}, &me); err != nil {
		return nil, err
	}
	if me.ID != debug.Data.UserID {
		return nil, errors.New("invalid Facebook credential")
	}
	email := strings.ToLower(strings.TrimSpace(me.Email))
	if email == "" {
		return nil, errors.New("Facebook did not share an email address. Allow email access, or sign up with email instead")
	}
	return &SocialIdentity{Subject: me.ID, Email: email, Name: strings.TrimSpace(me.Name)}, nil
}

func facebookGraphGet(ctx context.Context, path string, query url.Values, out any) error {
	endpoint := strings.TrimRight(FacebookGraphBaseURL, "/") + "/" + FacebookGraphVersion + path + "?" + query.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	res, err := facebookHTTPClient.Do(req)
	if err != nil {
		return errors.New("could not reach Facebook to verify sign-in")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		// Graph API errors here mean a bad/expired token or a misconfigured app.
		return fmt.Errorf("invalid Facebook credential (Graph API status %d)", res.StatusCode)
	}
	if err := json.NewDecoder(res.Body).Decode(out); err != nil {
		return errors.New("unexpected response from Facebook")
	}
	return nil
}
