package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"

	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
)

func newClaudeProvider(cfg ProviderConfig) provider {
	if cfg.Model == "" {
		cfg.Model = "claude-opus-5-5"
	}
	opts := []option.RequestOption{option.WithAPIKey(cfg.APIKey)}
	if cfg.BaseURL != "" {
		opts = append(opts, option.WithBaseURL(cfg.BaseURL))
	}
	client := anthropic.NewClient(opts...)
	return provider{ID: "claude", Name: "Claude", Model: cfg.Model, start: func(system string, tools []mcp.Tool, turns []chatTurn) modelChat {
		return &claudeChat{client: client, params: anthropic.BetaMessageNewParams{
			Model:        anthropic.Model(cfg.Model),
			MaxTokens:    16000,
			System:       []anthropic.BetaTextBlockParam{{Text: system}},
			Tools:        betaTools(tools),
			Messages:     claudeMessages(turns),
			OutputConfig: anthropic.BetaOutputConfigParam{Effort: anthropic.BetaOutputConfigEffortMedium},
			// A refused request is re-served by a fallback model in the same call.
			Fallbacks: anthropic.BetaFallbacksParamOfDefault(),
			Betas:     []anthropic.AnthropicBeta{anthropic.AnthropicBetaServerSideFallback2026_07_01},
		}}
	}}
}

type claudeChat struct {
	client anthropic.Client
	params anthropic.BetaMessageNewParams
}

func (c *claudeChat) next(ctx context.Context, results []toolResult) (modelReply, error) {
	if len(results) > 0 {
		blocks := make([]anthropic.BetaContentBlockParamUnion, 0, len(results))
		for _, r := range results {
			blocks = append(blocks, anthropic.NewBetaToolResultBlock(r.ID, r.Text, r.Error))
		}
		c.params.Messages = append(c.params.Messages, anthropic.NewBetaUserMessage(blocks...))
	}
	resp, err := c.client.Beta.Messages.New(ctx, c.params)
	if err != nil {
		var apiErr *anthropic.Error
		if errors.As(err, &apiErr) {
			return modelReply{}, fmt.Errorf("the model could not answer (%d)", apiErr.StatusCode)
		}
		return modelReply{}, errors.New("the model could not be reached")
	}
	c.params.Messages = append(c.params.Messages, resp.ToParam())

	reply := modelReply{
		Refused: resp.StopReason == anthropic.BetaStopReasonRefusal,
		CutOff:  resp.StopReason == anthropic.BetaStopReasonMaxTokens,
	}
	var text []string
	for _, block := range resp.Content {
		switch b := block.AsAny().(type) {
		case anthropic.BetaTextBlock:
			text = append(text, b.Text)
		case anthropic.BetaToolUseBlock:
			// A call cut off halfway must not run.
			if resp.StopReason == anthropic.BetaStopReasonToolUse {
				reply.Calls = append(reply.Calls, toolCall{ID: b.ID, Name: b.Name, Input: json.RawMessage(b.JSON.Input.Raw())})
			}
		}
	}
	reply.Text = strings.Join(text, "\n\n")
	return reply, nil
}

func claudeMessages(turns []chatTurn) []anthropic.BetaMessageParam {
	out := make([]anthropic.BetaMessageParam, 0, len(turns))
	for _, t := range turns {
		block := anthropic.NewBetaTextBlock(t.Text)
		if t.Role == "user" {
			out = append(out, anthropic.NewBetaUserMessage(block))
		} else {
			out = append(out, anthropic.BetaMessageParam{OfAssistant: &anthropic.BetaAssistantMessageParam{Content: []anthropic.BetaContentBlockParamUnion{block}}})
		}
	}
	return out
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
