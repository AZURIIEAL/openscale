# Licensing

OpenScale is priced by **paid seats**: people whose role is editor, admin
or owner in any organization of an install. Viewers are always free. An
install without a license runs the **free tier** (3 paid seats).

A license is a key: the customer's terms (plan, seats, features, dates),
signed with OpenScale's private signing key. Installs check it against the
public key built into the control-plane (`internal/license/vendor.go`), so
**nothing leaves a customer's install for licensing**: no phoning home.

![OpenScale signs the deal with a private key. The install checks the key with the public key built into it: a real key applies, a changed one is refused.](diagrams/license.svg)

## What an install does with it

| Situation | Effect |
|---|---|
| Seats free | Invite or promote people to editor and above as usual |
| Seats full | Inviting or promoting a paid role, signing up, or creating an organization answers "no free seat"; viewers can still be invited |
| Within 30 days of the end | Settings shows a reminder |
| Ended, within grace days | Works as before, with a warning |
| Past grace | Nobody loses access; new paid roles are limited to the free tier's 3 |

A pending invitation for a paid role holds its seat, so outstanding
invitations can't overshoot the license when they are accepted.

Customers install a key on **Settings → License** (instance admins) or with
`OPENSCALE_LICENSE` in `.env`. A key installed in Settings wins.

## Issuing licenses (OpenScale staff)

The signing key lives outside the repo, at `~/.openscale/license-signing.key`.
**Back it up somewhere safe and private.** Whoever holds it can issue
licenses; if it is lost, every install needs a new build with a new public
key.

Plans are data, in [`licensing/plans.json`](../licensing/plans.json): seats,
features, term and grace days per plan. Edit the file to change an offer; no
code changes.

```bash
cd control-plane
go run ./cmd/license issue --key ~/.openscale/license-signing.key \
  --plans ../licensing/plans.json --plan team --customer "Acme Ltd"
```

Any part of a plan can be changed for one customer (a **deal**):

```bash
go run ./cmd/license issue --key ~/.openscale/license-signing.key \
  --plans ../licensing/plans.json --plan business --customer "Beta Corp" \
  --seats 40 --months 6 --grace 14 \
  --add-feature sso-saml --remove-feature priority-support \
  --note "pilot: 6 months, 40 seats"
```

| Flag | Changes |
|---|---|
| `--seats N` | paid seats (0 = unlimited) |
| `--months N` / `--expires YYYY-MM-DD` | term, or a fixed end date |
| `--grace N` | days a lapsed license keeps counting |
| `--add-feature` / `--remove-feature` | features beyond or left out of the plan (repeatable) |
| `--note` | why this deal differs; shown to the customer's admins |

The terms print to stderr and the key to stdout; send the customer the key.
`go run ./cmd/license inspect <key>` reads and checks any key.

To renew or change a deal, issue a new key; the customer installs it over
the old one.

## Not built yet

- The billing portal: plans, customers and deals in a screen, payments
  (Paddle or Stripe), keys issued on payment and renewal.
- Features in a license are shown but don't switch anything on or off yet.
