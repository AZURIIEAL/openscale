package api

import (
	"regexp"
	"slices"
	"strings"
)

// assistantMaxNext is how many next steps an answer may offer.
const assistantMaxNext = 3

// nextLine is one offered step: "NEXT: ...", however the model dressed it up.
var nextLine = regexp.MustCompile(`(?i)^[\s>*_\-\d.)]*NEXT\s*:[\s*_]*(.+)$`)

// personOnly are steps the assistant has no tool for: deciding a proposal and
// running a pipeline. Models offer them however they are told; a button that
// can't do what it says is worse than none.
var personOnly = regexp.MustCompile(`(?i)\b(apply|approve|dismiss)\b|^(re-?run|run|start|trigger|execute|launch)\b.*\bpipeline\b`)

// splitNext takes the next steps off the end of an answer. Only the last
// lines count, so the word inside the answer or its code stays put.
func splitNext(text string) (string, []string) {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	next := []string{}
	end := len(lines)
	for ; end > 0; end-- {
		line := strings.TrimSpace(lines[end-1])
		if line == "" {
			continue
		}
		m := nextLine.FindStringSubmatch(line)
		if m == nil {
			break
		}
		step := strings.TrimSpace(strings.NewReplacer("**", "", "`", "").Replace(m[1]))
		if step != "" && !personOnly.MatchString(step) && len([]rune(step)) <= 200 && !slices.Contains(next, step) {
			next = append(next, step)
		}
	}
	slices.Reverse(next)
	return strings.TrimSpace(strings.Join(lines[:end], "\n")), next[:min(len(next), assistantMaxNext)]
}
