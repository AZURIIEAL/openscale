import { useState } from 'react';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import type { JobDefinition, PipelineStep } from '../domain/entities';
import { addDependency, stepIdError } from '../domain/graph';
import { RunJobForm } from './RunJobForm';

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
    <aside className="flex min-w-0 flex-col gap-5" aria-label={`Step ${step.id}`}>
      <Field label="Step name" error={nameError}>
        <input
          className="os-field os-font-mono w-full"
          aria-invalid={nameError !== null}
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
      </Field>

      <Field label="Job" hint={job?.description}>
        <select className="os-field w-full" value={step.jobType} onChange={(e) => onChangeType(e.target.value)}>
          {!job && <option value={step.jobType}>{step.jobType}</option>}
          {jobs.map((j) => (
            <option key={j.type} value={j.type}>
              {j.label}
            </option>
          ))}
        </select>
      </Field>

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

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="os-label mb-1.5">Runs after</legend>
        {others.length === 0 && (
          <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Add another step to chain them.
          </span>
        )}
        {others.map((o) => {
          const on = step.dependsOn.includes(o.id);
          const blocked = !on && !addDependency(steps, o.id, step.id).ok;
          return (
            <label key={o.id} className="flex items-center gap-2 text-[13px]" style={{ color: blocked ? 'var(--text-subtle)' : 'var(--text-body)' }}>
              <input type="checkbox" checked={on} disabled={blocked} onChange={(e) => onToggleDependency(o.id, e.target.checked)} />
              <span className="os-font-mono">{o.id}</span>
              {blocked && <span className="text-[12px]">runs after this one</span>}
            </label>
          );
        })}
      </fieldset>

      <div>
        <Button size="sm" danger onClick={onRemove}>
          Remove step
        </Button>
      </div>
    </aside>
  );
}
