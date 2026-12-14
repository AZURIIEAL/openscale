import { DatasetsPanel } from '@/domains/datasets/ui/DatasetsPanel';

/** Data Catalog: the project's datasets (upload, fetch, schema, preview,
 * profile, rules). */
export function DataCatalogScreen() {
  return (
    <div className="flex flex-col gap-5">
      <DatasetsPanel />
    </div>
  );
}
