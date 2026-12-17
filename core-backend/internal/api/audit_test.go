package api

import (
	"net/http"
	"strings"
	"testing"

	"core-backend/internal/api/middleware"
	"core-backend/internal/db"
)

func TestAuditCoversMoneyAndAccessRoutesOnly(t *testing.T) {
	cases := []struct {
		method, path string
		want         string
	}{
		{http.MethodPost, "/api/admin/disputes/d1/verdict", "dispute.ruled"},
		{http.MethodPost, "/api/admin/appeals/a1/decide", "appeal.overturned"},
		{http.MethodPost, "/api/admin/payouts/p1/retry", "payout.retried"},
		{http.MethodPost, "/api/admin/refunds/r1/retry", "refund.retried"},
		{http.MethodPost, "/api/admin/users/u1/suspend", "account.suspended"},
		{http.MethodPost, "/api/admin/users/u1/credits/cancel", "credit.cancelled"},
		{http.MethodPost, "/api/admin/users/u1/kyc/reverify", "identity.reverify_requested"},
		{http.MethodPost, "/api/admin/users/u1/strikes/remove", "strike.removed"},
		{http.MethodGet, "/api/admin/users/u1/strikes", ""},
		{http.MethodPost, "/api/admin/kyc/v1/review", "identity.reviewed"},
		{http.MethodPost, "/api/admin/reports/x/dismiss", "report.dismissed"},
		{http.MethodPost, "/api/admin/couriers/o1/resolve", "courier.problem_resolved"},
		{http.MethodPost, "/api/admin/staff/invitations", "staff.invited"},
		{http.MethodPost, "/api/admin/staff/u1/role", "staff.role_set"},
		// Who holds a case is recorded.
		{http.MethodPost, "/api/admin/disputes/d1/assign", "dispute.assigned"},
		{http.MethodPost, "/api/admin/disputes/d1/claim", "dispute.claimed"},
		// Reads, support and other case steps aren't recorded.
		{http.MethodGet, "/api/admin/users/u1", ""},
		{http.MethodPost, "/api/admin/support/tickets/SUP-1/reply", ""},
		{http.MethodPost, "/api/admin/disputes/d1/escalate", ""},
	}
	for _, c := range cases {
		spec := auditSpecFor(c.method, c.path, splitPath(c.path))
		got := ""
		if spec != nil {
			got = spec.action
		}
		if got != c.want {
			t.Errorf("%s %s: action %q, want %q", c.method, c.path, got, c.want)
		}
	}
}

func TestAuditDetailsDropSecretsAndShortenText(t *testing.T) {
	long := make([]rune, 1500)
	for i := range long {
		long[i] = 'a'
	}
	got := auditDetails(map[string]interface{}{
		"reason": string(long), "amount": float64(5000), "approve": true,
		"password": "x", "otpCode": "123456", "accountNumber": "0123456789", "pin": "1234",
		"shippingFee": float64(3000), "nested": map[string]interface{}{"a": 1},
		"photoKeys": []interface{}{"k1", "k2"},
	})
	for _, secret := range []string{"password", "otpCode", "accountNumber", "pin", "nested"} {
		if _, ok := got[secret]; ok {
			t.Errorf("%s was kept", secret)
		}
	}
	if got["shippingFee"] != float64(3000) || got["approve"] != true || len(got["photoKeys"].([]interface{})) != 2 {
		t.Errorf("plain fields lost: %v", got)
	}
	if r := []rune(got["reason"].(string)); len(r) != auditMaxString+1 {
		t.Errorf("reason kept %d characters", len(r))
	}
}

// A ruling's "no return needed" and its reason are kept with the ruling.
func TestAuditKeepsTheNoReturnReason(t *testing.T) {
	if spec := auditSpecFor(http.MethodPost, "/api/admin/disputes/d1/verdict", splitPath("/api/admin/disputes/d1/verdict")); spec == nil || spec.action != "dispute.ruled" {
		t.Fatalf("verdict spec = %+v", spec)
	}
	got := auditDetails(map[string]interface{}{
		"outcome": "refund_buyer", "refundFee": true, "noReturn": true, "noReturnReason": "Counterfeit; not to be resold",
	})
	if got["noReturn"] != true || got["noReturnReason"] != "Counterfeit; not to be resold" || got["outcome"] != "refund_buyer" {
		t.Fatalf("audit details = %v", got)
	}
}

func TestAuditRefinesTheAction(t *testing.T) {
	verdict := auditSpecFor(http.MethodPost, "/api/admin/disputes/d1/verdict", splitPath("/api/admin/disputes/d1/verdict"))
	proposed := map[string]interface{}{"data": map[string]interface{}{"staff": map[string]interface{}{"proposedRuling": map[string]interface{}{}}}}
	if got := verdict.refine(nil, proposed); got != "dispute.ruling_proposed" {
		t.Errorf("proposal recorded as %q", got)
	}
	review := auditSpecFor(http.MethodPost, "/api/admin/disputes/d1/review-ruling", splitPath("/api/admin/disputes/d1/review-ruling"))
	if got := review.refine(map[string]interface{}{"approve": true}, nil); got != "dispute.ruling_approved" {
		t.Errorf("approval recorded as %q", got)
	}
	appeal := auditSpecFor(http.MethodPost, "/api/admin/appeals/a1/decide", splitPath("/api/admin/appeals/a1/decide"))
	if got := appeal.refine(map[string]interface{}{"uphold": true}, nil); got != "appeal.upheld" {
		t.Errorf("uphold recorded as %q", got)
	}
}

func TestAuditRecordsAnAppealDecidedByTheRuler(t *testing.T) {
	appeal := auditSpecFor(http.MethodPost, "/api/admin/appeals/a1/decide", splitPath("/api/admin/appeals/a1/decide"))
	same := map[string]interface{}{"data": map[string]interface{}{"selfDecided": true}}
	if got := appeal.extra(same); got["selfDecided"] != true {
		t.Errorf("flag not recorded: %v", got)
	}
	other := map[string]interface{}{"data": map[string]interface{}{"status": "upheld"}}
	if got := appeal.extra(other); len(got) != 0 {
		t.Errorf("flag recorded for another person's decision: %v", got)
	}
}

func splitPath(path string) []string { return strings.Split(strings.Trim(path, "/"), "/") }

func TestSellerStrikeRoutesAreForAdminsAndSeniorMediators(t *testing.T) {
	for _, c := range []struct{ method, path string }{
		{http.MethodGet, "/api/admin/users/u1/strikes"},
		{http.MethodPost, "/api/admin/users/u1/strikes/remove"},
	} {
		perm := adminRoutePermission(c.path, c.method, splitPath(c.path))
		for role, want := range map[db.UserRole]bool{
			db.RoleAdmin: true, db.RoleSeniorMediator: true, db.RoleMediator: false, db.RoleSupport: false, db.RoleBuyer: false,
		} {
			if got := middleware.HasPermission(role, perm); got != want {
				t.Errorf("%s %s as %s: allowed %v, want %v", c.method, c.path, role, got, want)
			}
		}
	}
}

// The courier problems queue is for admins and support agents; whole orders
// and other admin routes stay with admins.
func TestCourierQueueRoutesAreForAdminsAndSupport(t *testing.T) {
	for _, c := range []struct{ method, path string }{
		{http.MethodGet, "/api/admin/couriers"},
		{http.MethodPost, "/api/admin/couriers/o1/resolve"},
	} {
		perm := adminRoutePermission(c.path, c.method, splitPath(c.path))
		for role, want := range map[db.UserRole]bool{
			db.RoleAdmin: true, db.RoleSupport: true, db.RoleSeniorMediator: false, db.RoleMediator: false, db.RoleBuyer: false,
		} {
			if got := middleware.HasPermission(role, perm); got != want {
				t.Errorf("%s %s as %s: allowed %v, want %v", c.method, c.path, role, got, want)
			}
		}
	}
	// A wrong method on the queue, and the rest of the admin area, need admin.
	for _, c := range []struct{ method, path string }{
		{http.MethodPost, "/api/admin/couriers"},
		{http.MethodGet, "/api/admin/users"},
	} {
		if perm := adminRoutePermission(c.path, c.method, splitPath(c.path)); middleware.HasPermission(db.RoleSupport, perm) {
			t.Errorf("%s %s open to support", c.method, c.path)
		}
	}
}

// An extension of the seller's return-address deadline is recorded with the
// new deadline only: no reason text or other request values.
func TestAuditRecordsAReturnAddressExtensionWithoutRequestValues(t *testing.T) {
	path := "/api/admin/disputes/d1/extend-return-address"
	spec := auditSpecFor(http.MethodPost, path, splitPath(path))
	if spec == nil || spec.action != "dispute.return_address_extended" || !spec.noBody {
		t.Fatalf("spec = %+v", spec)
	}
	got := spec.extra(map[string]interface{}{"data": map[string]interface{}{"returnAddressDueAt": "2026-12-16T10:00:00Z", "staff": map[string]interface{}{"returnAddressExtensionReason": "travelling"}}})
	if len(got) != 1 || got["returnAddressDueAt"] != "2026-12-16T10:00:00Z" {
		t.Fatalf("details = %v", got)
	}
}

func TestAuditRecordsWhoHoldsACase(t *testing.T) {
	assign := auditSpecFor(http.MethodPost, "/api/admin/disputes/d1/assign", splitPath("/api/admin/disputes/d1/assign"))
	first := map[string]interface{}{"data": map[string]interface{}{"id": "d1", "assignedAdminId": "u2"}}
	if got := assign.refine(nil, first); got != "" {
		t.Errorf("first assignment refined to %q", got)
	}
	if got := assign.extra(first); got["assigneeId"] != "u2" || got["previousAssigneeId"] != nil {
		t.Errorf("assignment details = %v", got)
	}
	again := map[string]interface{}{"data": map[string]interface{}{"id": "d1", "assignedAdminId": "u3", "previousAssigneeId": "u2"}}
	if got := assign.refine(nil, again); got != "dispute.reassigned" {
		t.Errorf("reassignment recorded as %q", got)
	}
	if got := assign.extra(again); got["assigneeId"] != "u3" || got["previousAssigneeId"] != "u2" {
		t.Errorf("reassignment details = %v", got)
	}
	claim := auditSpecFor(http.MethodPost, "/api/admin/disputes/d1/claim", splitPath("/api/admin/disputes/d1/claim"))
	if got := claim.extra(first); claim.targetType != "dispute" || got["assigneeId"] != "u2" {
		t.Errorf("claim details = %v", got)
	}
	role := auditSpecFor(http.MethodPost, "/api/admin/staff/u1/role", splitPath("/api/admin/staff/u1/role"))
	changed := map[string]interface{}{"data": map[string]interface{}{"oldRole": "senior_mediator", "newRole": "mediator", "casesReturned": float64(2), "staff": map[string]interface{}{}}}
	if got := role.extra(changed); got["oldRole"] != "senior_mediator" || got["newRole"] != "mediator" || got["casesReturned"] != float64(2) || got["staff"] != nil {
		t.Errorf("role change details = %v", got)
	}
}

func TestCaseTakingAndRoleRoutePermissions(t *testing.T) {
	for _, c := range []struct {
		method, path string
		allowed      map[db.UserRole]bool
	}{
		{http.MethodPost, "/api/admin/disputes/d1/claim", map[db.UserRole]bool{db.RoleAdmin: true, db.RoleSeniorMediator: true, db.RoleMediator: true}},
		{http.MethodPost, "/api/admin/disputes/d1/assign", map[db.UserRole]bool{db.RoleAdmin: true, db.RoleSeniorMediator: true}},
		{http.MethodPost, "/api/admin/staff/u1/role", map[db.UserRole]bool{db.RoleAdmin: true}},
	} {
		perm := adminRoutePermission(c.path, c.method, splitPath(c.path))
		for _, role := range []db.UserRole{db.RoleAdmin, db.RoleSeniorMediator, db.RoleMediator, db.RoleSupport, db.RoleBuyer} {
			if got := middleware.HasPermission(role, perm); got != c.allowed[role] {
				t.Errorf("%s %s as %s: allowed %v, want %v", c.method, c.path, role, got, c.allowed[role])
			}
		}
	}
}

// The courier switch is for admins only: support agents see the status on the
// courier page but not the switch.
func TestCourierSwitchIsForAdminsOnly(t *testing.T) {
	const path = "/api/admin/couriers/switch"
	perm := adminRoutePermission(path, http.MethodPost, splitPath(path))
	for role, want := range map[db.UserRole]bool{
		db.RoleAdmin: true, db.RoleSupport: false, db.RoleSeniorMediator: false, db.RoleMediator: false, db.RoleBuyer: false,
	} {
		if got := middleware.HasPermission(role, perm); got != want {
			t.Errorf("POST %s as %s: allowed %v, want %v", path, role, got, want)
		}
	}
}

func TestAuditRecordsTheCourierSwitch(t *testing.T) {
	const path = "/api/admin/couriers/switch"
	spec := auditSpecFor(http.MethodPost, path, splitPath(path))
	if spec == nil || spec.action != "courier.turned_off" || spec.refine == nil {
		t.Fatalf("spec = %+v", spec)
	}
	if got := spec.refine(map[string]interface{}{"on": true}, nil); got != "courier.turned_on" {
		t.Errorf("on recorded as %q", got)
	}
	if got := spec.refine(map[string]interface{}{"on": false}, nil); got != "" {
		t.Errorf("off recorded as %q, want the default", got)
	}
}
