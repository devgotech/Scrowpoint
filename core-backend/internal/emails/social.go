package emails

// Social is one of Scrowpoint's social media profiles. Customer emails link to
// each one in the footer, by name, in the order of socials.
type Social struct {
	Name string // the link text, e.g. "Instagram"
	URL  string // the full profile URL
}

// socials are the profiles the email footer links to. To change a handle, or
// add or remove a network, edit this list: both layouts read it, so nothing
// else needs to change. An empty list hides the "Follow us" line.
//
// The handles are placeholders ("scrowpoint" everywhere) until the real
// profiles are confirmed.
var socials = []Social{
	{Name: "Instagram", URL: "https://www.instagram.com/scrowpoint"},
	{Name: "X", URL: "https://x.com/scrowpoint"},
	{Name: "TikTok", URL: "https://www.tiktok.com/@scrowpoint"},
	{Name: "Facebook", URL: "https://www.facebook.com/scrowpoint"},
	{Name: "LinkedIn", URL: "https://www.linkedin.com/company/scrowpoint"},
}
