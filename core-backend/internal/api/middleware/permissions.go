package middleware

import (
	"net/http"

	"core-backend/internal/api/handlers"
	"core-backend/internal/db"
)

// Permission is one area of staff work. Routes ask for a permission, never for
// a role, so a new staff role (or a role taking on more work) is a change to
// rolePermissions below rather than to every route.
type Permission string

const (
	// PermAdmin covers platform administration: users, identity checks,
	// staff, reports, payouts and anything not listed under a narrower
	// permission.
	PermAdmin Permission = "admin"
	// PermDisputes is working dispute cases (each handler still limits a
	// mediator to the cases assigned to them).
	PermDisputes Permission = "disputes"
	// PermSupport is reading and answering customer support tickets.
	PermSupport Permission = "support"
	// PermCaseRouting is assigning dispute cases to mediators.
	PermCaseRouting Permission = "case_routing"
	// PermCouriers is the courier problems queue: reading it and marking a
	// problem dealt with (not whole orders, which stay with admins).
	PermCouriers Permission = "couriers"
)

var rolePermissions = map[db.UserRole][]Permission{
	db.RoleAdmin:          {PermAdmin, PermDisputes, PermSupport, PermCaseRouting, PermCouriers},
	db.RoleMediator:       {PermDisputes},
	db.RoleSeniorMediator: {PermDisputes, PermCaseRouting},
	db.RoleSupport:        {PermSupport, PermCouriers},
}

// HasPermission reports whether a role grants a permission.
func HasPermission(role db.UserRole, permission Permission) bool {
	for _, granted := range rolePermissions[role] {
		if granted == permission {
			return true
		}
	}
	return false
}

// RequirePermission lets the request through only when the authenticated
// user's current role grants the permission. It must run after Authenticate.
func RequirePermission(permission Permission) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			claims, ok := r.Context().Value(UserClaimsKey).(*CustomClaims)
			if !ok || claims == nil {
				handlers.JSONError(w, http.StatusUnauthorized, "Unauthorized: authentication required")
				return
			}
			if !HasPermission(claims.Role, permission) {
				handlers.JSONError(w, http.StatusForbidden, "Forbidden: insufficient permissions")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
