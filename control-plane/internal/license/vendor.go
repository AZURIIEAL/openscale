package license

import (
	"crypto/ed25519"
	"encoding/base64"
	"fmt"
)

// VendorPublicKey checks every license key. Its private half is the
// vendor's signing key (license keygen), which never enters this repo.
const VendorPublicKey = "qsccP8CaLnLBGVvCSfQBUbRLPOntWft1wxyk/iK2OWA="

// VendorKey decodes VendorPublicKey.
func VendorKey() (ed25519.PublicKey, error) {
	raw, err := base64.StdEncoding.DecodeString(VendorPublicKey)
	if err != nil || len(raw) != ed25519.PublicKeySize {
		return nil, fmt.Errorf("license: the built-in vendor key is malformed")
	}
	return ed25519.PublicKey(raw), nil
}
