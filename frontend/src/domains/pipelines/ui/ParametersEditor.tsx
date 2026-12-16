import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import type { PipelineParameter } from '../domain/entities';
import { parameterErrors } from '../domain/graph';

const inputClass = 'os-well rounded-lg px-2.5 py-1.5 text-[12.5px]';
const inputStyle = { background: 'transparent', border: 'none', color: 'var(--text-body)', outline: 'none' } as const;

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
    <section className="flex flex-col gap-2" aria-label="Parameters">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="os-font-mono text-[10.5px] uppercase tracking-[0.08em]" style={{ color: 'var(--text-subtle)' }}>
          Parameters
        </span>
        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          {parameters.length === 0 ? (
            <>
              Values each run can set. Use them in any step as <span className="os-font-mono">{'{{params.name}}'}</span>; <span className="os-font-mono">{'{{run.date}}'}</span> is
              the run's date.
            </>
          ) : (
            <>
              Use as <span className="os-font-mono">{`{{params.${parameters[0].name || 'name'}}}`}</span>. Scheduled runs use the defaults.
            </>
          )}
        </span>
      </div>
      {parameters.map((p, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          <input
            className={`${inputClass} os-font-mono`}
            style={{ ...inputStyle, width: '11rem' }}
            aria-label={`Parameter ${i + 1} name`}
            placeholder="name"
            autoCapitalize="off"
            spellCheck={false}
            value={p.name}
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <input
            className={`${inputClass} os-font-mono`}
            style={{ ...inputStyle, width: '11rem' }}
            aria-label={`Parameter ${i + 1} default`}
            placeholder="default"
            spellCheck={false}
            value={p.default}
            onChange={(e) => set(i, { default: e.target.value })}
          />
          <input
            className={inputClass}
            style={{ ...inputStyle, flex: 1, minWidth: '12rem' }}
            aria-label={`Parameter ${i + 1} description`}
            placeholder="What it's for (optional)"
            value={p.description ?? ''}
            onChange={(e) => set(i, { description: e.target.value })}
          />
          <ActionButton danger title="Remove parameter" label={`Remove parameter ${p.name || i + 1}`} onClick={() => onChange(parameters.filter((_, j) => j !== i))}>
            ✕
          </ActionButton>
          {errors[i] && (
            <span className="os-font-mono w-full text-[11px]" style={{ color: 'var(--danger)' }}>
              {errors[i]}
            </span>
          )}
        </div>
      ))}
      <div>
        <ActionButton onClick={() => onChange([...parameters, { name: '', default: '' }])}>+ Add parameter</ActionButton>
      </div>
    </section>
  );
}
