package services

import (
	"bytes"
	"encoding/base64"
	"errors"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/mail"
	"net/textproto"
	"strings"
)

// buildRichEmailMessage assembles an email with a plain-text and an HTML
// version, and the HTML's inline images:
//
//	multipart/alternative
//	├── text/plain                (msg.Body)
//	└── multipart/related
//	    ├── text/html             (msg.HTML)
//	    └── image/png …           (msg.Inline, referenced as cid:<ContentID>)
//
// Clients that can't show HTML show the text part. The same header rules as
// buildEmailMessage apply.
func buildRichEmailMessage(from *mail.Address, toAddress, replyTo string, msg EmailMessage) (string, error) {
	for _, r := range msg.Subject {
		if r < ' ' || r == 0x7f {
			return "", errors.New("email subject contains invalid characters")
		}
	}
	for _, file := range msg.Inline {
		if strings.ContainsAny(file.ContentID+file.ContentType+file.Filename, "\r\n<>\"") {
			return "", errors.New("inline file has invalid characters in its headers")
		}
	}

	var body bytes.Buffer
	alternative := multipart.NewWriter(&body)

	text, err := alternative.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"text/plain; charset=UTF-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return "", err
	}
	if err := writeQuotedPrintable(text, msg.Body); err != nil {
		return "", err
	}

	var related bytes.Buffer
	relatedWriter := multipart.NewWriter(&related)
	html, err := relatedWriter.CreatePart(textproto.MIMEHeader{
		"Content-Type":              {"text/html; charset=UTF-8"},
		"Content-Transfer-Encoding": {"quoted-printable"},
	})
	if err != nil {
		return "", err
	}
	if err := writeQuotedPrintable(html, msg.HTML); err != nil {
		return "", err
	}
	for _, file := range msg.Inline {
		part, err := relatedWriter.CreatePart(textproto.MIMEHeader{
			"Content-Type":              {file.ContentType + `; name="` + file.Filename + `"`},
			"Content-Transfer-Encoding": {"base64"},
			"Content-ID":                {"<" + file.ContentID + ">"},
			"Content-Disposition":       {`inline; filename="` + file.Filename + `"`},
		})
		if err != nil {
			return "", err
		}
		if _, err := part.Write([]byte(wrapBase64(file.Data))); err != nil {
			return "", err
		}
	}
	if err := relatedWriter.Close(); err != nil {
		return "", err
	}
	relatedPart, err := alternative.CreatePart(textproto.MIMEHeader{
		"Content-Type": {`multipart/related; type="text/html"; boundary="` + relatedWriter.Boundary() + `"`},
	})
	if err != nil {
		return "", err
	}
	if _, err := relatedPart.Write(related.Bytes()); err != nil {
		return "", err
	}
	if err := alternative.Close(); err != nil {
		return "", err
	}

	headers := []string{
		"From: " + from.String(),
		"To: <" + toAddress + ">",
	}
	if replyTo != "" {
		headers = append(headers, "Reply-To: <"+replyTo+">")
	}
	headers = append(headers,
		"Subject: "+mime.QEncoding.Encode("utf-8", msg.Subject),
		"MIME-Version: 1.0",
		`Content-Type: multipart/alternative; boundary="`+alternative.Boundary()+`"`,
		"",
		body.String(),
	)
	return strings.Join(headers, "\r\n"), nil
}

func writeQuotedPrintable(w interface{ Write([]byte) (int, error) }, text string) error {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.ReplaceAll(text, "\n", "\r\n")
	encoder := quotedprintable.NewWriter(w)
	if _, err := encoder.Write([]byte(text)); err != nil {
		return err
	}
	return encoder.Close()
}

// wrapBase64 encodes data in 76-character lines, as RFC 2045 requires.
func wrapBase64(data []byte) string {
	encoded := base64.StdEncoding.EncodeToString(data)
	var b strings.Builder
	for len(encoded) > 76 {
		b.WriteString(encoded[:76])
		b.WriteString("\r\n")
		encoded = encoded[76:]
	}
	b.WriteString(encoded)
	b.WriteString("\r\n")
	return b.String()
}
