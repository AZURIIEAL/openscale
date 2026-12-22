import { useState } from 'react';
import { RunButton } from '@/shared/design-system/RunButton';
import type { PipelineParameter } from '../domain/entities';

const inputClass = 'os-field os-field-sm os-font-mono';
const labelClass = 'os-label';

interface RunParametersFormProps {
  parameters: PipelineParameter[];
  pending: boolean;
  /** Only the values changed from their defaults are sent. */
  onSubmit: (values: Record<string, string>) => void;
}

/** Asks for a pipeline's parameters before a run, starting from the defaults. */
export function RunParametersForm({ parameters, pending, onSubmit }: RunParametersFormProps) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(parameters.map((p) => [p.name, p.default])));
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(Object.fromEntries(parameters.filter((p) => values[p.name] !== p.default).map((p) => [p.name, values[p.name]])));
      }}
    >
      {parameters.map((p) => (
        <label key={p.name} className="flex flex-col gap-1" title={p.description}>
          <span className={labelClass} style={{ color: 'var(--text-subtle)' }}>
            {p.name}
          </span>
          <input
            className={inputClass}
            spellCheck={false}
            value={values[p.name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
          />
          {p.description && (
            <span className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
              {p.description}
            </span>
          )}
        </label>
      ))}
      <RunButton type="submit" disabled={pending}>
        {pending ? 'Starting…' : 'Run pipeline'}
      </RunButton>
    </form>
  );
}
