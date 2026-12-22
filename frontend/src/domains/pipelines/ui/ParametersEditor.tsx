import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import { IconButton } from '@/shared/design-system/IconButton';
import { Notice } from '@/shared/design-system/Notice';
import type { PipelineParameter } from '../domain/entities';
import { parameterErrors } from '../domain/graph';

const inputClass = 'os-field w-full';

interface ParametersEditorProps {
  parameters: PipelineParameter[];
  onChange: (next: PipelineParameter[]) => void;
}

/** A pipeline's parameters: values a run can set, used in any step as
 * {{params.<name>}}. Scheduled runs use the defaults. */
export function ParametersEditor({ parameters, onChange }: ParametersEditorProps) {
  const errors = parameterErrors(parameters);
  const set = (i: number, patch: Partial<PipelineParameter>) => onChange(parameters.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <section className="flex flex-col gap-3" aria-label="Parameters">
      <div>
        <h3 className="os-label m-0" style={{ color: 'var(--text-heading)' }}>
          Parameters
        </h3>
        <p className="m-0 mt-0.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
          {parameters.length === 0 ? (
            <>
              Values each run can set. Use them in any step as <code className="os-font-mono">{'{{params.name}}'}</code>;{' '}
              <code className="os-font-mono">{'{{run.date}}'}</code> is the run’s date.
            </>
          ) : (
            <>
              Use as <code className="os-font-mono">{`{{params.${parameters[0].name || 'name'}}}`}</code>. Scheduled runs use the defaults.
            </>
          )}
        </p>
      </div>
      {parameters.map((p, i) => (
        <div key={i} className="flex flex-wrap items-end gap-3">
          <Field label="Name" className="basis-40">
            <input className={`${inputClass} os-font-mono`} autoCapitalize="off" spellCheck={false} value={p.name} onChange={(e) => set(i, { name: e.target.value })} />
          </Field>
          <Field label="Default" className="basis-40">
            <input className={`${inputClass} os-font-mono`} spellCheck={false} value={p.default} onChange={(e) => set(i, { default: e.target.value })} />
          </Field>
          <Field label="What it’s for (optional)" className="grow basis-52">
            <input className={inputClass} value={p.description ?? ''} onChange={(e) => set(i, { description: e.target.value })} />
          </Field>
          <IconButton variant="crit" label={`Remove parameter ${p.name || i + 1}`} onClick={() => onChange(parameters.filter((_, j) => j !== i))}>
            <Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
          {errors[i] && (
            <div className="w-full">
              <Notice>{errors[i]}</Notice>
            </div>
          )}
        </div>
      ))}
      <div>
        <Button size="sm" onClick={() => onChange([...parameters, { name: '', default: '' }])}>
          <Plus size={14} strokeWidth={1.75} aria-hidden="true" /> Add parameter
        </Button>
      </div>
    </section>
  );
}
