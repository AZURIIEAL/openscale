package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
)

// The in-app assistant: a chat in the console that answers with the same
// tools the MCP server offers, as the signed-in person, so it reads only
// what they may and changes nothing (it can only propose). It calls a model
// provider (Claude or Groq), so the questions and what the tools return leave
// the install: it is off until an install admin sets a provider's API key.

// ProviderConfig is one model provider. Empty APIKey = off.
type ProviderConfig struct {
	APIKey string
	Model  string
	// BaseURL overrides the API address (tests, a proxy).
	BaseURL string
}

// AssistantConfig is each provider's setup from the environment. A key saved
// in Settings wins over the one here (see assistant_settings.go). With
// several providers set up, people choose.
type AssistantConfig struct {
	Claude ProviderConfig
	Groq   ProviderConfig
}

// provider is a model API the assistant can talk to.
type provider struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Model string `json:"model"`
	// start opens a conversation; the turns are already checked.
	start func(system string, tools []mcp.Tool, turns []chatTurn) modelChat
}

// modelChat is one conversation with a provider, in its own message format.
type modelChat interface {
	// next sends the results of the tools last asked for (none at first) and
	// returns the model's reply. Its error is shown to the person.
	next(ctx context.Context, results []toolResult) (modelReply, error)
}

type modelReply struct {
	Text string
	// Calls are the tools it wants run before it goes on.
	Calls []toolCall
	// Refused: it declined. CutOff: it ran out of room.
	Refused, CutOff bool
}

type toolCall struct {
	ID, Name string
	Input    json.RawMessage
}

type toolResult struct {
	ID, Text string
	Error    bool
}

// assistantMaxRounds bounds the tool loop of one answer.
const assistantMaxRounds = 12

// assistantMaxTurns bounds how much chat history one request may carry.
const assistantMaxTurns = 40

type AssistantHandler struct {
	db    *db.DB
	specs []providerSpec
	tools mcpTools
}

func NewAssistantHandler(d *db.DB, cfg AssistantConfig, api func() http.Handler) *AssistantHandler {
	return &AssistantHandler{db: d, specs: providerSpecs(cfg), tools: mcpTools{api: api}}
}

// Status handles GET /api/assistant: whether the chat is available, and with
// which providers, the default first.
func (h *AssistantHandler) Status(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := timeout(r)
	defer cancel()
	providers, err := h.available(ctx)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"enabled": len(providers) > 0, "providers": providers})
}

type chatTurn struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type assistantStep struct {
	Tool  string          `json:"tool"`
	Input json.RawMessage `json:"input"`
	Error bool            `json:"error"`
	// SuggestionID is the change it proposed, for reviewing it in the chat.
	SuggestionID string `json:"suggestionId,omitempty"`
}

// Chat handles POST /api/projects/{p}/assistant: {provider?, messages: [{role,
// text}]}, user and assistant turns alternating, ending with the user's question.
// Answers {reply, steps, next}: the text, each tool it used, and what the
// person may want to ask for next.
func (h *AssistantHandler) Chat(w http.ResponseWriter, r *http.Request) {
	providers, err := h.available(r.Context())
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	if len(providers) == 0 {
		http.Error(w, "the assistant is not set up on this install", http.StatusNotFound)
		return
	}
	project, _ := ProjectFromContext(r.Context())
	if !aiAllowed(project.AISettings) {
		http.Error(w, "this project's admins keep AI assistants out of it", http.StatusForbidden)
		return
	}
	var body struct {
		Provider string     `json:"provider"`
		Messages []chatTurn `json:"messages"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10)).Decode(&body); err != nil {
		http.Error(w, "body must be {provider, messages: [{role, text}]}", http.StatusBadRequest)
		return
	}
	// No provider named means the default.
	at := slices.IndexFunc(providers, func(p provider) bool { return body.Provider == "" || p.ID == body.Provider })
	if at < 0 {
		http.Error(w, "that model provider is not set up on this install", http.StatusBadRequest)
		return
	}
	if err := checkTurns(body.Messages); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Minute)
	defer cancel()
	// The tools act with the caller's own credentials.
	ctx = context.WithValue(ctx, mcpCtxKey{}, callerCreds(r))

	tools := h.tools.tools()
	chat := providers[at].start(assistantSystem(project.Slug, project.Name, string(RoleFromContext(r.Context()))), tools, body.Messages)
	steps := []assistantStep{}
	answer := func(reply string, next ...string) {
		writeJSON(w, http.StatusOK, map[string]any{"reply": reply, "steps": steps, "next": append([]string{}, next...)})
	}
	var results []toolResult
	for range assistantMaxRounds {
		reply, err := chat.next(ctx, results)
		switch {
		case err != nil:
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		case reply.Refused:
			answer("The model declined to answer that.")
			return
		case len(reply.Calls) == 0:
			text, next := splitNext(reply.Text)
			if reply.CutOff {
				text, next = text+"\n\n(The answer was cut off: it ran too long.)", nil
			}
			answer(text, next...)
			return
		}
		results = results[:0]
		for _, c := range reply.Calls {
			out, isErr := runTool(ctx, tools, c.Name, c.Input, project.Slug)
			step := assistantStep{Tool: c.Name, Input: c.Input, Error: isErr}
			if c.Name == "propose_change" && !isErr {
				var filed struct {
					ID string `json:"id"`
				}
				_ = json.Unmarshal([]byte(out), &filed)
				step.SuggestionID = filed.ID
			}
			steps = append(steps, step)
			results = append(results, toolResult{ID: c.ID, Text: out, Error: isErr})
		}
	}
	answer("I stopped after too many steps without an answer. Try a narrower question.")
}

// checkTurns: alternating, starting and ending with the user, none empty.
func checkTurns(turns []chatTurn) error {
	if len(turns) == 0 || len(turns) > assistantMaxTurns {
		return fmt.Errorf("send 1 to %d messages", assistantMaxTurns)
	}
	for i, t := range turns {
		want := "user"
		if i%2 == 1 {
			want = "assistant"
		}
		if t.Role != want || strings.TrimSpace(t.Text) == "" {
			return errors.New("messages must alternate user and assistant, start and end with the user, and not be empty")
		}
	}
	if len(turns)%2 == 0 {
		return errors.New("the last message must be the user's")
	}
	return nil
}

func assistantSystem(slug, name, role string) string {
	return "You are the assistant inside OpenScale, a data platform: organizations hold projects, projects hold " +
		"datasets (tables in a data lake), saved queries, dashboards and pipelines. You answer questions about the " +
		"data with your tools, acting as the person you are talking to: you see only what they may see.\n\n" +
		fmt.Sprintf("They are working in the project %q (slug %q), where their role is %s. Use that slug unless "+
			"they ask about another project.\n\n", name, slug, role) +
		"Look before you answer: check the datasets and their columns, then query. run_query takes one read-only " +
		"DuckDB SELECT; aggregate in SQL instead of fetching many rows. Give numbers with the query that produced " +
		"them when it helps. You cannot change anything yourself. When a saved query (and chart), quality rules " +
		"or a pipeline would help, propose it with propose_change; it then appears under your answer for a " +
		"person to apply or dismiss, so don't repeat its definition. Keep answers short and plain.\n\n" +
		"Don't close with an offer such as \"let me know if you'd like details\". Instead, when there are useful next " +
		"steps, end with one to three lines, each starting with NEXT: and nothing after them. Each becomes a button " +
		"that sends its text to you as the person's next message, so write it as their complete request, under 80 " +
		"characters, naming the real dataset, query or pipeline, and only offer what your tools can do (you can't run pipelines, or apply proposals: those have their own buttons). Always write an answer above them. For example:\n" +
		"NEXT: Describe the orders dataset\nNEXT: Propose a chart of orders per month"
}

// runTool calls one tool and returns its result as text for the model.
func runTool(ctx context.Context, tools []mcp.Tool, name string, input json.RawMessage, slug string) (string, bool) {
	for _, t := range tools {
		if t.Name != name {
			continue
		}
		input = withProject(t, input, slug)
		if !json.Valid(input) || len(input) == 0 {
			input = json.RawMessage(`{}`)
		}
		v, err := t.Call(ctx, input)
		if err != nil {
			return err.Error(), true
		}
		raw, err := json.Marshal(v)
		if err != nil {
			return "the result could not be encoded", true
		}
		return string(raw), false
	}
	return fmt.Sprintf("there is no tool named %q", name), true
}

// withProject fills in the chat's project when a tool takes one and the
// model left it out: the conversation is about that project.
func withProject(t mcp.Tool, input json.RawMessage, slug string) json.RawMessage {
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
	}
	if json.Unmarshal(t.InputSchema, &schema) != nil || schema.Properties["project"] == nil {
		return input
	}
	args := map[string]any{}
	if len(input) > 0 && json.Unmarshal(input, &args) != nil {
		return input
	}
	if p, _ := args["project"].(string); p != "" {
		return input
	}
	args["project"] = slug
	raw, err := json.Marshal(args)
	if err != nil {
		return input
	}
	return raw
}
