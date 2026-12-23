package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// fakeGroq answers /chat/completions with scripted responses.
type fakeGroq struct {
	replies  []fakeReply
	requests []groqRequest
	auth     string
}

type fakeReply struct {
	status int
	body   string
	header map[string]string
}

func (f *fakeGroq) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, _ := io.ReadAll(r.Body)
	var body groqRequest
	_ = json.Unmarshal(raw, &body)
	f.requests = append(f.requests, body)
	f.auth = r.Header.Get("Authorization")
	if r.URL.Path != "/chat/completions" || len(f.replies) == 0 {
		http.Error(w, "unexpected", http.StatusInternalServerError)
		return
	}
	reply := f.replies[0]
	f.replies = f.replies[1:]
	for k, v := range reply.header {
		w.Header().Set(k, v)
	}
	w.WriteHeader(reply.status)
	_, _ = io.WriteString(w, reply.body)
}

func groqSays(finish, message string) fakeReply {
	return fakeReply{status: 200, body: `{"choices":[{"finish_reason":"` + finish + `","message":` + message + `}]}`}
}

const groqAnswer = `{"role":"assistant","content":"Sales has no datasets yet."}`

func startGroq(t *testing.T, replies ...fakeReply) (*fakeGroq, ProviderConfig) {
	t.Helper()
	fake := &fakeGroq{replies: replies}
	srv := httptest.NewServer(fake)
	t.Cleanup(srv.Close)
	return fake, ProviderConfig{APIKey: "gsk-test", Model: "openai/gpt-oss-120b", BaseURL: srv.URL}
}

// ask runs one turn of a Groq conversation.
func askGroq(t *testing.T, cfg ProviderConfig, tools []mcp.Tool, results ...toolResult) (modelReply, *groqChat, error) {
	t.Helper()
	chat := newGroqProvider(cfg).start("system", tools, []chatTurn{{Role: "user", Text: "hi"}}).(*groqChat)
	if len(results) > 0 {
		chat.req.Messages = append(chat.req.Messages, groqMessage{Role: "assistant"})
	}
	got, err := chat.next(t.Context(), results)
	return got, chat, err
}

func TestAssistantOnGroqUsesTheSameTools(t *testing.T) {
	fake, groq := startGroq(t,
		groqSays("tool_calls", `{"role":"assistant","reasoning":"hm","tool_calls":[{"id":"c1","type":"function","function":{"name":"list_datasets","arguments":"{\"project\":\"sales\"}"}},{"id":"c2","type":"function","function":{"name":"list_datasets","arguments":"{\"project\":\"secret\"}"}}]}`),
		groqSays("stop", groqAnswer),
	)
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173",
		Auth:      AuthConfig{SessionTTL: time.Hour, AllowOrgCreation: true},
		Assistant: AssistantConfig{Claude: ProviderConfig{APIKey: "unused"}, Groq: groq},
	}))
	t.Cleanup(srv.Close)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})

	status := decode[struct {
		Enabled   bool `json:"enabled"`
		Providers []struct{ ID, Name, Model string }
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/assistant", nil))
	if !status.Enabled || len(status.Providers) != 2 || status.Providers[0].ID != "claude" || status.Providers[1].ID != "groq" || status.Providers[1].Model != groq.Model {
		t.Fatalf("status = %+v", status)
	}

	question := map[string]any{"provider": "groq", "messages": []map[string]string{{"role": "user", "text": "What data do we have?"}}}
	res := decode[assistantReply](t, owner.mustDo(http.StatusOK, "POST", "/api/projects/sales/assistant", question))
	if res.Reply != "Sales has no datasets yet." || len(res.Steps) != 2 || res.Steps[0].Error || !res.Steps[1].Error {
		t.Fatalf("reply = %+v", res)
	}
	if fake.auth != "Bearer gsk-test" || len(fake.requests) != 2 {
		t.Fatalf("auth %q, %d requests", fake.auth, len(fake.requests))
	}
	if len(fake.requests[0].Tools) < 5 || fake.requests[0].Messages[0].Role != "system" {
		t.Errorf("first request = %+v", fake.requests[0])
	}
	m := fake.requests[1].Messages
	if len(m) != 5 || len(m[2].ToolCalls) != 2 || m[3].Role != "tool" || m[3].ToolCallID != "c1" || m[4].ToolCallID != "c2" || !strings.Contains(m[4].Content, "not found") {
		t.Errorf("second request = %+v", m)
	}

	question["provider"] = "nope"
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/sales/assistant", question)
}

func TestGroqWaitsWhenToldToSlowDown(t *testing.T) {
	fake, cfg := startGroq(t, fakeReply{status: 429, header: map[string]string{"Retry-After": "0.01"}}, groqSays("stop", groqAnswer))
	got, _, err := askGroq(t, cfg, nil)
	if err != nil || got.Text == "" || len(fake.requests) != 2 {
		t.Fatalf("%+v, %v, %d requests", got, err, len(fake.requests))
	}
}

func TestGroqSaysSoWhenTheLimitIsFarOff(t *testing.T) {
	fake, cfg := startGroq(t, fakeReply{status: 429, header: map[string]string{"Retry-After": "900"}})
	_, _, err := askGroq(t, cfg, nil)
	if err == nil || !strings.Contains(err.Error(), "15 minutes") || len(fake.requests) != 1 {
		t.Fatalf("err = %v, %d requests", err, len(fake.requests))
	}
}

func TestGroqCutsLongResultsWhenTheRequestIsTooBig(t *testing.T) {
	fake, cfg := startGroq(t, fakeReply{status: 413}, groqSays("stop", groqAnswer))
	_, _, err := askGroq(t, cfg, nil, toolResult{ID: "a", Text: "short"}, toolResult{ID: "b", Text: strings.Repeat("é", 9000)})
	if err != nil {
		t.Fatal(err)
	}
	m := fake.requests[1].Messages
	short, long := m[len(m)-2].Content, m[len(m)-1].Content
	if short != "short" || len(long) > 10000 || !strings.HasSuffix(long, "(cut to fit)") || strings.Contains(long, "\uFFFD") {
		t.Errorf("short %q, long %d bytes", short, len(long))
	}

	_, cfg = startGroq(t, fakeReply{status: 413})
	if _, _, err := askGroq(t, cfg, nil); err == nil || !strings.Contains(err.Error(), "new conversation") {
		t.Errorf("nothing to cut: err = %v", err)
	}
}

func TestGroqAsksAgainAfterABrokenToolCall(t *testing.T) {
	fake, cfg := startGroq(t, fakeReply{status: 400, body: `{"error":{"code":"tool_use_failed"}}`}, groqSays("stop", groqAnswer))
	if _, _, err := askGroq(t, cfg, nil); err != nil || len(fake.requests) != 2 {
		t.Fatalf("err = %v, %d requests", err, len(fake.requests))
	}
}

func TestGroqNamesABadKey(t *testing.T) {
	_, cfg := startGroq(t, fakeReply{status: 401, body: `{"error":{"message":"Invalid API Key"}}`})
	if _, _, err := askGroq(t, cfg, nil); err == nil || !strings.Contains(err.Error(), "key") || strings.Contains(err.Error(), cfg.APIKey) {
		t.Fatalf("err = %v", err)
	}
}
