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
	// Tags come back in Resend's webhook, so a bounce or complaint can be
	// matched to the email that caused it.
	Tags []resendTag `json:"tags,omitempty"`
}

type resendTag struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// resendTagValue keeps the characters Resend allows in a tag (ASCII letters,
// digits, underscores and dashes).
func resendTagValue(v string) string {
	var b strings.Builder
	for _, r := range v {
		if r == '_' || r == '-' || (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	if b.Len() > 256 {
		return b.String()[:256]
	}
	return b.String()
}

func resendTags(msg EmailMessage) []resendTag {
	var tags []resendTag
	if v := resendTagValue(string(msg.Category)); v != "" {
		tags = append(tags, resendTag{Name: "category", Value: v})
	}
	if v := resendTagValue(msg.Template); v != "" {
		tags = append(tags, resendTag{Name: "template", Value: v})
	}
	return tags
}

// resendAttachment is a file sent with the email. Resend embeds one that has
// a content_id (an inline image the HTML shows with src="cid:<content_id>");
// one without is a normal attachment.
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
		Tags:    resendTags(msg),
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
	// Files to download: no content_id, so Resend attaches them normally.
	for _, file := range msg.Attachments {
		request.Attachments = append(request.Attachments, resendAttachment{
			Filename:    file.Filename,
			Content:     base64.StdEncoding.EncodeToString(file.Data),
			ContentType: file.ContentType,
		})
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
