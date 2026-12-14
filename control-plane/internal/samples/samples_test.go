package samples

import (
	"errors"
	"os"
	"testing"
	"testing/fstest"
)

const tiny = `{"format":"openscale/project@1","project":{"slug":"tiny","name":"Tiny","description":"A tiny sample."},
"datasets":[{"name":"t","url":"https://example.com/t.csv"}],"pipelines":[]}`

func TestLoadReadsEveryProjectFile(t *testing.T) {
	fsys := fstest.MapFS{
		"zeta/project.json":  {Data: []byte(tiny)},
		"alpha/project.json": {Data: []byte(tiny)},
		"README.md":          {Data: []byte("not a sample")},
		"empty/notes.txt":    {Data: []byte("no project file")},
	}
	list, err := Load(fsys)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 || list[0].Key != "alpha" || list[1].Key != "zeta" {
		t.Fatalf("keys = %+v", list)
	}
	s := list[0]
	if s.Name != "Tiny" || s.Description != "A tiny sample." || s.Datasets != 1 || s.Bundle.Project.Slug != "tiny" {
		t.Errorf("sample = %+v", s)
	}
}

func TestLoadRejectsABrokenSample(t *testing.T) {
	_, err := Load(fstest.MapFS{"bad/project.json": {Data: []byte(`{"format":"nope"}`)}})
	if err == nil {
		t.Fatal("want an error naming the broken sample")
	}
}

func TestFind(t *testing.T) {
	list, _ := Load(fstest.MapFS{"alpha/project.json": {Data: []byte(tiny)}})
	if _, err := Find(list, "alpha"); err != nil {
		t.Error(err)
	}
	if _, err := Find(list, "nope"); !errors.Is(err, ErrUnknown) {
		t.Errorf("unknown key: %v", err)
	}
}

// The samples shipped in the repository load.
func TestShippedSamples(t *testing.T) {
	list, err := Load(os.DirFS("../../../samples"))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{"nyc_taxi": true, "world_emissions": true, "gapminder": true, "penguins": true}
	for _, s := range list {
		delete(want, s.Key)
	}
	if len(want) > 0 {
		t.Errorf("missing samples: %v", want)
	}
}
