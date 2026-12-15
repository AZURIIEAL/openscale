package api

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/rs/zerolog/log"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/license"
)

// LicenseConfig is how the install checks license keys.
type LicenseConfig struct {
	// PublicKey checks keys; nil means the vendor's built-in key.
	PublicKey ed25519.PublicKey
	// Key is a license from the environment (OPENSCALE_LICENSE), used
	// until an instance admin installs one from Settings.
	Key string
}

// errNoSeat: every paid seat the license allows is taken.
var errNoSeat = errors.New("no free paid seat")

// Licensing reads the install's license and counts its paid seats
// (editor and up; viewers are free).
type Licensing struct {
	db  *db.DB
	cfg LicenseConfig
}

func newLicensing(d *db.DB, cfg LicenseConfig) *Licensing {
	if cfg.PublicKey == nil {
		if pub, err := license.VendorKey(); err == nil {
			cfg.PublicKey = pub
		}
	}
	return &Licensing{db: d, cfg: cfg}
}

// terms is the license in force: the stored key, else the environment's;
// nil (the free tier) when there is none or it doesn't check out.
func (l *Licensing) terms(ctx context.Context) (*license.Terms, error) {
	key, err := l.db.GetLicenseKey(ctx)
	if err != nil {
		return nil, err
	}
	if key == "" {
		key = strings.TrimSpace(l.cfg.Key)
	}
	if key == "" {
		return nil, nil
	}
	t, err := license.Verify(key, l.cfg.PublicKey)
	if err != nil {
		log.Warn().Err(err).Msg("license key ignored; using the free tier")
		return nil, nil
	}
	return &t, nil
}

// State is the license applied to the install now.
func (l *Licensing) State(ctx context.Context) (license.State, error) {
	t, err := l.terms(ctx)
	if err != nil {
		return license.State{}, err
	}
	used, err := l.db.CountPaidSeats(ctx, "")
	if err != nil {
		return license.State{}, err
	}
	return license.Evaluate(t, time.Now(), used), nil
}

// CheckSeat answers errNoSeat when giving email a paid role would take a
// seat the license doesn't have. Someone already holding (or invited to)
// a paid role takes no new seat.
func (l *Licensing) CheckSeat(ctx context.Context, email string) error {
	st, err := l.State(ctx)
	if err != nil {
		return err
	}
	after, err := l.db.CountPaidSeats(ctx, email)
	if err != nil {
		return err
	}
	if after > st.SeatsUsed && st.SeatLimit != 0 && after > st.SeatLimit {
		return fmt.Errorf("%w: all %d paid seats (editors and up) of the %s plan are in use; make someone a viewer, or install a license with more seats",
			errNoSeat, st.SeatLimit, st.Plan)
	}
	return nil
}

// writeSeatErr answers a seat check's failure; false when there was none.
func writeSeatErr(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, errNoSeat):
		http.Error(w, strings.TrimPrefix(err.Error(), errNoSeat.Error()+": "), http.StatusPaymentRequired)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
	return true
}

// LicenseHandler shows and installs the license.
type LicenseHandler struct {
	db  *db.DB
	lic *Licensing
}

func NewLicenseHandler(d *db.DB, cfg LicenseConfig) *LicenseHandler {
	return &LicenseHandler{db: d, lic: newLicensing(d, cfg)}
}

// Get handles GET /api/license: plan, seats and dates, for anyone signed in.
func (h *LicenseHandler) Get(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	st, err := h.lic.State(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

// Put handles PUT /api/license {"key"}: an instance admin installs a key.
func (h *LicenseHandler) Put(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Key string `json:"key"`
	}
	if !decodeBody(w, r, &in) {
		return
	}
	key := strings.TrimSpace(in.Key)
	if _, err := license.Verify(key, h.lic.cfg.PublicKey); err != nil {
		http.Error(w, "this license key isn't valid: "+err.Error(), http.StatusBadRequest)
		return
	}
	id, _ := identityFrom(r.Context())
	ctx, cancel := timeout(r)
	defer cancel()
	if err := h.db.SetLicenseKey(ctx, key, id.User.ID); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	_ = h.db.RecordAudit(ctx, db.AuditEntry{UserID: id.User.ID, Action: "license.install", IP: clientIP(r)})
	h.Get(w, r)
}

// isPaid: editors and up take a seat; viewers are free.
func isPaid(role auth.Role) bool { return role != auth.RoleViewer }
