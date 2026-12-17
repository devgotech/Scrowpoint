package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"core-backend/internal/api/handlers"
	"core-backend/internal/db"
	"core-backend/internal/services"

	"github.com/google/uuid"
)

// The staff audit log records what staff do with money and access: rulings
// and their approval, appeal decisions, payout and refund retries, credits,
// identity and bank-account reviews, suspensions, seller strikes removed,
// staff changes (including role changes), who holds a dispute case (assigned,
// reassigned or taken) and report outcomes. It also records sellers' own payout
// account changes (added, removed, made the default, confirmed with an
// emailed code), so staff can see them when a seller says their account was
// taken over. Support-chat actions have their own
// ticket history and other dispute case actions (suggestions, escalations)
// their case timeline, so they aren't repeated here.
//
// An entry is written after the action succeeds (a 2xx answer), from the
// request: who, which route, the record in the path, and the fields they sent.

// auditSpec says how one admin route is recorded.
type auditSpec struct {
	action     string
	targetType string
	// targetFromBody names the body field that identifies the target when the
	// path has none (an invitation's email).
	targetFromBody string
	// refine picks a more precise action from what was sent and answered.
	refine func(body, response map[string]interface{}) string
	// extra adds flags from the answer to the entry's details (never request
	// values).
	extra func(response map[string]interface{}) map[string]interface{}
	// targetFromResponse names the answer's data field that identifies the
	// target when the path has none (a new payout account's id).
	targetFromResponse string
	// targetIndex is the path part that identifies the target (default 3).
	targetIndex int
	// noBody leaves every request field out of the entry's details (only
	// extra adds any).
	noBody bool
}

// payoutAccountAuditSpec records a seller's own payout account changes:
// POST /api/users/me/payout-accounts, PUT .../payment-methods/{id}/default,
// DELETE .../payment-methods/{id} and POST .../payment-methods/{id}/confirm.
// The account number in the body is dropped by auditSecretField, and the code
// too.
func payoutAccountAuditSpec(method, path string, parts []string) *auditSpec {
	n := len(parts)
	switch {
	case method == http.MethodPost && path == "/api/users/me/payout-accounts":
		return &auditSpec{action: "payout_account.added", targetType: "payout_account", targetFromResponse: "id"}
	case n < 5 || parts[3] != "payment-methods":
		return nil
	case method == http.MethodDelete && n == 5:
		return &auditSpec{action: "payout_account.removed", targetType: "payout_account", targetIndex: 4,
			extra: func(resp map[string]interface{}) map[string]interface{} {
				// The account that became the default in its place (from the answer).
				if data, ok := resp["data"].(map[string]interface{}); ok {
					if id, ok := data["promotedDefaultId"].(string); ok && id != "" {
						return map[string]interface{}{"promotedDefaultId": id}
					}
				}
				return nil
			}}
	case method == http.MethodPut && n == 6 && parts[5] == "default":
		return &auditSpec{action: "payout_account.made_default", targetType: "payout_account", targetIndex: 4}
	case method == http.MethodPost && n == 6 && parts[5] == "confirm":
		return &auditSpec{action: "payout_account.confirmed_by_code", targetType: "payout_account", targetIndex: 4}
	}
	return nil
}

// auditSpecFor returns how a POST to an admin route is recorded, or nil when
// it isn't.
func auditSpecFor(method, path string, parts []string) *auditSpec {
	if len(parts) >= 4 && parts[1] == "users" && parts[2] == "me" {
		return payoutAccountAuditSpec(method, path, parts)
	}
	if method != http.MethodPost || len(parts) < 3 || parts[1] != "admin" {
		return nil
	}
	n := len(parts)
	last := parts[n-1]
	switch {
	case path == "/api/admin/staff/invitations" || path == "/api/admin/mediators/invitations":
		return &auditSpec{action: "staff.invited", targetType: "staff_invitation", targetFromBody: "email"}
	case path == "/api/admin/staff/invitations/revoke":
		return &auditSpec{action: "staff.invitation_revoked", targetType: "staff_invitation", targetFromBody: "email"}
	case path == "/api/admin/couriers/switch":
		return &auditSpec{action: "courier.turned_off", targetType: "setting", targetIndex: 3, refine: func(body, _ map[string]interface{}) string {
			if on, _ := body["on"].(bool); on {
				return "courier.turned_on"
			}
			return ""
		}}
	case path == "/api/admin/email-suppressions/remove":
		return &auditSpec{action: "email.unblocked", targetType: "email", targetFromBody: "email"}
	}
	if n == 5 {
		switch parts[2] + "/" + last {
		case "staff/deactivate":
			return &auditSpec{action: "staff.deactivated", targetType: "user"}
		case "staff/reactivate":
			return &auditSpec{action: "staff.reactivated", targetType: "user"}
		case "staff/ruling-limit":
			return &auditSpec{action: "staff.ruling_limit_set", targetType: "user"}
		case "staff/role":
			return &auditSpec{action: "staff.role_set", targetType: "user", extra: responseFields("oldRole", "newRole", "casesReturned")}
		case "disputes/assign":
			return &auditSpec{action: "dispute.assigned", targetType: "dispute", refine: func(_, resp map[string]interface{}) string {
				if data, ok := resp["data"].(map[string]interface{}); ok && data["previousAssigneeId"] != nil {
					return "dispute.reassigned"
				}
				return ""
			}, extra: caseHolder}
		case "disputes/claim":
			return &auditSpec{action: "dispute.claimed", targetType: "dispute", extra: caseHolder}
		case "disputes/verdict":
			return &auditSpec{action: "dispute.ruled", targetType: "dispute", refine: func(_, resp map[string]interface{}) string {
				if data, ok := resp["data"].(map[string]interface{}); ok {
					if staff, ok := data["staff"].(map[string]interface{}); ok && staff["proposedRuling"] != nil {
						return "dispute.ruling_proposed"
					}
				}
				return ""
			}}
		case "disputes/review-ruling":
			return &auditSpec{action: "dispute.ruling_sent_back", targetType: "dispute", refine: func(body, _ map[string]interface{}) string {
				if approve, _ := body["approve"].(bool); approve {
					return "dispute.ruling_approved"
				}
				return ""
			}}
		case "appeals/decide":
			return &auditSpec{action: "appeal.overturned", targetType: "appeal", refine: func(body, _ map[string]interface{}) string {
				if uphold, _ := body["uphold"].(bool); uphold {
					return "appeal.upheld"
				}
				return ""
			}, extra: func(resp map[string]interface{}) map[string]interface{} {
				// Decided by the person who ruled, because no one else could.
				if data, ok := resp["data"].(map[string]interface{}); ok {
					if self, _ := data["selfDecided"].(bool); self {
						return map[string]interface{}{"selfDecided": true}
					}
				}
				return nil
			}}
		case "disputes/extend-return-address":
			// The new deadline only: no reason text, no address.
			return &auditSpec{action: "dispute.return_address_extended", targetType: "dispute", noBody: true,
				extra: func(resp map[string]interface{}) map[string]interface{} {
					if data, ok := resp["data"].(map[string]interface{}); ok {
						if due, ok := data["returnAddressDueAt"].(string); ok {
							return map[string]interface{}{"returnAddressDueAt": due}
						}
					}
					return nil
				}}
		case "return-costs/decide":
			return &auditSpec{action: "return_cost.decided", targetType: "return_cost"}
		case "return-costs/waive":
			return &auditSpec{action: "return_cost.waived", targetType: "return_cost"}
		case "couriers/resolve":
			return &auditSpec{action: "courier.problem_resolved", targetType: "order"}
		case "reports/resolve":
			return &auditSpec{action: "report.resolved", targetType: "report"}
		case "reports/dismiss":
			return &auditSpec{action: "report.dismissed", targetType: "report"}
		case "users/suspend":
			return &auditSpec{action: "account.suspended", targetType: "user"}
		case "users/reinstate":
			return &auditSpec{action: "account.reinstated", targetType: "user"}
		case "users/credits":
			return &auditSpec{action: "credit.granted", targetType: "user"}
		case "kyc/review":
			return &auditSpec{action: "identity.reviewed", targetType: "verification"}
		case "payout-accounts/review":
			return &auditSpec{action: "payout_account.reviewed", targetType: "payout_account"}
		case "business-verifications/review":
			return &auditSpec{action: "business.reviewed", targetType: "business_verification"}
		case "recovery-requests/review":
			return &auditSpec{action: "recovery.reviewed", targetType: "recovery_request"}
		case "payouts/retry":
			return &auditSpec{action: "payout.retried", targetType: "payout"}
		case "refunds/retry":
			return &auditSpec{action: "refund.retried", targetType: "refund"}
		}
	}
	if n == 6 && parts[2] == "users" {
		switch parts[4] + "/" + last {
		case "credits/cancel":
			return &auditSpec{action: "credit.cancelled", targetType: "user"}
		case "kyc/reverify":
			return &auditSpec{action: "identity.reverify_requested", targetType: "user"}
		case "strikes/remove":
			return &auditSpec{action: "strike.removed", targetType: "user"}
		}
	}
	return nil
}

// responseFields keeps the named fields of the answer's data.
func responseFields(names ...string) func(map[string]interface{}) map[string]interface{} {
	return func(resp map[string]interface{}) map[string]interface{} {
		data, ok := resp["data"].(map[string]interface{})
		if !ok {
			return nil
		}
		out := map[string]interface{}{}
		for _, name := range names {
			if v, ok := data[name]; ok {
				if kept, ok := auditValue(v); ok {
					out[name] = kept
				}
			}
		}
		return out
	}
}

// caseHolder records who holds a case after it was assigned or taken
// (assigneeId) and who held it before (previousAssigneeId), from the answer.
func caseHolder(resp map[string]interface{}) map[string]interface{} {
	data, ok := resp["data"].(map[string]interface{})
	if !ok {
		return nil
	}
	out := map[string]interface{}{}
	if id, ok := data["assignedAdminId"].(string); ok && id != "" {
		out["assigneeId"] = id
	}
	if id, ok := data["previousAssigneeId"].(string); ok && id != "" {
		out["previousAssigneeId"] = id
	}
	return out
}

// auditSecretField matches body fields never written to the log.
var auditSecretField = regexp.MustCompile(`(?i)(password|token|secret|otp|^(code|pin|bvn|nin)$|(code|pin)$|account_?number|card_?number|cvv)`)

const (
	auditMaxBody   = 64 << 10
	auditMaxString = 1000
)

// auditDetails keeps the plain fields of a request body: text (shortened),
// numbers, true/false and lists of those, minus anything secret.
func auditDetails(body map[string]interface{}) map[string]interface{} {
	out := map[string]interface{}{}
	for k, v := range body {
		if auditSecretField.MatchString(k) {
			continue
		}
		if kept, ok := auditValue(v); ok {
			out[k] = kept
		}
	}
	return out
}

func auditValue(v interface{}) (interface{}, bool) {
	switch t := v.(type) {
	case string:
		if len([]rune(t)) > auditMaxString {
			return string([]rune(t)[:auditMaxString]) + "…", true
		}
		return t, true
	case float64, bool:
		return t, true
	case []interface{}:
		list := make([]interface{}, 0, len(t))
		for _, item := range t {
			if kept, ok := auditValue(item); ok {
				if _, nested := kept.([]interface{}); !nested {
					list = append(list, kept)
				}
			}
		}
		return list, true
	}
	return nil, false
}

// auditWriter passes the answer through and keeps its status and (the start
// of) its body.
type auditWriter struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (w *auditWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *auditWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	if room := auditMaxBody - w.body.Len(); room > 0 {
		if len(b) < room {
			room = len(b)
		}
		w.body.Write(b[:room])
	}
	return w.ResponseWriter.Write(b)
}

// Unwrap lets http.NewResponseController reach the real writer (to flush,
// for example). Only staff admin routes are audited, so the live bell stream
// never passes through here; this keeps any future streamed admin answer
// from being held back.
func (w *auditWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// SetAuditStore turns on the staff audit log.
func (rt *Router) SetAuditStore(store services.AuditStore) {
	rt.audit = store
}

// auditRequest wraps an admin request that is recorded in the audit log. Call
// the returned function after the handler; it writes the entry if the action
// succeeded.
func (rt *Router) auditRequest(w http.ResponseWriter, r *http.Request, parts []string, actorID uuid.UUID, role db.UserRole) (http.ResponseWriter, func()) {
	if rt.audit == nil {
		return w, func() {}
	}
	spec := auditSpecFor(r.Method, r.URL.Path, parts)
	if spec == nil {
		return w, func() {}
	}
	raw, _ := io.ReadAll(io.LimitReader(r.Body, auditMaxBody))
	_ = r.Body.Close()
	r.Body = io.NopCloser(bytes.NewReader(raw))
	recorder := &auditWriter{ResponseWriter: w}

	return recorder, func() {
		if recorder.status < 200 || recorder.status >= 300 {
			return
		}
		body := map[string]interface{}{}
		_ = json.Unmarshal(raw, &body)
		action := spec.action
		response := map[string]interface{}{}
		if spec.refine != nil || spec.extra != nil || spec.targetFromResponse != "" {
			_ = json.Unmarshal(recorder.body.Bytes(), &response)
		}
		details := auditDetails(body)
		if spec.noBody {
			details = map[string]interface{}{}
		}
		if spec.extra != nil {
			for k, v := range spec.extra(response) {
				details[k] = v
			}
		}
		if spec.refine != nil {
			if refined := spec.refine(body, response); refined != "" {
				action = refined
			}
		}
		target := ""
		if spec.targetFromBody != "" {
			target, _ = body[spec.targetFromBody].(string)
			target = strings.ToLower(strings.TrimSpace(target))
		} else if spec.targetFromResponse != "" {
			if data, ok := response["data"].(map[string]interface{}); ok {
				target, _ = data[spec.targetFromResponse].(string)
			}
		} else if spec.targetIndex > 0 && len(parts) > spec.targetIndex {
			target = parts[spec.targetIndex]
		} else if len(parts) > 3 {
			target = parts[3]
		}
		entry := db.AuditEntry{
			ID:         uuid.New(),
			At:         time.Now().UTC(),
			ActorID:    actorID,
			ActorName:  rt.staffName(r, actorID),
			ActorRole:  string(role),
			Action:     action,
			TargetType: spec.targetType,
			TargetID:   target,
			Details:    details,
			IPAddress:  handlers.RequestIP(r),
		}
		// The action already happened; a slow or failed write mustn't undo
		// it, but must be noticed.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
		defer cancel()
		if err := rt.audit.InsertAuditEntry(ctx, entry); err != nil {
			// The target comes from the request: drop line breaks so it can't
			// forge log lines.
			safeTarget := strings.ReplaceAll(strings.ReplaceAll(target, "\n", ""), "\r", "")
			log.Printf("[AUDIT] could not record %s by %s on %s: %v", entry.Action, actorID, safeTarget, err)
		}
	}
}
