package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
)

// OrgsHandler serves organizations: listing and creating them, their
// members and roles, invitations, reset links and the audit log.
type OrgsHandler struct {
	db    *db.DB
	cfg   AuthConfig
	seats *Licensing
}

func NewOrgsHandler(database *db.DB, cfg AuthConfig) *OrgsHandler {
	return &OrgsHandler{db: database, cfg: cfg, seats: newLicensing(database, cfg.License)}
}

type orgCtxKey struct{}

// OrgFromContext is the organization OrgsHandler.Middleware resolved.
func OrgFromContext(ctx context.Context) (auth.Org, bool) {
	o, ok := ctx.Value(orgCtxKey{}).(auth.Org)
	return o, ok
}

// Middleware resolves {orgId} (id or slug) among the caller's
// organizations, answering 404 for any other, and puts the org and the
// caller's role in it in the request context.
func (h *OrgsHandler) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, _ := identityFrom(r.Context())
		ctx, cancel := timeout(r)
		defer cancel()
		org, err := h.db.GetOrgForUser(ctx, chi.URLParam(r, "orgId"), id.User.ID)
		if err != nil {
			if errors.Is(err, db.ErrNotFound) {
				http.Error(w, "organization not found", http.StatusNotFound)
				return
			}
			writeAuthErr(w, err)
			return
		}
		r = r.WithContext(context.WithValue(r.Context(), orgCtxKey{}, org))
		next.ServeHTTP(w, withRole(r, org.Role))
	})
}

// List handles GET /api/orgs: the caller's organizations and roles.
func (h *OrgsHandler) List(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	orgs, err := h.db.ListUserOrgs(ctx, id.User.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, orgs)
}

// Create handles POST /api/orgs: {"name", "slug"?}. The caller owns it.
func (h *OrgsHandler) Create(w http.ResponseWriter, r *http.Request) {
	id, _ := identityFrom(r.Context())
	if !h.cfg.AllowOrgCreation && !id.User.IsInstanceAdmin {
		http.Error(w, "only an instance admin can create organizations here", http.StatusForbidden)
		return
	}
	var in struct {
		Name string `json:"name"`
		Slug string `json:"slug"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	name, err := cleanName(in.Name)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	slug := in.Slug
	if slug == "" {
		slug = orgSlug(name)
	}
	if err := projects.ValidateSlug(slug); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	// Owning an organization is a paid role.
	if writeSeatErr(w, h.seats.CheckSeat(ctx, id.User.Email)) {
		return
	}
	org, err := h.db.CreateOrg(ctx, id.User.ID, name, slug)
	if err != nil {
		if errors.Is(err, db.ErrConflict) {
			http.Error(w, "an organization with that slug already exists", http.StatusConflict)
			return
		}
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "org.create", slug, nil)
	writeJSON(w, http.StatusCreated, org)
}

// Get handles GET /api/orgs/{orgId}.
func (h *OrgsHandler) Get(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	writeJSON(w, http.StatusOK, org)
}

// ListMembers handles GET /api/orgs/{orgId}/members.
func (h *OrgsHandler) ListMembers(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	list, err := h.db.ListMembers(ctx, org.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// targetRole is the role of the member named by {userId}, 404 if none.
func (h *OrgsHandler) targetRole(ctx context.Context, w http.ResponseWriter, orgID, userID string) (auth.Role, bool) {
	role, err := h.db.OrgRole(ctx, orgID, userID)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			http.Error(w, "member not found", http.StatusNotFound)
		} else {
			writeAuthErr(w, err)
		}
		return "", false
	}
	return role, true
}

// UpdateMember handles PATCH /api/orgs/{orgId}/members/{userId}: {"role"}.
func (h *OrgsHandler) UpdateMember(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	userID := chi.URLParam(r, "userId")
	var in struct {
		Role string `json:"role"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	to, err := auth.ParseRole(in.Role)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	from, ok := h.targetRole(ctx, w, org.ID, userID)
	if !ok {
		return
	}
	if !auth.CanChangeMember(org.Role, from, to) {
		http.Error(w, "your role doesn't allow this change", http.StatusForbidden)
		return
	}
	if !isPaid(from) && isPaid(to) {
		member, err := h.db.GetUser(ctx, userID)
		if err != nil {
			writeAuthErr(w, err)
			return
		}
		if writeSeatErr(w, h.seats.CheckSeat(ctx, member.Email)) {
			return
		}
	}
	if err := h.db.UpdateMemberRole(ctx, org.ID, userID, to); err != nil {
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "member.role", userID, map[string]any{"from": from, "to": to})
	w.WriteHeader(http.StatusNoContent)
}

// RemoveMember handles DELETE /api/orgs/{orgId}/members/{userId}. Members
// may also remove themselves (leave), unless they are the last owner.
func (h *OrgsHandler) RemoveMember(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	id, _ := identityFrom(r.Context())
	userID := chi.URLParam(r, "userId")
	ctx, cancel := timeout(r)
	defer cancel()
	from, ok := h.targetRole(ctx, w, org.ID, userID)
	if !ok {
		return
	}
	if userID != id.User.ID && !auth.CanChangeMember(org.Role, from, from) {
		http.Error(w, "your role doesn't allow this change", http.StatusForbidden)
		return
	}
	if err := h.db.RemoveMember(ctx, org.ID, userID); err != nil {
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "member.remove", userID, map[string]any{"role": from})
	w.WriteHeader(http.StatusNoContent)
}

// ListInvitations handles GET /api/orgs/{orgId}/invitations: pending ones.
func (h *OrgsHandler) ListInvitations(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	list, err := h.db.ListInvitations(ctx, org.ID)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

type createdLink struct {
	// Token is the secret part of the link; it is shown once and only its
	// hash is stored. The UI builds the URL from it.
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
}

// CreateInvitation handles POST /api/orgs/{orgId}/invitations: {"email",
// "role"}. The answer carries the link token to send the invitee; there is
// no mail server in the stack, so the person inviting passes it on.
func (h *OrgsHandler) CreateInvitation(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	id, _ := identityFrom(r.Context())
	var in struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	email := auth.NormalizeEmail(in.Email)
	if err := auth.ValidateEmail(email); err != nil {
		writeAuthErr(w, err)
		return
	}
	role, err := auth.ParseRole(in.Role)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	// Inviting someone as role is granting role, from nothing.
	if !auth.CanChangeMember(org.Role, auth.RoleViewer, role) {
		http.Error(w, "your role doesn't allow inviting as "+string(role), http.StatusForbidden)
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	if u, _, err := h.db.GetUserByEmail(ctx, email); err == nil {
		if _, err := h.db.OrgRole(ctx, org.ID, u.ID); err == nil {
			http.Error(w, email+" is already a member", http.StatusConflict)
			return
		}
	}
	if isPaid(role) && writeSeatErr(w, h.seats.CheckSeat(ctx, email)) {
		return
	}
	plain, hash, err := auth.NewToken(auth.LinkTokenPrefix)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	inv, err := h.db.CreateInvitation(ctx, org.ID, email, role, hash, id.User.ID, time.Now().Add(invitationTTL))
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "invitation.create", email, map[string]any{"role": role})
	writeJSON(w, http.StatusCreated, struct {
		auth.Invitation
		Token string `json:"token"`
	}{inv, plain})
}

// RevokeInvitation handles DELETE /api/orgs/{orgId}/invitations/{id}.
func (h *OrgsHandler) RevokeInvitation(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	if err := h.db.RevokeInvitation(ctx, org.ID, chi.URLParam(r, "id")); err != nil {
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "invitation.revoke", chi.URLParam(r, "id"), nil)
	w.WriteHeader(http.StatusNoContent)
}

// CreatePasswordReset handles POST
// /api/orgs/{orgId}/members/{userId}/password-reset: a one-time link that
// lets the member choose a new password. Because an account can belong to
// several organizations, the caller must be allowed to manage the member
// in every one of them (or run the install).
func (h *OrgsHandler) CreatePasswordReset(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	id, _ := identityFrom(r.Context())
	userID := chi.URLParam(r, "userId")
	ctx, cancel := timeout(r)
	defer cancel()
	if _, ok := h.targetRole(ctx, w, org.ID, userID); !ok {
		return
	}
	if !id.User.IsInstanceAdmin {
		if err := h.canResetEverywhere(ctx, id.User.ID, userID); err != nil {
			http.Error(w, err.Error(), http.StatusForbidden)
			return
		}
	}
	plain, hash, err := auth.NewToken(auth.LinkTokenPrefix)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	expires := time.Now().Add(passwordResetTTL)
	if err := h.db.CreatePasswordReset(ctx, userID, hash, id.User.ID, expires); err != nil {
		writeAuthErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "member.password_reset_link", userID, nil)
	writeJSON(w, http.StatusCreated, createdLink{Token: plain, ExpiresAt: expires})
}

func (h *OrgsHandler) canResetEverywhere(ctx context.Context, actorID, userID string) error {
	target, err := h.db.GetUser(ctx, userID)
	if err != nil {
		return err
	}
	if target.IsInstanceAdmin {
		return errors.New("only an instance admin can reset an instance admin's password")
	}
	orgs, err := h.db.ListUserOrgs(ctx, userID)
	if err != nil {
		return err
	}
	for _, o := range orgs {
		actorRole, err := h.db.OrgRole(ctx, o.ID, actorID)
		if err != nil || !auth.CanChangeMember(actorRole, o.Role, o.Role) {
			return fmt.Errorf("this member also belongs to %s, which you don't manage", o.Name)
		}
	}
	return nil
}

// Audit handles GET /api/orgs/{orgId}/audit?limit=.
func (h *OrgsHandler) Audit(w http.ResponseWriter, r *http.Request) {
	org, _ := OrgFromContext(r.Context())
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	ctx, cancel := timeout(r)
	defer cancel()
	list, err := h.db.ListAudit(ctx, org.ID, limit)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}
