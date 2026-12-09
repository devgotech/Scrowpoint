package emails

// Report emails: the reporter hears their report was reviewed, and a seller
// hears why a listing was taken down. Sent as support email.

// ReportReviewed thanks a reporter. It never says what was done: that's
// between Scrowpoint and the reported person.
type ReportReviewed struct {
	support
	UserName string
}

func (ReportReviewed) Name() string { return "report_reviewed" }

func (e ReportReviewed) Build(Links) (string, Content) {
	return "We've reviewed your report", Content{
		Preheader: "Thanks for telling us.",
		Heading:   "We've reviewed your report",
		Greeting:  greet(e.UserName),
		Paragraphs: []string{
			"Thanks for telling us. Our team has looked at your report and acted where we needed to.",
			"To protect everyone's privacy we don't share what happens to another account or listing.",
		},
		Note: "If you were trading with them and something has gone wrong with an order, open a dispute from your escrow room. Your money stays held until it's settled.",
	}
}

// ListingTakenDown tells a seller one of their listings was removed after a
// report, and why.
type ListingTakenDown struct {
	support
	UserName string
	Item     string
	Reason   string
}

func (ListingTakenDown) Name() string { return "listing_taken_down" }

func (e ListingTakenDown) Build(links Links) (string, Content) {
	item := e.Item
	if item == "" {
		item = "One of your listings"
	}
	return "We took down one of your listings", Content{
		Preheader:  "It's no longer on the marketplace.",
		Heading:    "We took down your listing",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"After a report, our team took this listing off the marketplace. It can't be put back on sale."},
		Details:    []Detail{{Label: "Listing", Value: item}, {Label: "Reason", Value: e.Reason}},
		Action:     &Action{Label: "See my listings", URL: links.URL("/seller/listings")},
		Note:       "If you think this is a mistake, reply to this email and tell us why. A person reads every reply.",
	}
}
