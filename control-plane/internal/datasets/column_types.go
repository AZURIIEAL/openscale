package datasets

import (
	"fmt"
	"slices"
	"strings"
)

// ColumnTypes are the types a column can be given instead of its inferred
// one. Mirrors COLUMN_TYPES in libs/openscale/openscale/ingest.py.
var ColumnTypes = []string{"VARCHAR", "BIGINT", "DOUBLE", "BOOLEAN", "DATE", "TIMESTAMP"}

// maxColumnTypes bounds one dataset's list.
const maxColumnTypes = 2000

// CheckColumnTypes validates chosen types (column name -> type) and returns
// them, never nil. known lists the dataset's columns; nil skips that check
// (a project file, whose data isn't fetched yet).
func CheckColumnTypes(types map[string]string, known []Column) (map[string]string, error) {
	if len(types) > maxColumnTypes {
		return nil, fmt.Errorf("%w: at most %d column types", ErrInvalid, maxColumnTypes)
	}
	out := make(map[string]string, len(types))
	for name, to := range types {
		if name == "" {
			return nil, fmt.Errorf("%w: a column type needs a column name", ErrInvalid)
		}
		if !slices.Contains(ColumnTypes, to) {
			return nil, fmt.Errorf("%w: column %s: type must be one of %s", ErrInvalid, name, strings.Join(ColumnTypes, ", "))
		}
		if known != nil && !slices.ContainsFunc(known, func(c Column) bool { return c.Name == name }) {
			return nil, fmt.Errorf("%w: no column named %s", ErrInvalid, name)
		}
		out[name] = to
	}
	return out, nil
}
