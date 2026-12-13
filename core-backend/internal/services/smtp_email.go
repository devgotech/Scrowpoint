package services

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"strconv"
	"strings"
	"time"
)

// EmailSender sends the app's emails. The message's category picks its From
// address and Reply-To (see email_categories.go).
type EmailSender interface {
	Configured() bool
	SendMessage(context.Context, EmailMessage) error
}

type SMTPEmailSender struct {
	host       string
	port       string
	username   string
	password   string
	from       string
	identities map[EmailCategory]emailIdentity
}

func NewSMTPEmailSenderFromEnv() *SMTPEmailSender {
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	if port == "" {
		port = "587"
	}
	from := strings.TrimSpace(os.Getenv("SMTP_FROM_EMAIL"))
	return &SMTPEmailSender{
		host:       strings.TrimSpace(os.Getenv("SMTP_HOST")),
		port:       port,
		username:   strings.TrimSpace(os.Getenv("SMTP_USER")),
		password:   os.Getenv("SMTP_PASSWORD"),
		from:       from,
		identities: loadEmailIdentities(from),
	}
}

// identityFor returns the From and Reply-To for a category, falling back to
// SMTP_FROM_EMAIL with no Reply-To.
func (s *SMTPEmailSender) identityFor(category EmailCategory) emailIdentity {
	if identity, ok := s.identities[category]; ok && identity.from != "" {
		return identity
	}
	return emailIdentity{from: s.from}
}

// MissingSettings names the SMTP_* settings that are empty, so startup can say
// why email is off. Empty means email delivery is configured.
func (s *SMTPEmailSender) MissingSettings() []string {
	var missing []string
	for _, setting := range []struct{ name, value string }{
		{"SMTP_HOST", s.host}, {"SMTP_PORT", s.port}, {"SMTP_USER", s.username},
		{"SMTP_PASSWORD", s.password}, {"SMTP_FROM_EMAIL", s.from},
	} {
		if setting.value == "" {
			missing = append(missing, setting.name)
		}
	}
	return missing
}

func (s *SMTPEmailSender) Configured() bool {
	return s.host != "" && s.port != "" && s.username != "" && s.password != "" && s.from != ""
}

func (s *SMTPEmailSender) SendMessage(ctx context.Context, msg EmailMessage) error {
	if !s.Configured() {
		return errors.New("SMTP email delivery is not configured")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	identity := s.identityFor(msg.Category)
	from, err := mail.ParseAddress(identity.from)
	if err != nil {
		return fmt.Errorf("invalid From address for %s emails: %w", msg.Category, err)
	}
	replyTo := ""
	if identity.replyTo != "" {
		if replyTo, err = cleanRecipient(identity.replyTo); err != nil {
			return fmt.Errorf("invalid Reply-To for %s emails (use a bare address): %w", msg.Category, err)
		}
	}
	toAddress, err := cleanRecipient(msg.To)
	if err != nil {
		return err
	}
	var message string
	if msg.HTML != "" || len(msg.Attachments) > 0 {
		message, err = buildRichEmailMessage(from, toAddress, replyTo, msg)
	} else {
		message, err = buildEmailMessage(from, toAddress, replyTo, msg.Subject, msg.Body)
	}
	if err != nil {
		return err
	}
	if s.usesResendAPI() {
		return sendViaResendAPI(ctx, s.password, from, toAddress, replyTo, msg)
	}
	port, err := strconv.Atoi(s.port)
	if err != nil || port < 1 || port > 65535 {
		return errors.New("SMTP_PORT must be a valid TCP port")
	}
	address := net.JoinHostPort(s.host, s.port)
	auth := smtp.PlainAuth("", s.username, s.password, s.host)
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	var conn net.Conn
	if port == 465 {
		tlsDialer := &tls.Dialer{NetDialer: dialer, Config: &tls.Config{
			ServerName: s.host,
			MinVersion: tls.VersionTLS12,
		}}
		conn, err = tlsDialer.DialContext(ctx, "tcp", address)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", address)
	}
	if err != nil {
		return fmt.Errorf("connect to SMTP server: %w", err)
	}
	defer conn.Close()
	if deadline, ok := ctx.Deadline(); ok {
		if err := conn.SetDeadline(deadline); err != nil {
			return fmt.Errorf("set SMTP deadline: %w", err)
		}
	}

	client, err := smtp.NewClient(conn, s.host)
	if err != nil {
		return fmt.Errorf("create SMTP client: %w", err)
	}
	defer client.Close()
	if port != 465 {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return errors.New("SMTP server does not offer STARTTLS")
		}
		if err := client.StartTLS(&tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12}); err != nil {
			return fmt.Errorf("start TLS for SMTP connection: %w", err)
		}
	}
	if err := client.Auth(auth); err != nil {
		return fmt.Errorf("authenticate with SMTP server: %w", err)
	}
	if err := client.Mail(from.Address); err != nil {
		return fmt.Errorf("set SMTP sender: %w", err)
	}
	if err := client.Rcpt(toAddress); err != nil {
		return fmt.Errorf("set SMTP recipient: %w", err)
	}
	writer, err := client.Data()
	if err != nil {
		return fmt.Errorf("start SMTP message: %w", err)
	}
	if _, err := writer.Write([]byte(message)); err != nil {
		_ = writer.Close()
		return fmt.Errorf("write SMTP message: %w", err)
	}
	if err := writer.Close(); err != nil {
		return fmt.Errorf("finish SMTP message: %w", err)
	}
	if err := client.Quit(); err != nil {
		return fmt.Errorf("close SMTP session: %w", err)
	}
	return nil
}

// cleanRecipient accepts only a bare email address ("name@example.com"): no
// display name, angle brackets, whitespace or control characters. Recipients
// come from user input (sign-up, password reset, email change), so this is
// what keeps them from adding headers or text to the message.
func cleanRecipient(recipient string) (string, error) {
	invalid := errors.New("invalid email recipient")
	if recipient == "" || len(recipient) > 254 {
		return "", invalid
	}
	for _, r := range recipient {
		if r <= ' ' || r == 0x7f || r == '<' || r == '>' || r == '"' || r == ',' || r == ';' {
			return "", invalid
		}
	}
	parsed, err := mail.ParseAddress(recipient)
	if err != nil || parsed.Name != "" || parsed.Address != recipient {
		return "", invalid
	}
	return parsed.Address, nil
}

// buildEmailMessage assembles a plain-text message. The recipient and the
// optional Reply-To must already be bare addresses from cleanRecipient; the
// subject may not contain control characters, and the body's line endings are
// normalised to CRLF.
func buildEmailMessage(from *mail.Address, toAddress, replyTo, subject, body string) (string, error) {
	for _, r := range subject {
		if r < ' ' || r == 0x7f {
			return "", errors.New("email subject contains invalid characters")
		}
	}
	body = strings.ReplaceAll(body, "\r\n", "\n")
	body = strings.ReplaceAll(body, "\r", "\n")
	body = strings.ReplaceAll(body, "\n", "\r\n")
	headers := []string{
		"From: " + from.String(),
		"To: <" + toAddress + ">",
	}
	if replyTo != "" {
		headers = append(headers, "Reply-To: <"+replyTo+">")
	}
	headers = append(headers,
		"Subject: "+mime.QEncoding.Encode("utf-8", subject),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
		"",
		body,
	)
	return strings.Join(headers, "\r\n"), nil
}
