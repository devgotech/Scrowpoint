package services

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/mail"
	"strings"
	"time"
)

// Resend's SMTP password is an API key, so when SMTP_HOST is Resend the same
// key sends through its HTTPS API instead. Port 443 is never blocked (Render's
// free plan blocks outgoing SMTP on 25, 465 and 587, where every send waited
// for the 15-second dial timeout and failed), and one HTTPS request is faster
// than an SMTP conversation.
const resendSMTPHost = "smtp.resend.com"

// resendAPIURL is a variable so tests can point it at a local server.
var resendAPIURL = "https://api.resend.com/emails"

var resendHTTPClient = &http.Client{Timeout: 15 * time.Second}

func (s *SMTPEmailSender) usesResendAPI() bool {
	return strings.EqualFold(strings.TrimSpace(s.host), resendSMTPHost)
}

type resendEmailRequest struct {
	From        string             `json:"from"`
	To          []string           `json:"to"`
	Subject     string             `json:"subject"`
	Text        string             `json:"text"`
	HTML        string             `json:"html,omitempty"`
	ReplyTo     string             `json:"reply_to,omitempty"`
	Attachments []resendAttachment `json:"attachments,omitempty"`
}

// resendAttachment is an inline image: Resend embeds an attachment that has a
// content_id, and the HTML shows it with src="cid:<content_id>".
type resendAttachment struct {
	Filename    string `json:"filename"`
	Content     string `json:"content"` // base64
	ContentType string `json:"content_type,omitempty"`
	ContentID   string `json:"content_id,omitempty"`
}

func sendViaResendAPI(ctx context.Context, apiKey string, from *mail.Address, to, replyTo string, msg EmailMessage) error {
	request := resendEmailRequest{
		From:    from.String(),
		To:      []string{to},
		Subject: msg.Subject,
		Text:    strings.ReplaceAll(msg.Body, "\r\n", "\n"),
		ReplyTo: replyTo,
	}
	if msg.HTML != "" {
		request.HTML = msg.HTML
		for _, file := range msg.Inline {
			request.Attachments = append(request.Attachments, resendAttachment{
				Filename:    file.Filename,
				Content:     base64.StdEncoding.EncodeToString(file.Data),
				ContentType: file.ContentType,
				ContentID:   file.ContentID,
			})
		}
	}
	payload, err := json.Marshal(request)
	if err != nil {
		return fmt.Errorf("encode Resend email: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, resendAPIURL, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("build Resend request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := resendHTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("send through Resend API: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil
	}
	// Resend explains rejections (unverified domain, invalid recipient) in a
	// short JSON body; keep a bounded slice of it for the log.
	detail, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	return fmt.Errorf("resend API returned %d: %s", resp.StatusCode, strings.TrimSpace(string(detail)))
}
