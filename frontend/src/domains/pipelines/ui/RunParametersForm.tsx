import { useState } from 'react';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import { RunButton } from '@/shared/design-system/RunButton';
import type { PipelineParameter } from '../domain/entities';

interface RunParametersFormProps {
  parameters: PipelineParameter[];
  pending: boolean;
  /** Only the values changed from their defaults are sent. */
  onSubmit: (values: Record<string, string>) => void;
  onCancel: () => void;
}

/** Asks for a pipeline's parameters before a run, starting from the defaults. */
export function RunParametersForm({ parameters, pending, onSubmit, onCancel }: RunParametersFormProps) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(parameters.map((p) => [p.name, p.default])));
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(Object.fromEntries(parameters.filter((p) => values[p.name] !== p.default).map((p) => [p.name, values[p.name]])));
      }}
    >
      <div className="form-grid">
        {parameters.map((p, i) => (
          <Field key={p.name} label={p.name} hint={p.description}>
            <input
              className="os-field os-font-mono w-full"
              spellCheck={false}
              autoFocus={i === 0}
              value={values[p.name] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
            />
          </Field>
        ))}
      </div>
      <div className="flex gap-2">
        <RunButton type="submit" disabled={pending}>
          {pending ? 'Starting…' : 'Run pipeline'}
        </RunButton>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
