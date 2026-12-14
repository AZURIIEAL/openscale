import type { CatalogTable, QueryError, QueryResult } from '../domain/entities';

/** Where a query runs: the project's datasets, through the DuckDB query
 * engine behind /api/projects/{p}/query. */
export interface QueryTarget {
  projectSlug: string;
}

/**
 * Port: the SQL Editor's two reads -- run a query, and fetch the schema
 * browser's catalog. infrastructure/ provides mock and http implementations.
 */
export interface QueryGateway {
  runQuery(target: QueryTarget, sql: string): Promise<QueryResult | QueryError>;
  fetchCatalog(target: QueryTarget): Promise<CatalogTable[]>;
}
