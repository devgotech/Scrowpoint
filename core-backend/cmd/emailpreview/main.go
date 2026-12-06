// Command emailpreview writes every email template, filled with sample data,
// to a folder you can open in a browser:
//
//	go run ./cmd/emailpreview -out ../email-previews
//
// It writes <template>.html (with the illustration inlined so it shows without
// a mail client), <template>.txt (the plain-text version) and index.html,
// which shows them all. Nothing is sent.
package main

import (
	"encoding/base64"
	"flag"
	"fmt"
	"html"
	"log"
	"os"
	"path/filepath"
	"strings"

	"core-backend/internal/emails"
)

func main() {
	out := flag.String("out", "email-previews", "folder to write the previews to")
	base := flag.String("base", "https://www.scrowpoint.com", "website base URL for links")
	flag.Parse()

	renderer, err := emails.New(*base)
	if err != nil {
		log.Fatal(err)
	}
	if err := os.MkdirAll(*out, 0o755); err != nil {
		log.Fatal(err)
	}
	var index strings.Builder
	index.WriteString(`<!doctype html><meta charset="utf-8"><title>Scrowpoint email previews</title>
<style>body{margin:0;background:#F8F7F4;font:14px/1.5 system-ui,sans-serif;color:#111113}header{padding:24px 32px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:24px;padding:0 32px 32px}
figure{margin:0}figcaption{padding:6px 2px;color:#4D4D52}figcaption b{color:#111113}
iframe{width:100%;height:900px;border:1px solid #E8E6DF;border-radius:12px;background:#F8F7F4}</style>
<header><h1>Scrowpoint emails</h1><p>Every template with sample data. Open one on its own to see it full size.</p></header><main>`)
	seen := map[string]int{}
	for _, email := range emails.Samples() {
		msg, err := renderer.Message("ada@example.com", email)
		if err != nil {
			log.Fatal(err)
		}
		name := msg.Template
		if seen[name]++; seen[name] > 1 {
			name = fmt.Sprintf("%s-%d", name, seen[name])
		}
		page := msg.HTML
		for _, file := range msg.Inline {
			page = strings.ReplaceAll(page, "cid:"+file.ContentID, "data:"+file.ContentType+";base64,"+base64.StdEncoding.EncodeToString(file.Data))
		}
		if err := os.WriteFile(filepath.Join(*out, name+".html"), []byte(page), 0o644); err != nil {
			log.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(*out, name+".txt"), []byte("Subject: "+msg.Subject+"\n\n"+msg.Body), 0o644); err != nil {
			log.Fatal(err)
		}
		fmt.Fprintf(&index, `<figure><figcaption><b>%s</b> · %s · <a href="%s.html">open</a> · <a href="%s.txt">text</a><br>%s</figcaption><iframe loading="lazy" src="%s.html"></iframe></figure>`,
			html.EscapeString(name), html.EscapeString(string(msg.Category)), name, name, html.EscapeString(msg.Subject), name)
	}
	index.WriteString("</main>")
	if err := os.WriteFile(filepath.Join(*out, "index.html"), []byte(index.String()), 0o644); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("wrote %d emails to %s\n", len(emails.Samples()), *out)
}
