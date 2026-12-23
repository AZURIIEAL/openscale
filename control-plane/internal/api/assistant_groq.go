package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
)

// Groq speaks the OpenAI chat completions format. Its smaller plans allow a
// few thousand tokens a minute, which one answer with several tool calls can
// use up, so a short wait and trimming long results are part of normal use.

const (
	groqBaseURL = "https://api.groq.com/openai/v1"
	groqModel   = "openai/gpt-oss-120b"
	// groqMaxTokens bounds one reply. Groq counts it against the limit.
	groqMaxTokens = 4096
	// groqMaxWait is the longest wait for a rate limit that someone looking
	// at the chat is made to sit through.
	groqMaxWait = 65 * time.Second
	// groqMaxTries bounds the requests behind one reply.
	groqMaxTries = 8
	// groqMinCut: tool results shorter than this are never cut.
	groqMinCut = 1000
	groqCut    = "\n…(cut to fit)"
)

type groqRequest struct {
	Model               string        `json:"model"`
	Messages            []groqMessage `json:"messages"`
	Tools               []groqTool    `json:"tools,omitempty"`
	MaxCompletionTokens int           `json:"max_completion_tokens"`
}

type groqMessage struct {
	Role       string         `json:"role"`
	Content    string         `json:"content"`
	ToolCalls  []groqToolCall `json:"tool_calls,omitempty"`
	ToolCallID string         `json:"tool_call_id,omitempty"`
}

type groqToolCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type groqTool struct {
	Type     string       `json:"type"`
	Function groqFunction `json:"function"`
}

type groqFunction struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}

type groqResponse struct {
	Choices []struct {
		FinishReason string      `json:"finish_reason"`
		Message      groqMessage `json:"message"`
	} `json:"choices"`
}

func newGroqProvider(cfg ProviderConfig) provider {
	if cfg.Model == "" {
		cfg.Model = groqModel
	}
	if cfg.BaseURL == "" {
		cfg.BaseURL = groqBaseURL
	}
	return provider{ID: "groq", Name: "Groq", Model: cfg.Model, start: func(system string, tools []mcp.Tool, turns []chatTurn) modelChat {
		req := groqRequest{Model: cfg.Model, MaxCompletionTokens: groqMaxTokens, Messages: []groqMessage{{Role: "system", Content: system}}}
		for _, t := range turns {
			req.Messages = append(req.Messages, groqMessage{Role: t.Role, Content: t.Text})
		}
		for _, t := range tools {
			req.Tools = append(req.Tools, groqTool{Type: "function", Function: groqFunction{Name: t.Name, Description: t.Description, Parameters: t.InputSchema}})
		}
		return &groqChat{cfg: cfg, req: req}
	}}
}

type groqChat struct {
	cfg ProviderConfig
	req groqRequest
}

func (c *groqChat) next(ctx context.Context, results []toolResult) (modelReply, error) {
	for _, r := range results {
		c.req.Messages = append(c.req.Messages, groqMessage{Role: "tool", ToolCallID: r.ID, Content: r.Text})
	}
	resp, err := c.send(ctx)
	if err != nil {
		return modelReply{}, err
	}
	if len(resp.Choices) == 0 {
		return modelReply{}, errors.New("Groq sent an empty answer; ask again")
	}
	choice := resp.Choices[0]
	msg := choice.Message
	msg.Role = "assistant"
	reply := modelReply{Text: msg.Content, CutOff: choice.FinishReason == "length", Refused: choice.FinishReason == "content_filter"}
	if reply.CutOff {
		msg.ToolCalls = nil // a call cut off halfway must not run
	}
	for _, t := range msg.ToolCalls {
		input := json.RawMessage(t.Function.Arguments)
		if !json.Valid(input) {
			input = json.RawMessage(`{}`)
		}
		reply.Calls = append(reply.Calls, toolCall{ID: t.ID, Name: t.Function.Name, Input: input})
	}
	c.req.Messages = append(c.req.Messages, msg)
	return reply, nil
}

// send posts the conversation, and again after what another try can fix.
func (c *groqChat) send(ctx context.Context) (groqResponse, error) {
	var out groqResponse
	for try := 1; ; try++ {
		status, header, body, err := c.post(ctx)
		if err != nil {
			return out, errors.New("Groq could not be reached")
		}
		last := try == groqMaxTries
		switch {
		case status == http.StatusOK:
			if json.Unmarshal(body, &out) != nil {
				return out, errors.New("Groq sent an answer that can't be read")
			}
			return out, nil
		case status == http.StatusTooManyRequests:
			wait := retryAfter(header)
			if last || wait > groqMaxWait {
				return out, fmt.Errorf("Groq's usage limit for this key is reached; try again in %s", roughly(wait))
			}
			select {
			case <-ctx.Done():
				return out, errors.New("Groq's usage limit kept this answer waiting too long; try again in a minute")
			case <-time.After(wait):
			}
		case status == http.StatusRequestEntityTooLarge:
			if last || !c.cutLongestResult() {
				return out, errors.New("this conversation is too long for this Groq key's limit; start a new conversation or ask something narrower")
			}
		case status == http.StatusBadRequest && bytes.Contains(body, []byte("tool_use_failed")) && try < 3:
			// The model wrote a tool call that isn't valid; it rarely does twice.
		case status == http.StatusUnauthorized || status == http.StatusForbidden:
			return out, errors.New("Groq did not accept this install's API key")
		default:
			return out, fmt.Errorf("Groq could not answer (%d)", status)
		}
	}
}

func (c *groqChat) post(ctx context.Context) (int, http.Header, []byte, error) {
	raw, err := json.Marshal(c.req)
	if err != nil {
		return 0, nil, nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.cfg.BaseURL, "/")+"/chat/completions", bytes.NewReader(raw))
	if err != nil {
		return 0, nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.cfg.APIKey)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp.StatusCode, resp.Header, body, err
}

// cutLongestResult halves the longest tool result, and says so in it. False
// when there is none worth cutting.
func (c *groqChat) cutLongestResult() bool {
	longest := -1
	for i, m := range c.req.Messages {
		if m.Role == "tool" && len(m.Content) > groqMinCut && (longest < 0 || len(m.Content) > len(c.req.Messages[longest].Content)) {
			longest = i
		}
	}
	if longest < 0 {
		return false
	}
	text := strings.TrimSuffix(c.req.Messages[longest].Content, groqCut)
	end := len(text) / 2
	for end > 0 && !utf8.RuneStart(text[end]) {
		end--
	}
	c.req.Messages[longest].Content = text[:end] + groqCut
	return true
}

// retryAfter is how long Groq asks to wait, in (fractional) seconds.
func retryAfter(h http.Header) time.Duration {
	s, err := strconv.ParseFloat(h.Get("Retry-After"), 64)
	if err != nil || s < 0 {
		return 5 * time.Second
	}
	return time.Duration(s * float64(time.Second))
}

func roughly(d time.Duration) string {
	if d <= time.Minute {
		return "a minute"
	}
	return fmt.Sprintf("%d minutes", int(math.Ceil(d.Minutes())))
}
