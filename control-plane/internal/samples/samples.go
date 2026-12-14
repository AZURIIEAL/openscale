// Package samples is the catalog of ready-made projects shipped in the
// repository's samples/ directory: one folder per sample, each holding a
// project file (internal/bundle). New projects can start from one, and the
// demo install is built from them.
package samples

import (
	"errors"
	"fmt"
	"io/fs"
	"path"
	"sort"

	"github.com/AZURIIEAL/openscale/control-plane/internal/bundle"
)

// ErrUnknown is returned by Find for a key no sample has.
var ErrUnknown = errors.New("unknown sample")

// Sample is one shipped project file.
type Sample struct {
	// Key is the sample's folder name, e.g. "nyc_taxi".
	Key         string        `json:"key"`
	Name        string        `json:"name"`
	Description string        `json:"description"`
	Datasets    int           `json:"datasets"`
	Pipelines   int           `json:"pipelines"`
	Queries     int           `json:"queries"`
	Bundle      bundle.Bundle `json:"-"`
}

// Load reads every <key>/project.json in fsys, sorted by key. A sample
// that doesn't parse is an error: it is shipped code, not user input.
func Load(fsys fs.FS) ([]Sample, error) {
	paths, err := fs.Glob(fsys, "*/project.json")
	if err != nil {
		return nil, err
	}
	sort.Strings(paths)
	out := make([]Sample, 0, len(paths))
	for _, p := range paths {
		raw, err := fs.ReadFile(fsys, p)
		if err != nil {
			return nil, fmt.Errorf("samples: %s: %w", p, err)
		}
		b, err := bundle.Parse(raw)
		if err != nil {
			return nil, fmt.Errorf("samples: %s: %w", p, err)
		}
		out = append(out, Sample{
			Key:         path.Dir(p),
			Name:        b.Project.Name,
			Description: b.Project.Description,
			Datasets:    len(b.Datasets),
			Pipelines:   len(b.Pipelines),
			Queries:     len(b.Queries),
			Bundle:      b,
		})
	}
	return out, nil
}

// Find returns the sample with key.
func Find(list []Sample, key string) (Sample, error) {
	for _, s := range list {
		if s.Key == key {
			return s, nil
		}
	}
	return Sample{}, fmt.Errorf("%w %q", ErrUnknown, key)
}

// Keys lists the samples' keys.
func Keys(list []Sample) []string {
	out := make([]string, len(list))
	for i, s := range list {
		out[i] = s.Key
	}
	return out
}
