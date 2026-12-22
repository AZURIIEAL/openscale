package datasets

import (
	"errors"
	"testing"
)

func TestCheckColumnTypes(t *testing.T) {
	cols := []Column{{Name: "zip", Type: "BIGINT"}, {Name: "Paid On", Type: "VARCHAR"}}
	got, err := CheckColumnTypes(map[string]string{"zip": "VARCHAR", "Paid On": "DATE"}, cols)
	if err != nil || len(got) != 2 {
		t.Fatal(got, err)
	}
	if got, err := CheckColumnTypes(nil, cols); err != nil || got == nil {
		t.Fatalf("no types: %v %v", got, err)
	}
	if _, err := CheckColumnTypes(map[string]string{"later": "DATE"}, nil); err != nil {
		t.Fatalf("unknown columns are fine before the data is there: %v", err)
	}
	for _, bad := range []map[string]string{
		{"zip": "varchar"}, {"zip": ""}, {"zip": "INT); DROP TABLE x; --"}, {"ZIP": "VARCHAR"}, {"nope": "DATE"}, {"": "DATE"},
	} {
		if _, err := CheckColumnTypes(bad, cols); !errors.Is(err, ErrInvalid) {
			t.Errorf("%v: %v", bad, err)
		}
	}
}
