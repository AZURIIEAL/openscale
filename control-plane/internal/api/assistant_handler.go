package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"

	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
)

// The in-app assistant: a chat in the console that answers with the same
// tools the MCP server offers, as the signed-in person, so it reads only
// what they may and changes nothing (it can only propose). It calls the
// Claude API, so the questions and what the tools return leave the
// install: it is off until an install admin sets an API key.

// AssistantConfig turns the assistant on. Empty APIKey = off.
type AssistantConfig struct {
	APIKey string
	Model  string
	// BaseURL overrides the API address (tests, a proxy).
	BaseURL string
}

func (c AssistantConfig) enabled() bool { return c.APIKey != "" }

// assistantMaxRounds bounds the tool loop of one answer.
const assistantMaxRounds = 12

// assistantMaxTurns bounds how much chat history one request may carry.
const assistantMaxTurns = 40

type AssistantHandler struct {
	cfg    AssistantConfig
	client anthropic.Client
	tools  mcpTools
}

func NewAssistantHandler(cfg AssistantConfig, api func() http.Handler) *AssistantHandler {
	if cfg.Model == "" {
		cfg.Model = "claude-opus-5-5"
	}
	opts := []option.RequestOption{option.WithAPIKey(cfg.APIKey)}
	if cfg.BaseURL != "" {
		opts = append(opts, option.WithBaseURL(cfg.BaseURL))
	}
	return &AssistantHandler{cfg: cfg, client: anthropic.NewClient(opts...), tools: mcpTools{api: api}}
}

// Status handles GET /api/assistant: whether the chat is available.
func (h *AssistantHandler) Status(w http.ResponseWriter, _ *http.Request) {
	out := map[string]any{"enabled": h.cfg.enabled()}
	if h.cfg.enabled() {
		out["model"] = h.cfg.Model
	}
	writeJSON(w, http.StatusOK, out)
}

type chatTurn struct {
	Role string `json:"role"`
	Text string `json:"text"`
}

type assistantStep struct {
	Tool  string          `json:"tool"`
	Input json.RawMessage `json:"input"`
	Error bool            `json:"error"`
}

// Chat handles POST /api/projects/{p}/assistant: {messages: [{role, text}]},
// user and assistant turns alternating, ending with the user's question.
// Answers {reply, steps}: the text, and each tool it used.
func (h *AssistantHandler) Chat(w http.ResponseWriter, r *http.Request) {
	if !h.cfg.enabled() {
		http.Error(w, "the assistant is not set up on this install", http.StatusNotFound)
		return
	}
	project, _ := ProjectFromContext(r.Context())
	if !aiAllowed(project.AISettings) {
		http.Error(w, "this project's admins keep AI assistants out of it", http.StatusForbidden)
		return
	}
	var body struct {
		Messages []chatTurn `json:"messages"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10)).Decode(&body); err != nil {
		http.Error(w, "body must be {messages: [{role, text}]}", http.StatusBadRequest)
		return
	}
	messages, err := chatHistory(body.Messages)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Minute)
	defer cancel()
	// The tools act with the caller's own credentials.
	ctx = context.WithValue(ctx, mcpCtxKey{}, callerCreds(r))

	tools := h.tools.tools()
	params := anthropic.BetaMessageNewParams{
		Model:     anthropic.Model(h.cfg.Model),
		MaxTokens: 16000,
		System: []anthropic.BetaTextBlockParam{{
			Text: assistantSystem(project.Slug, project.Name, string(RoleFromContext(r.Context()))),
		}},
		Tools:        betaTools(tools),
		Messages:     messages,
		OutputConfig: anthropic.BetaOutputConfigParam{Effort: anthropic.BetaOutputConfigEffortMedium},
		// A refused request is re-served by a fallback model in the same call.
		Fallbacks: anthropic.BetaFallbacksParamOfDefault(),
		Betas:     []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
	}

	steps := []assistantStep{}
	for round := 0; ; round++ {
		resp, err := h.client.Beta.Messages.New(ctx, params)
		if err != nil {
			var apiErr *anthropic.Error
			if errors.As(err, &apiErr) {
				http.Error(w, fmt.Sprintf("the model could not answer (%d)", apiErr.StatusCode), http.StatusBadGateway)
			} else {
				http.Error(w, "the model could not be reached", http.StatusBadGateway)
			}
			return
		}
		params.Messages = append(params.Messages, resp.ToParam())

		var text []string
		results := []anthropic.BetaContentBlockParamUnion{}
		for _, block := range resp.Content {
			switch b := block.AsAny().(type) {
			case anthropic.BetaTextBlock:
				text = append(text, b.Text)
			case anthropic.BetaToolUseBlock:
				input := json.RawMessage(b.JSON.Input.Raw())
				out, isErr := runTool(ctx, tools, b.Name, input, project.Slug)
				steps = append(steps, assistantStep{Tool: b.Name, Input: input, Error: isErr})
				results = append(results, anthropic.NewBetaToolResultBlock(b.ID, out, isErr))
			}
		}

		switch {
		case resp.StopReason == anthropic.BetaStopReasonRefusal:
			writeJSON(w, http.StatusOK, map[string]any{"reply": "The model declined to answer that.", "steps": steps})
			return
		case resp.StopReason != anthropic.BetaStopReasonToolUse:
			reply := strings.TrimSpace(strings.Join(text, "\n\n"))
			if resp.StopReason == anthropic.BetaStopReasonMaxTokens {
				reply += "\n\n(The answer was cut off: it ran too long.)"
			}
			writeJSON(w, http.StatusOK, map[string]any{"reply": reply, "steps": steps})
			return
		case round+1 >= assistantMaxRounds:
			writeJSON(w, http.StatusOK, map[string]any{
				"reply": "I stopped after too many steps without an answer. Try a narrower question.", "steps": steps,
			})
			return
		}
		params.Messages = append(params.Messages, anthropic.NewBetaUserMessage(results...))
	}
}

// chatHistory checks the turns and converts them for the API.
func chatHistory(turns []chatTurn) ([]anthropic.BetaMessageParam, error) {
	if len(turns) == 0 || len(turns) > assistantMaxTurns {
		return nil, fmt.Errorf("send 1 to %d messages", assistantMaxTurns)
	}
	out := make([]anthropic.BetaMessageParam, 0, len(turns))
	for i, t := range turns {
		want := "user"
		if i%2 == 1 {
			want = "assistant"
		}
		if t.Role != want || strings.TrimSpace(t.Text) == "" {
			return nil, errors.New("messages must alternate user and assistant, start and end with the user, and not be empty")
		}
		block := anthropic.NewBetaTextBlock(t.Text)
		if want == "user" {
			out = append(out, anthropic.NewBetaUserMessage(block))
		} else {
			out = append(out, anthropic.BetaMessageParam{OfAssistant: &anthropic.BetaAssistantMessageParam{Content: []anthropic.BetaContentBlockParamUnion{block}}})
		}
	}
	if len(turns)%2 == 0 {
		return nil, errors.New("the last message must be the user's")
	}
	return out, nil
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
		"or a pipeline would help, propose it with propose_change and say that a person can apply it on the " +
		"project's Suggestions screen. Keep answers short and plain."
}

// betaTools offers the MCP tools to the model.
func betaTools(tools []mcp.Tool) []anthropic.BetaToolUnionParam {
	out := make([]anthropic.BetaToolUnionParam, 0, len(tools))
	for _, t := range tools {
		var schema struct {
			Properties map[string]any `json:"properties"`
			Required   []string       `json:"required"`
		}
		_ = json.Unmarshal(t.InputSchema, &schema)
		out = append(out, anthropic.BetaToolUnionParam{OfTool: &anthropic.BetaToolParam{
			Name:        t.Name,
			Description: anthropic.String(t.Description),
			InputSchema: anthropic.BetaToolInputSchemaParam{Properties: schema.Properties, Required: schema.Required},
		}})
	}
	return out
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
