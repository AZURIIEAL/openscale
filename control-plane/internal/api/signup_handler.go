package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

// defaultOrgName names the organization of someone who didn't name one.
func defaultOrgName(name string) string {
	first := strings.Fields(name)
	if len(first) == 0 {
		return "My organization"
	}
	return first[0] + "'s organization"
}

// Signup handles POST /api/auth/signup {email, name, password, orgName?}:
// an account for someone who arrived on their own, where the install
// allows it (OPENSCALE_ALLOW_SIGNUP). They own a new organization, or join
// the ones that invited them. Five attempts an hour per client address.
func (h *AuthHandler) Signup(w http.ResponseWriter, r *http.Request) {
	if !h.cfg.AllowSignup {
		http.NotFound(w, r)
		return
	}
	var in struct {
		Email    string `json:"email"`
		Name     string `json:"name"`
		Password string `json:"password"`
		OrgName  string `json:"orgName"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	ctx, cancel := timeout(r)
	defer cancel()
	if n, err := h.db.CountUsers(ctx); err != nil || n == 0 {
		http.Error(w, "this install isn't set up yet; its first account is made on the setup screen", http.StatusConflict)
		return
	}
	key := "signup|" + clientIP(r)
	if !h.signupLimiter.Allow(key) {
		http.Error(w, "too many sign-ups from this address; try again later", http.StatusTooManyRequests)
		return
	}
	h.signupLimiter.Fail(key)

	email := auth.NormalizeEmail(in.Email)
	name, err := cleanName(in.Name)
	if err == nil {
		err = auth.ValidateEmail(email)
	}
	if err == nil {
		err = auth.ValidatePassword(in.Password)
	}
	orgName := defaultOrgName(name)
	if strings.TrimSpace(in.OrgName) != "" {
		var orgErr error
		if orgName, orgErr = cleanName(in.OrgName); orgErr != nil && err == nil {
			err = fmt.Errorf("organization %w", orgErr)
		}
	}
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	if writeSeatErr(w, h.newcomerSeat(ctx, email)) {
		return
	}
	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	user, orgs, err := h.db.SignUp(ctx, email, name, hash, orgName, orgSlug(orgName))
	if errors.Is(err, db.ErrConflict) {
		http.Error(w, "an account for "+email+" exists; sign in instead", http.StatusConflict)
		return
	}
	if err != nil {
		writeAuthErr(w, err)
		return
	}
	if err := h.startSession(ctx, w, r, user); err != nil {
		writeAuthErr(w, err)
		return
	}
	for _, o := range orgs {
		_ = h.db.RecordAudit(ctx, db.AuditEntry{OrgID: o.ID, UserID: user.ID, Action: "auth.signup", Target: email, IP: clientIP(r)})
	}
	h.writeStatus(w, r, http.StatusCreated, &user)
}

// newcomerSeat checks the seat a newcomer takes by owning a new
// organization. Someone with invitations joins those instead, whose paid
// roles already hold their seats.
func (h *AuthHandler) newcomerSeat(ctx context.Context, email string) error {
	n, err := h.db.CountPendingInvitations(ctx, email)
	if err != nil || n > 0 {
		return err
	}
	return h.seats.CheckSeat(ctx, email)
}
