import { useState } from 'react';
import { useSavedQueries, useSaveQuery } from '../application/useSavedQueries';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import { Notice } from '@/shared/design-system/Notice';
import { CHART_LABELS } from '../domain/rules';
import type { ChartSpec, ChartType, SavedQuery } from '../domain/entities';

interface SaveQueryBarProps {
  sql: string;
  /** The last result's columns, offered for the chart's x and y. */
  columns: string[];
  /** The loaded saved query, if any: its name and chart prefill the bar. */
  initial?: SavedQuery;
  onSaved: (query: SavedQuery) => void;
}

/** Save the editor's SQL under a name, optionally as a dashboard tile.
 * Saving under a name another query has replaces that one, so it says so first. */
export function SaveQueryBar({ sql, columns, initial, onSaved }: SaveQueryBarProps) {
  const save = useSaveQuery();
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState<ChartType | ''>(initial?.chart?.type ?? '');
  const [x, setX] = useState(initial?.chart?.x ?? '');
  const [y, setY] = useState(initial?.chart?.y ?? '');
  const taken = useSavedQueries().data?.find((q) => q.name === name.trim() && q.id !== initial?.id);
  const options = [...new Set([...columns, x, y].filter(Boolean))];
  const chart: ChartSpec | undefined = type ? { type, x: type === 'number' ? undefined : x, y } : undefined;
  const ready = name.trim() && sql.trim() && (!type || (y && (type === 'number' || x)));

  const column = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      <select className="os-field" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Choose…</option>
        {options.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <form
      className="flex flex-col gap-3 px-5 pb-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) save.mutate({ name: name.trim(), sql: sql.trim(), chart }, { onSuccess: onSaved });
      }}
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Name" className="basis-52">
          <input
            className="os-field os-font-mono w-full"
            placeholder="query_name"
            spellCheck={false}
            autoCapitalize="off"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Chart on Dashboards">
          <select className="os-field" value={type} onChange={(e) => setType(e.target.value as ChartType | '')}>
            <option value="">No chart</option>
            {(Object.keys(CHART_LABELS) as ChartType[]).map((c) => (
              <option key={c} value={c}>
                {CHART_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        {type && type !== 'number' && column('Labels (x)', x, setX)}
        {type && column('Values (y)', y, setY)}
        <Button type="submit" disabled={!ready || save.isPending}>
          {save.isPending ? 'Saving…' : taken ? 'Replace query' : 'Save query'}
        </Button>
      </div>
      {taken && !save.isPending && (
        <Notice tone="warning">
          There is already a saved query called {taken.name}. Saving replaces its SQL{taken.chart ? ' and its chart on Dashboards' : ''}.
        </Notice>
      )}
      {type && options.length === 0 && <Notice tone="info">Run the query first: its columns are the choices for the chart.</Notice>}
      {save.isSuccess && !save.isPending && <Notice tone="success">Saved{chart ? '. The chart is on the Dashboards screen.' : '.'}</Notice>}
      {save.isError && <Notice>{apiErrorMessage(save.error)}</Notice>}
    </form>
  );
}
