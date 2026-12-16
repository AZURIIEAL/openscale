import { useState } from 'react';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import type { JobDefinition, PipelineStep } from '../domain/entities';
import { addDependency, stepIdError } from '../domain/graph';
import { RunJobForm } from './RunJobForm';

const inputClass = 'os-well rounded-lg px-2.5 py-1.5 text-[12.5px]';
const inputStyle = { background: 'transparent', border: 'none', color: 'var(--text-body)', outline: 'none' } as const;
const labelClass = 'os-font-mono text-[10.5px] uppercase tracking-[0.08em]';

interface StepPanelProps {
  step: PipelineStep;
  steps: PipelineStep[];
  jobs: JobDefinition[];
  /** Datasets other steps write, offered in dataset fields. */
  otherOutputs: string[];
  onRename: (to: string) => void;
  onChangeType: (jobType: string) => void;
  onChangeParams: (params: Record<string, unknown>) => void;
  onToggleDependency: (from: string, on: boolean) => void;
  onRemove: () => void;
}

/** Everything about one step: its name, job, params and what it waits for. */
export function StepPanel({ step, steps, jobs, otherOutputs, onRename, onChangeType, onChangeParams, onToggleDependency, onRemove }: StepPanelProps) {
  const [name, setName] = useState(step.id);
  const nameError = name === step.id ? null : stepIdError(steps, step.id, name);
  const job = jobs.find((j) => j.type === step.jobType);
  const others = steps.filter((s) => s.id !== step.id);

  return (
    <aside className="flex min-w-0 flex-col gap-4" aria-label={`Step ${step.id}`}>
      <label className="flex flex-col gap-1">
        <span className={labelClass} style={{ color: 'var(--text-subtle)' }}>
          Step name
        </span>
        <input
          className={`${inputClass} os-font-mono`}
          style={inputStyle}
          autoCapitalize="off"
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value)}
          // Renamed on leaving the field: the panel follows the new name.
          onBlur={() => {
            if (name !== step.id && !nameError) onRename(name);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        {nameError && (
          <span className="os-font-mono text-[11px]" style={{ color: 'var(--danger)' }}>
            {nameError}
          </span>
        )}
      </label>

      <label className="flex flex-col gap-1">
        <span className={labelClass} style={{ color: 'var(--text-subtle)' }}>
          Job
        </span>
        <select className={inputClass} style={inputStyle} value={step.jobType} onChange={(e) => onChangeType(e.target.value)}>
          {!job && <option value={step.jobType}>{step.jobType}</option>}
          {jobs.map((j) => (
            <option key={j.type} value={j.type}>
              {j.label}
            </option>
          ))}
        </select>
        {job?.description && (
          <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            {job.description}
          </span>
        )}
      </label>

      {job && job.paramsSchema.length > 0 && (
        <div className="min-w-0">
          <RunJobForm
            key={`${step.id}:${step.jobType}`}
            schema={job.paramsSchema}
            initial={step.params}
            pending={false}
            inPipeline={{ otherOutputs }}
            onChange={onChangeParams}
          />
        </div>
      )}

      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className={labelClass} style={{ color: 'var(--text-subtle)', marginBottom: 4 }}>
          Runs after
        </legend>
        {others.length === 0 && (
          <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Add another step to chain them.
          </span>
        )}
        {others.map((o) => {
          const on = step.dependsOn.includes(o.id);
          const blocked = !on && !addDependency(steps, o.id, step.id).ok;
          return (
            <label key={o.id} className="os-font-mono flex items-center gap-2 text-[12.5px]" style={{ color: blocked ? 'var(--text-subtle)' : 'var(--text-body)' }}>
              <input type="checkbox" checked={on} disabled={blocked} onChange={(e) => onToggleDependency(o.id, e.target.checked)} />
              {o.id}
              {blocked && <span className="text-[11px]">(runs after this one)</span>}
            </label>
          );
        })}
      </fieldset>

      <div>
        <ActionButton danger onClick={onRemove}>
          Remove step
        </ActionButton>
      </div>
    </aside>
  );
}
