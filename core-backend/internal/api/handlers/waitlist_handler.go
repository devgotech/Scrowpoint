package handlers

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// Limits for the public sign-up form.
const (
	waitlistJoinsPerIPPerHour = 20
	// A repeat sign-up re-sends the confirmation email (with the invite
	// link) at most this often, so the form can't be used to flood an inbox.
	waitlistResendEvery  = 24 * time.Hour
	waitlistEmailTimeout = 30 * time.Second
	waitlistMaxBodyBytes = 16 << 10
)

type WaitlistHandler struct {
	waitlistService *services.WaitlistService
	founding        *services.FoundingService
	mailer          EmailDeliverer
	frontendURL     string
	limits          *supportLimiter
	// dispatch runs email sends in the background; tests run them inline.
	dispatch func(func())
	// inviteGap spaces out founding invite emails so a batch stays under the
	// email provider's rate limit.
	inviteGap time.Duration
}

func NewWaitlistHandler(waitlistService *services.WaitlistService) *WaitlistHandler {
	return &WaitlistHandler{
		waitlistService: waitlistService,
		frontendURL:     strings.TrimRight(strings.TrimSpace(os.Getenv("FRONTEND_BASE_URL")), "/"),
		limits:          newSupportLimiter(),
		dispatch:        func(send func()) { go send() },
		inviteGap:       600 * time.Millisecond,
	}
}

// WithAccounts turns on founding invites and the account referral endpoints.
func (h *WaitlistHandler) WithAccounts(founding *services.FoundingService) *WaitlistHandler {
	h.founding = founding
	return h
}

// WithMailer turns on the "You're on the waitlist" email.
func (h *WaitlistHandler) WithMailer(mailer EmailDeliverer) *WaitlistHandler {
	h.mailer = mailer
	return h
}

// HandleWaitlist handles GET (public counts) and POST (join) on /api/waitlist.
func (h *WaitlistHandler) HandleWaitlist(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		h.GetWaitlistStatus(w, r)
		return
	}

	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	if ok, _ := h.limits.take(addressRules("waitlist", r, waitlistJoinsPerIPPerHour, time.Hour)...); !ok {
		JSONError(w, http.StatusTooManyRequests, "Too many sign-ups from this connection. Please try again later.")
		return
	}

	var req services.WaitlistSignupInput
	if err := json.NewDecoder(io.LimitReader(r.Body, waitlistMaxBodyBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	result, err := h.waitlistService.JoinWaitlist(r.Context(), req)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	response := map[string]interface{}{
		"claimedSlots": result.ClaimedSlots,
		"totalSlots":   result.TotalSlots,
	}
	if result.Created {
		public := services.PublicWaitlistEntry(result.Entry)
		response["entry"] = public
		h.sendConfirmation(r, result.Entry)
		JSONSuccess(w, http.StatusCreated, response)
		return
	}

	// Already on the list. The details are only sent to the inbox that owns
	// the address, so this response can't be used to look someone up.
	response["alreadyJoined"] = true
	if h.limits.allow("waitlist-resend:"+result.Entry.Email, 1, waitlistResendEvery) {
		h.sendConfirmation(r, result.Entry)
	}
	JSONSuccess(w, http.StatusOK, response)
}

func (h *WaitlistHandler) sendConfirmation(r *http.Request, entry db.WaitlistEntry) {
	if h.mailer == nil {
		return
	}
	msg, err := renderEmail(h.frontendURL, entry.Email, emails.WaitlistConfirmed{
		UserName:     entry.FullName,
		ReferralCode: entry.ReferralCode,
	})
	if err != nil {
		log.Printf("[WAITLIST] render confirmation: %s", logLine(err.Error()))
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), waitlistEmailTimeout)
	detached := r.WithContext(ctx)
	h.dispatch(func() {
		defer cancel()
		if _, err := h.mailer.DeliverEmail(detached, msg); err != nil {
			log.Printf("[WAITLIST] confirmation for %s failed: %s", logLine(services.MaskEmail(entry.Email)), logLine(err.Error()))
		}
	})
}

// GetWaitlistStatus handles GET /api/waitlist/status[?code=REFERRAL_CODE].
// Without a code it returns only the public counts.
func (h *WaitlistHandler) GetWaitlistStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	status, err := h.waitlistService.GetStatus(r.Context(), r.URL.Query().Get("code"))
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, status)
}

// AdminList handles GET /api/admin/waitlist: every sign-up, oldest first.
func (h *WaitlistHandler) AdminList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	entries := h.waitlistService.ListEntries(r.Context())
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"entries": entries,
		"total":   len(entries),
	})
}

// AdminExportCSV handles GET /api/admin/waitlist/export: the same list as a
// spreadsheet file.
func (h *WaitlistHandler) AdminExportCSV(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	entries := h.waitlistService.ListEntries(r.Context())

	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="scrowpoint-waitlist-`+time.Now().UTC().Format("2006-01-02")+`.csv"`)
	w.Header().Set("Cache-Control", "no-store")
	// Byte-order mark so Excel reads ₦ and accented names correctly.
	_, _ = w.Write([]byte{0xEF, 0xBB, 0xBF})

	out := csv.NewWriter(w)
	_ = out.Write([]string{"Joined (UTC)", "Name", "Email", "Phone", "Role", "City", "Gadgets", "Monthly volume", "Referral code", "Referred by", "Referrals", "Queue position", "Invited (UTC)", "Account created (UTC)"})
	for _, e := range entries {
		_ = out.Write([]string{
			e.CreatedAt.UTC().Format("2006-01-02 15:04"),
			csvCell(e.FullName),
			csvCell(e.Email),
			csvCell(e.Phone),
			csvCell(e.Role),
			csvCell(e.City),
			csvCell(strings.Join(e.FavoriteGadgets, "; ")),
			csvCell(e.MonthlyVolume),
			csvCell(e.ReferralCode),
			csvCell(e.ReferredBy),
			strconv.Itoa(e.ReferralCount),
			strconv.Itoa(e.QueuePosition),
			csvTime(e.InvitedAt),
			csvTime(e.ClaimedAt),
		})
	}
	out.Flush()
}

// csvCell stops a value typed by the public from running as a spreadsheet
// formula when the file is opened (CSV injection).
func csvCell(value string) string {
	if value == "" {
		return value
	}
	switch value[0] {
	case '=', '+', '-', '@', '\t', '\r':
		return "'" + value
	}
	return value
}

func csvTime(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format("2006-01-02 15:04")
}

// waitlistInviteMax caps one invite batch.
const waitlistInviteMax = 200

// AdminInvite handles POST /api/admin/waitlist/invite with either
// {"count": N} (the next N people by queue place) or {"ids": [...]}. It marks
// them invited and emails each one their founding invite. People already
// invited are skipped, so a repeated click sends nothing twice.
func (h *WaitlistHandler) AdminInvite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Count int      `json:"count"`
		IDs   []string `json:"ids"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, waitlistMaxBodyBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	ids := make([]uuid.UUID, 0, len(req.IDs))
	for _, raw := range req.IDs {
		id, err := uuid.Parse(strings.TrimSpace(raw))
		if err != nil {
			JSONError(w, http.StatusBadRequest, "One of the selected people isn't valid. Refresh and try again.")
			return
		}
		ids = append(ids, id)
	}
	if len(ids) == 0 && req.Count <= 0 {
		JSONError(w, http.StatusBadRequest, "Say how many people to invite, or select them.")
		return
	}
	if req.Count > waitlistInviteMax || len(ids) > waitlistInviteMax {
		JSONError(w, http.StatusBadRequest, "Invite at most 200 people at a time.")
		return
	}

	invited := h.waitlistService.InviteEntries(r.Context(), req.Count, ids, time.Now())
	h.sendInvites(r, invited)
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"invited": len(invited),
		"entries": invited,
	})
}

// sendInvites emails the founding invite to each person, one after another.
func (h *WaitlistHandler) sendInvites(r *http.Request, invited []db.WaitlistEntry) {
	if h.mailer == nil || len(invited) == 0 {
		return
	}
	msgs := make([]services.EmailMessage, 0, len(invited))
	for _, e := range invited {
		msg, err := renderEmail(h.frontendURL, e.Email, emails.FoundingCohort{UserName: e.FullName, InviteCode: e.ReferralCode})
		if err != nil {
			log.Printf("[WAITLIST] render founding invite: %s", logLine(err.Error()))
			return
		}
		msgs = append(msgs, msg)
	}
	base := context.WithoutCancel(r.Context())
	h.dispatch(func() {
		for i, msg := range msgs {
			if i > 0 && h.inviteGap > 0 {
				time.Sleep(h.inviteGap)
			}
			ctx, cancel := context.WithTimeout(base, waitlistEmailTimeout)
			if _, err := h.mailer.DeliverEmail(r.WithContext(ctx), msg); err != nil {
				log.Printf("[WAITLIST] founding invite for %s failed: %s", logLine(services.MaskEmail(msg.To)), logLine(err.Error()))
			}
			cancel()
		}
	})
}

// ReferralStatus handles GET /api/referrals/me: the account's founding place
// and its own invite code.
func (h *WaitlistHandler) ReferralStatus(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if h.founding == nil {
		JSONError(w, http.StatusNotFound, "Endpoint not found")
		return
	}
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	status, err := h.founding.Status(r.Context(), userID)
	if services.IsStaffRefusal(err) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, status)
}

// ClaimReferral handles POST /api/referrals/claim {"invite", "ref"}. The
// website calls it after sign-in with the codes from the link the person
// arrived with; with no codes it still links an invited waitlist email.
func (h *WaitlistHandler) ClaimReferral(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if h.founding == nil {
		JSONError(w, http.StatusNotFound, "Endpoint not found")
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var in services.ReferralClaimInput
	if err := json.NewDecoder(io.LimitReader(r.Body, waitlistMaxBodyBytes)).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if len(in.Invite) > 40 || len(in.Ref) > 40 {
		JSONError(w, http.StatusBadRequest, "That invite code isn't valid.")
		return
	}
	status, err := h.founding.Claim(r.Context(), userID, in, time.Now())
	if err != nil {
		code := http.StatusBadRequest
		if errors.Is(err, services.ErrWaitlistInviteUsed) {
			code = http.StatusConflict
		}
		if services.IsStaffRefusal(err) {
			code = http.StatusForbidden
		}
		JSONError(w, code, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, status)
}
