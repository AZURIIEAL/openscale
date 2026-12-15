// Command license is the vendor's tool for OpenScale license keys:
//
//	license keygen --out ~/.openscale                     # once: the signing key pair
//	license issue --key ~/.openscale/license-signing.key --plans licensing/plans.json \
//	    --plan team --customer "Acme Ltd" [--seats 25] [--months 6 | --expires 2027-06-30] \
//	    [--grace 14] [--add-feature x] [--remove-feature y] [--note "why this deal"]
//	license inspect <key>                                 # read and check any key
//
// Keep the signing key private and backed up: whoever holds it can issue
// licenses, and losing it means rebuilding installs with a new public key.
package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/license"
)

type list []string

func (l *list) String() string     { return strings.Join(*l, ",") }
func (l *list) Set(v string) error { *l = append(*l, v); return nil }

func main() {
	if len(os.Args) < 2 {
		usage()
	}
	var err error
	switch os.Args[1] {
	case "keygen":
		err = keygen(os.Args[2:])
	case "issue":
		err = issue(os.Args[2:])
	case "inspect":
		err = inspect(os.Args[2:])
	default:
		usage()
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "license:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintln(os.Stderr, "usage: license keygen|issue|inspect (see the source header or docs/licensing.md)")
	os.Exit(2)
}

func keygen(args []string) error {
	fs := flag.NewFlagSet("keygen", flag.ExitOnError)
	out := fs.String("out", ".", "directory for license-signing.key")
	_ = fs.Parse(args)
	path := filepath.Join(*out, "license-signing.key")
	if _, err := os.Stat(path); err == nil {
		return fmt.Errorf("%s exists; refusing to replace a signing key", path)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(*out, 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path, []byte(base64.StdEncoding.EncodeToString(priv.Seed())+"\n"), 0o600); err != nil {
		return err
	}
	fmt.Printf("signing key: %s (keep it private and backed up)\npublic key:  %s\n", path, base64.StdEncoding.EncodeToString(pub))
	fmt.Println("put the public key in control-plane/internal/license/vendor.go (VendorPublicKey)")
	return nil
}

func readPrivate(path string) (ed25519.PrivateKey, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	seed, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil || len(seed) != ed25519.SeedSize {
		return nil, fmt.Errorf("%s is not a signing key", path)
	}
	return ed25519.NewKeyFromSeed(seed), nil
}

func issue(args []string) error {
	fs := flag.NewFlagSet("issue", flag.ExitOnError)
	keyPath := fs.String("key", "", "signing key file")
	plansPath := fs.String("plans", "licensing/plans.json", "plans file")
	plan := fs.String("plan", "", "plan name from the plans file")
	customer := fs.String("customer", "", "customer name")
	seats := fs.Int("seats", -1, "paid seats (editor and up); 0 unlimited; default: the plan's")
	months := fs.Int("months", 0, "term in months; default: the plan's")
	expires := fs.String("expires", "", "fixed end date YYYY-MM-DD (wins over --months)")
	grace := fs.Int("grace", -1, "grace days after the end; default: the plan's")
	note := fs.String("note", "", "why this deal differs from its plan")
	var add, remove list
	fs.Var(&add, "add-feature", "feature beyond the plan's (repeatable)")
	fs.Var(&remove, "remove-feature", "plan feature to leave out (repeatable)")
	_ = fs.Parse(args)

	priv, err := readPrivate(*keyPath)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(*plansPath)
	if err != nil {
		return err
	}
	catalog, err := license.ParseCatalog(raw)
	if err != nil {
		return err
	}
	deal := license.Deal{Customer: *customer, AddFeatures: add, RemoveFeatures: remove, Note: *note}
	if *seats >= 0 {
		deal.Seats = seats
	}
	if *months > 0 {
		deal.Months = months
	}
	if *grace >= 0 {
		deal.GraceDays = grace
	}
	if *expires != "" {
		if deal.ExpiresAt, err = time.Parse("2006-01-02", *expires); err != nil {
			return fmt.Errorf("--expires: %w", err)
		}
	}
	terms, err := catalog.Issue(*plan, deal, time.Now())
	if err != nil {
		return err
	}
	key, err := license.Sign(terms, priv)
	if err != nil {
		return err
	}
	summary, _ := json.MarshalIndent(terms, "", "  ")
	fmt.Fprintf(os.Stderr, "%s\n\n", summary)
	fmt.Println(key)
	return nil
}

func inspect(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: license inspect <key>")
	}
	pub, err := license.VendorKey()
	if err != nil {
		return err
	}
	terms, err := license.Verify(strings.TrimSpace(args[0]), pub)
	if err != nil {
		return err
	}
	out, _ := json.MarshalIndent(terms, "", "  ")
	fmt.Println(string(out))
	state := license.Evaluate(&terms, time.Now(), 0)
	fmt.Printf("status today: %s", state.Status)
	if state.DaysLeft > 0 {
		fmt.Printf(", %d days left", state.DaysLeft)
	}
	fmt.Println()
	return nil
}
