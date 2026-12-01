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

type EmailSender interface {
	Configured() bool
	Send(context.Context, string, string, string) error
}

type SMTPEmailSender struct {
	host     string
	port     string
	username string
	password string
	from     string
}

func NewSMTPEmailSenderFromEnv() *SMTPEmailSender {
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	if port == "" {
		port = "587"
	}
	return &SMTPEmailSender{
		host:     strings.TrimSpace(os.Getenv("SMTP_HOST")),
		port:     port,
		username: strings.TrimSpace(os.Getenv("SMTP_USER")),
		password: os.Getenv("SMTP_PASSWORD"),
		from:     strings.TrimSpace(os.Getenv("SMTP_FROM_EMAIL")),
	}
}

func (s *SMTPEmailSender) Configured() bool {
	return s.host != "" && s.port != "" && s.username != "" && s.password != "" && s.from != ""
}

func (s *SMTPEmailSender) Send(ctx context.Context, recipient, subject, body string) error {
	if !s.Configured() {
		return errors.New("SMTP email delivery is not configured")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	from, err := mail.ParseAddress(s.from)
	if err != nil {
		return fmt.Errorf("invalid SMTP_FROM_EMAIL: %w", err)
	}
	toAddress, err := cleanRecipient(recipient)
	if err != nil {
		return err
	}
	message, err := buildEmailMessage(from, toAddress, subject, body)
	if err != nil {
		return err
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

// buildEmailMessage assembles a plain-text message. The recipient must already
// be a bare address from cleanRecipient; the subject may not contain control
// characters, and the body's line endings are normalised to CRLF.
func buildEmailMessage(from *mail.Address, toAddress, subject, body string) (string, error) {
	for _, r := range subject {
		if r < ' ' || r == 0x7f {
			return "", errors.New("email subject contains invalid characters")
		}
	}
	body = strings.ReplaceAll(body, "\r\n", "\n")
	body = strings.ReplaceAll(body, "\r", "\n")
	body = strings.ReplaceAll(body, "\n", "\r\n")
	return strings.Join([]string{
		"From: " + from.String(),
		"To: <" + toAddress + ">",
		"Subject: " + mime.QEncoding.Encode("utf-8", subject),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
		"",
		body,
	}, "\r\n"), nil
}
