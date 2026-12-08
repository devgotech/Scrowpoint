package handlers

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// AdminQueueStateHandler answers GET /api/admin/queue-state: for each staff
// queue, how many items it holds and a stamp that changes whenever the queue
// does. The admin dashboard checks it every few seconds and reloads a queue
// only when its stamp moves, so an open dashboard costs the server very
// little. A check that sends the last version in If-None-Match gets an empty
// 304 when nothing changed.
type AdminQueueStateHandler struct {
	disputes *services.DisputeService
	kyc      *services.KYCService
	support  *services.SupportService
	payments *services.PaymentService
	auth     *services.AuthService
}

func NewAdminQueueStateHandler(disputes *services.DisputeService, kyc *services.KYCService, support *services.SupportService, payments *services.PaymentService, auth *services.AuthService) *AdminQueueStateHandler {
	return &AdminQueueStateHandler{disputes: disputes, kyc: kyc, support: support, payments: payments, auth: auth}
}

// QueueState is one queue's size and change stamp.
type QueueState struct {
	Count int    `json:"count"`
	Stamp string `json:"stamp"`
}

// AdminQueueStateData is the whole answer. Version changes when any queue does.
type AdminQueueStateData struct {
	Version string                `json:"version"`
	Queues  map[string]QueueState `json:"queues"`
}

// queueStateDisputeLimit is how many of the newest cases the dispute stamp
// covers: far more than the dashboard shows.
const queueStateDisputeLimit = 100

// Get handles GET /api/admin/queue-state. Mediators get only the disputes
// they may handle; admins also get the review queues.
func (h *AdminQueueStateHandler) Get(w http.ResponseWriter, r *http.Request, actorID uuid.UUID, role db.UserRole, isAdmin bool) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	data := h.state(r, actorID, role, isAdmin)

	etag := `"` + data.Version + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "private, no-cache")
	if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	JSONSuccess(w, http.StatusOK, data)
}

func (h *AdminQueueStateHandler) state(r *http.Request, actorID uuid.UUID, role db.UserRole, isAdmin bool) AdminQueueStateData {
	ctx := r.Context()
	queues := map[string]QueueState{}

	if h.disputes != nil {
		items, total, err := h.disputes.ListDisputesForStaff(ctx, actorID, role, "", 1, queueStateDisputeLimit)
		if err == nil {
			state := stampOf(items)
			state.Count = total
			queues["disputes"] = state
		}
	}
	if isAdmin {
		if h.kyc != nil {
			queues["kyc"] = stampOf(h.kyc.ListPendingReviews(ctx))
		}
		if h.support != nil {
			// Only what the inbox shows changes the stamp; the waiting time
			// ticks every second and must not.
			type ticketKey struct {
				Number    string
				Status    string
				UpdatedAt time.Time
				Messages  int
			}
			tickets := h.support.ListTickets(ctx, services.SupportStatusOpen)
			keys := make([]ticketKey, 0, len(tickets))
			for _, t := range tickets {
				keys = append(keys, ticketKey{t.TicketNumber, t.Status, t.UpdatedAt, t.MessageCount})
			}
			queues["support"] = stampOf(keys)
		}
		if h.payments != nil {
			// Payouts and refunds: the stamp follows every one not yet
			// completed; the count is those needing attention.
			open, attention := h.payments.OpenMoneyItems()
			money := stampOf(open)
			money.Count = attention
			queues["money"] = money
			queues["payoutAccounts"] = stampOf(h.payments.ListPayoutAccountsForReview(ctx))
			queues["businesses"] = stampOf(h.payments.ListBusinessesForReview(ctx))
		}
		if h.auth != nil {
			queues["recoveries"] = stampOf(h.auth.ListAccountRecoveries())
		}
	}

	names := make([]string, 0, len(queues))
	for name := range queues {
		names = append(names, name)
	}
	sort.Strings(names)
	sum := sha256.New()
	for _, name := range names {
		sum.Write([]byte(name + "=" + queues[name].Stamp + ";"))
	}
	return AdminQueueStateData{Version: hex.EncodeToString(sum.Sum(nil))[:16], Queues: queues}
}

// stampOf fingerprints a list regardless of its order: any item added,
// removed or changed gives a new stamp.
func stampOf[T any](items []T) QueueState {
	lines := make([]string, 0, len(items))
	for _, item := range items {
		raw, err := json.Marshal(item)
		if err != nil {
			continue
		}
		lines = append(lines, string(raw))
	}
	sort.Strings(lines)
	sum := sha256.New()
	for _, line := range lines {
		sum.Write([]byte(line))
		sum.Write([]byte{'\n'})
	}
	return QueueState{Count: len(items), Stamp: hex.EncodeToString(sum.Sum(nil))[:16]}
}
