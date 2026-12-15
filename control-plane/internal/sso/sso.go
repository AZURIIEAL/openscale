// Package sso signs people in with an outside account (GitHub, Google)
// through the OAuth 2.0 authorization-code flow. It builds the address to
// send the browser to, trades the returned code for the person's verified
// email, and checks where to go afterwards. Deciding which OpenScale account
// that email belongs to is the caller's job.
package sso

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// ErrProvider is any failure talking to the provider or reading its answer.
var ErrProvider = errors.New("sign-in provider")

// Config holds each provider's OAuth app. A provider is on when both its
// client id and secret are set.
type Config struct {
	GitHubClientID, GitHubClientSecret string
	GoogleClientID, GoogleClientSecret string
}

// Provider is one place people can sign in with.
type Provider struct {
	Name, Label            string
	ClientID, ClientSecret string
	AuthURL, TokenURL      string
	// UserURL answers who the access token belongs to; EmailsURL, when
	// set, lists their addresses (GitHub keeps them apart).
	UserURL, EmailsURL string
	Scopes             []string
	// PKCE sends a code challenge (S256) and its verifier.
	PKCE  bool
	parse func(user, emails []byte) (Identity, error)
}

// Identity is who the provider says signed in.
type Identity struct {
	Provider string
	// Subject is the provider's stable id for the account.
	Subject       string
	Email         string
	EmailVerified bool
	Name          string
}

// GitHub is a GitHub OAuth app.
func GitHub(clientID, secret string) Provider {
	return Provider{
		Name: "github", Label: "GitHub", ClientID: clientID, ClientSecret: secret,
		AuthURL:  "https://github.com/login/oauth/authorize",
		TokenURL: "https://github.com/login/oauth/access_token",
		UserURL:  "https://api.github.com/user", EmailsURL: "https://api.github.com/user/emails",
		Scopes: []string{"read:user", "user:email"},
		parse:  ParseGitHub,
	}
}

// Google is a Google OAuth client (OpenID Connect).
func Google(clientID, secret string) Provider {
	return Provider{
		Name: "google", Label: "Google", ClientID: clientID, ClientSecret: secret,
		AuthURL:  "https://accounts.google.com/o/oauth2/v2/auth",
		TokenURL: "https://oauth2.googleapis.com/token",
		UserURL:  "https://openidconnect.googleapis.com/v1/userinfo",
		Scopes:   []string{"openid", "email", "profile"},
		PKCE:     true,
		parse:    func(user, _ []byte) (Identity, error) { return ParseGoogle(user) },
	}
}

// Enabled lists the providers that have both a client id and a secret.
func Enabled(c Config) []Provider {
	var out []Provider
	if c.GitHubClientID != "" && c.GitHubClientSecret != "" {
		out = append(out, GitHub(c.GitHubClientID, c.GitHubClientSecret))
	}
	if c.GoogleClientID != "" && c.GoogleClientSecret != "" {
		out = append(out, Google(c.GoogleClientID, c.GoogleClientSecret))
	}
	return out
}

// NewState returns a random state (checked on the way back) and a PKCE
// verifier.
func NewState() (state, verifier string, err error) {
	b := make([]byte, 48)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	enc := base64.RawURLEncoding
	return enc.EncodeToString(b[:16]), enc.EncodeToString(b[16:]), nil
}

// Challenge is the S256 code challenge for verifier (RFC 7636).
func Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// AuthCodeURL is where to send the browser to sign in.
func (p Provider) AuthCodeURL(redirectURI, state, verifier string) string {
	q := url.Values{
		"client_id":     {p.ClientID},
		"redirect_uri":  {redirectURI},
		"response_type": {"code"},
		"scope":         {strings.Join(p.Scopes, " ")},
		"state":         {state},
	}
	if p.PKCE {
		q.Set("code_challenge", Challenge(verifier))
		q.Set("code_challenge_method", "S256")
	}
	if p.Name == "google" {
		q.Set("prompt", "select_account")
	}
	return p.AuthURL + "?" + q.Encode()
}

// Identify trades the code the provider returned for who signed in.
func (p Provider) Identify(ctx context.Context, client *http.Client, code, redirectURI, verifier string) (Identity, error) {
	form := url.Values{
		"client_id":     {p.ClientID},
		"client_secret": {p.ClientSecret},
		"code":          {code},
		"redirect_uri":  {redirectURI},
		"grant_type":    {"authorization_code"},
	}
	if p.PKCE {
		form.Set("code_verifier", verifier)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return Identity{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	body, err := send(client, req)
	if err != nil {
		return Identity{}, fmt.Errorf("%w: token: %v", ErrProvider, err)
	}
	var tok struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
	}
	if json.Unmarshal(body, &tok) != nil || tok.AccessToken == "" {
		return Identity{}, fmt.Errorf("%w: token: no access token (%s)", ErrProvider, tok.Error)
	}

	user, err := p.get(ctx, client, p.UserURL, tok.AccessToken)
	if err != nil {
		return Identity{}, err
	}
	var emails []byte
	if p.EmailsURL != "" {
		if emails, err = p.get(ctx, client, p.EmailsURL, tok.AccessToken); err != nil {
			return Identity{}, err
		}
	}
	id, err := p.parse(user, emails)
	if err != nil {
		return Identity{}, err
	}
	id.Provider = p.Name
	return id, nil
}

func (p Provider) get(ctx context.Context, client *http.Client, u, token string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	body, err := send(client, req)
	if err != nil {
		return nil, fmt.Errorf("%w: %s: %v", ErrProvider, u, err)
	}
	return body, nil
}

func send(client *http.Client, req *http.Request) ([]byte, error) {
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode/100 != 2 {
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}
	return body, nil
}

// ParseGitHub reads GET /user and GET /user/emails: the primary address,
// verified or not (the caller refuses unverified ones).
func ParseGitHub(user, emails []byte) (Identity, error) {
	var u struct {
		ID    int64  `json:"id"`
		Login string `json:"login"`
		Name  string `json:"name"`
	}
	if err := json.Unmarshal(user, &u); err != nil || u.ID == 0 {
		return Identity{}, fmt.Errorf("%w: github user without an id", ErrProvider)
	}
	id := Identity{Subject: strconv.FormatInt(u.ID, 10), Name: strings.TrimSpace(u.Name)}
	if id.Name == "" {
		id.Name = u.Login
	}
	var list []struct {
		Email    string `json:"email"`
		Primary  bool   `json:"primary"`
		Verified bool   `json:"verified"`
	}
	_ = json.Unmarshal(emails, &list)
	for _, e := range list {
		if e.Primary {
			id.Email, id.EmailVerified = strings.ToLower(strings.TrimSpace(e.Email)), e.Verified
		}
	}
	return id, nil
}

// ParseGoogle reads the OpenID Connect userinfo answer.
func ParseGoogle(user []byte) (Identity, error) {
	var u struct {
		Sub           string          `json:"sub"`
		Email         string          `json:"email"`
		EmailVerified json.RawMessage `json:"email_verified"`
		Name          string          `json:"name"`
	}
	if err := json.Unmarshal(user, &u); err != nil || u.Sub == "" {
		return Identity{}, fmt.Errorf("%w: google user without a subject", ErrProvider)
	}
	return Identity{
		Subject:       u.Sub,
		Email:         strings.ToLower(strings.TrimSpace(u.Email)),
		EmailVerified: string(u.EmailVerified) == "true",
		Name:          strings.TrimSpace(u.Name),
	}, nil
}

// SafeNext keeps a post-sign-in destination on this site: a path starting
// with one "/", else "/".
func SafeNext(next string) string {
	if !strings.HasPrefix(next, "/") || strings.HasPrefix(next, "//") || strings.HasPrefix(next, "/\\") ||
		strings.ContainsAny(next, "\r\n") {
		return "/"
	}
	return next
}
