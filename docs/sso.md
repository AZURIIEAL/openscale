# Sign in with GitHub or Google

OpenScale can let people sign in with their GitHub or Google account as
well as a password. Both providers are free to use. Each install registers
its own app with the provider, because the provider only sends people back
to an address it knows. That takes about five minutes per provider.

![Someone with a linked account, an account with that email, or an invitation gets in. Anyone else is turned away unless sign-up is on.](diagrams/sso.svg)

**Who gets in.** Signing in with a provider never creates access by
itself. It works only when the provider has *verified* the person's email
address and that address:

- already has an OpenScale account (the first such sign-in links the
  provider account to it; later sign-ins find it by the provider's id, even
  if the person changes their email there), or
- has a pending invitation (an account without a password is created, and
  it joins every organization that invited the address, with the invited
  role).

Anyone else is sent back to the sign-in screen with an explanation, unless
the install allows sign-up (`OPENSCALE_ALLOW_SIGNUP=true`): then they get an
account and their own organization, as on the `/signup` page.
Disabled accounts can't sign in this way either.

## 1. Set the install's public address

In `.env`:

```bash
OPENSCALE_PUBLIC_URL=https://data.example.com   # the address people open
```

`scripts/install.sh --site data.example.com` sets this for you. Without it,
OpenScale uses the address each request arrives on, which is fine on a
single address but wrong behind some proxies.

The callback address for each provider is then:

```
https://data.example.com/api/auth/sso/github/callback
https://data.example.com/api/auth/sso/google/callback
```

## 2. GitHub

1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**
   (for a company, create it under the GitHub organization's settings).
2. Homepage URL: your public address. **Authorization callback URL**: the
   GitHub callback above.
3. Create it, then **Generate a new client secret**.
4. In `.env`:

   ```bash
   OPENSCALE_GITHUB_CLIENT_ID=Ov23li...
   OPENSCALE_GITHUB_CLIENT_SECRET=...
   ```

OpenScale asks for `read:user` and `user:email` and uses the account's
primary email address, only if GitHub has verified it.

## 3. Google

1. [Google Cloud console](https://console.cloud.google.com/) → create or
   pick a project.
2. **Google Auth Platform → Branding** (the OAuth consent screen): app name,
   support email; audience **External** (or **Internal** to allow only your
   Google Workspace domain).
3. **Clients → Create client → Web application**. Under **Authorized
   redirect URIs** add the Google callback above.
4. In `.env`:

   ```bash
   OPENSCALE_GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
   OPENSCALE_GOOGLE_CLIENT_SECRET=GOCSPX-...
   ```

OpenScale asks only for `openid email profile`, which need no review by
Google.

## 4. Restart

```bash
docker compose up -d control-plane
```

The sign-in screen now shows a button per provider. Each person's
**Account** screen lists the provider accounts linked to them.

## Notes

- Passwords keep working alongside. An account created through a provider
  has no password; an admin's reset link gives it one if needed.
- Sign-ins are recorded in the install's audit log like password sign-ins
  (`auth.login`, with the provider in the target); refused ones as
  `auth.sso_refused`.
- Hosted installs: we register the apps per customer stack, with that
  stack's address.
