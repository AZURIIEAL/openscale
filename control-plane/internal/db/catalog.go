package db

// CatalogColumn and CatalogTable describe the SQL editor's schema browser:
// one entry per dataset view the query engine attaches.
type CatalogColumn struct {
	Name string `json:"name"`
	Type string `json:"type"`
}

type CatalogTable struct {
	Schema  string          `json:"schema"`
	Table   string          `json:"table"`
	Columns []CatalogColumn `json:"columns"`
}
