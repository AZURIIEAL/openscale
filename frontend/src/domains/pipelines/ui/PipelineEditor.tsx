import { useState } from 'react';
import { Well } from '@/shared/design-system/Well';
import { useSession } from '@/shared/auth/useAuth';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { useSavePipeline } from '../application/usePipelines';
import type { JobDefinition, Pipeline, PipelineParameter, PipelineStep } from '../domain/entities';
import {
  addDependency,
  canvasHeight,
  newStepId,
  normalizeSteps,
  parameterErrors,
  pipelineOutputs,
  removeDependency,
  removeStep,
  renameStep,
  suggestedEdges,
  undeclaredReferences,
} from '../domain/graph';
import { codeStepsFor, initialParamValues, paramsFromValues } from '../domain/rules';
import { SCHEDULE_PRESETS, presetFor } from '../domain/schedule';
import { PipelineCanvas } from './PipelineCanvas';
import { ParametersEditor } from './ParametersEditor';
import { StepPanel } from './StepPanel';

const inputClass = 'os-well rounded-lg px-2.5 py-1.5 text-[12.5px]';
const inputStyle = { background: 'transparent', border: 'none', color: 'var(--text-body)', outline: 'none' } as const;

interface PipelineEditorProps {
  /** Absent for a new pipeline. */
  pipeline?: Pipeline;
  jobs: JobDefinition[];
  onDone: () => void;
}

/**
 * A pipeline as a graph. Steps are cards on a canvas; drag from a card's
 * right edge to another's left edge to make the second wait for the first,
 * or tick "Runs after" in the side panel. Steps with nothing between them
 * run side by side. The editor points out steps that read a dataset
 * another step writes but don't wait for it. The control-plane checks
 * everything again on save and names the first problem.
 */
export function PipelineEditor({ pipeline, jobs, onDone }: PipelineEditorProps) {
  const [name, setName] = useState(pipeline?.name ?? '');
  const [description, setDescription] = useState(pipeline?.description ?? '');
  const [steps, setSteps] = useState<PipelineStep[]>(() => normalizeSteps(pipeline?.steps ?? []));
  const [parameters, setParameters] = useState<PipelineParameter[]>(pipeline?.parameters ?? []);
  const [schedule, setSchedule] = useState(pipeline?.schedule ?? '');
  const [preset, setPreset] = useState(presetFor(pipeline?.schedule ?? ''));
  const [selected, setSelected] = useState<string | null>(null);
  const [edgeError, setEdgeError] = useState<string | null>(null);
  const save = useSavePipeline();
  const isInstanceAdmin = useSession().user.isInstanceAdmin;
  // Code steps run with whatever the notebook server can reach: only
  // instance admins add them (the control-plane refuses anyone else).
  const offered = (keep?: string) => jobs.filter((j) => !j.adminOnly || isInstanceAdmin || j.type === keep);
  const lockedSteps = isInstanceAdmin ? [] : codeStepsFor(steps, jobs);

  const schemaOf = (type: string) => jobs.find((j) => j.type === type)?.paramsSchema ?? [];
  const defaults = (type: string) => paramsFromValues(schemaOf(type), initialParamValues(schemaOf(type)));
  const update = (id: string, patch: Partial<PipelineStep>) => setSteps((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const connect = (from: string, to: string) => {
    const result = addDependency(steps, from, to);
    if (result.ok) {
      setSteps(result.steps);
      setEdgeError(null);
    } else {
      setEdgeError(result.reason);
    }
  };

  function addStep(jobType: string) {
    const id = newStepId(steps, jobType);
    // A new step runs after the selected one: adding steps one after
    // another builds a chain, and selecting an earlier step branches.
    setSteps((all) => [...all, { id, jobType, params: defaults(jobType), dependsOn: selected ? [selected] : [] }]);
    setSelected(id);
  }

  const suggestions = suggestedEdges(steps, schemaOf);
  const undeclared = undeclaredReferences(steps, parameters);
  const paramProblems = Object.keys(parameterErrors(parameters)).length > 0;
  const current = steps.find((s) => s.id === selected);

  function onSave() {
    const input = {
      name: name.trim(),
      description,
      steps,
      parameters: parameters.map((p) => ({ name: p.name.trim(), default: p.default, ...(p.description?.trim() ? { description: p.description.trim() } : {}) })),
      schedule: schedule.trim(),
    };
    save.mutate({ input, isNew: !pipeline }, { onSuccess: onDone });
  }

  return (
    <Well className="flex flex-col gap-4 px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className={`${inputClass} os-font-mono`}
          style={{ ...inputStyle, width: '14rem' }}
          aria-label="Pipeline name"
          placeholder="pipeline_name"
          autoCapitalize="off"
          spellCheck={false}
          disabled={!!pipeline}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className={inputClass}
          style={{ ...inputStyle, flex: 1, minWidth: '14rem' }}
          aria-label="Description"
          placeholder="Description (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          className={inputClass}
          style={{ ...inputStyle, minWidth: '14rem' }}
          aria-label="Schedule"
          value={preset}
          onChange={(e) => {
            setPreset(e.target.value);
            if (e.target.value !== 'custom') setSchedule(e.target.value);
          }}
        >
          {SCHEDULE_PRESETS.map((p) => (
            <option key={p.expr} value={p.expr}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom (cron, UTC)…</option>
        </select>
        {preset === 'custom' && (
          <input
            className={`${inputClass} os-font-mono`}
            style={{ ...inputStyle, width: '12rem' }}
            aria-label="Cron expression"
            placeholder="m h dom mon dow"
            spellCheck={false}
            value={schedule}
            onChange={(e) => setSchedule(e.target.value)}
          />
        )}
        {preset === 'custom' && (
          <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            e.g. <span className="os-font-mono">30 1 * * 1-5</span> = weekdays at 01:30 UTC
          </span>
        )}
      </div>

      <ParametersEditor parameters={parameters} onChange={setParameters} />

      <section className="flex flex-col gap-2" aria-label="Steps">
        <div className="flex flex-wrap items-center gap-2">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.08em]" style={{ color: 'var(--text-subtle)' }}>
            Steps
          </span>
          <select
            className={inputClass}
            style={{ ...inputStyle, minWidth: '13rem' }}
            aria-label="Add a step"
            value=""
            disabled={jobs.length === 0}
            onChange={(e) => e.target.value && addStep(e.target.value)}
          >
            <option value="">{selected ? `+ Add a step after ${selected}…` : '+ Add a step…'}</option>
            {offered().map((j) => (
              <option key={j.type} value={j.type}>
                {j.stage ? `${j.label} (${j.stage})` : j.label}
              </option>
            ))}
          </select>
          <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Drag from a step's right edge to another step to make it wait. Select an arrow and press Delete to remove it.
          </span>
        </div>

        {suggestions.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-lg px-3 py-2 text-[12.5px]" style={{ background: 'var(--warning-tint)', color: 'var(--text-body)' }}>
            {suggestions.map((s) => (
              <div key={`${s.from}->${s.to}`} className="flex flex-wrap items-center gap-2">
                <span className="flex-1">
                  <span className="os-font-mono">{s.to}</span> reads <span className="os-font-mono">{s.dataset}</span>, which{' '}
                  <span className="os-font-mono">{s.from}</span> writes, but can start before it.
                </span>
                <ActionButton onClick={() => connect(s.from, s.to)}>Run it after {s.from}</ActionButton>
              </div>
            ))}
          </div>
        )}
        {edgeError && (
          <p className="m-0 text-[12px]" style={{ color: 'var(--danger)' }}>
            {edgeError}
          </p>
        )}

        <div className="grid gap-4" style={{ gridTemplateColumns: !current ? 'minmax(0, 1fr)' : schemaOf(current.jobType).some((p) => p.format === 'python') ? 'minmax(0, 1fr) minmax(24rem, 38rem)' : 'minmax(0, 1fr) minmax(18rem, 24rem)' }}>
          <div className="relative min-w-0">
            <PipelineCanvas
              steps={steps}
              jobs={jobs}
              selected={selected}
              onSelect={setSelected}
              onConnect={connect}
              onRemoveEdge={(from, to) => setSteps((all) => removeDependency(all, from, to))}
              height={canvasHeight(steps, 260)}
            />
            {steps.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
                Add a step to start. Steps that don't wait for each other run at the same time.
              </div>
            )}
          </div>
          {current && (
            <StepPanel
              key={current.id}
              step={current}
              steps={steps}
              jobs={offered(current.jobType)}
              otherOutputs={pipelineOutputs(steps, schemaOf, current.id)}
              onRename={(to) => {
                setSteps((all) => renameStep(all, current.id, to));
                setSelected(to);
              }}
              onChangeType={(jobType) => update(current.id, { jobType, params: defaults(jobType) })}
              onChangeParams={(params) => update(current.id, { params })}
              onToggleDependency={(from, on) => (on ? connect(from, current.id) : setSteps((all) => removeDependency(all, from, current.id)))}
              onRemove={() => {
                setSteps((all) => removeStep(all, current.id));
                setSelected(null);
              }}
            />
          )}
        </div>
      </section>

      {undeclared.length > 0 && (
        <p className="m-0 text-[12px]" style={{ color: 'var(--danger)' }}>
          Steps use {undeclared.map((u) => `{{params.${u}}}`).join(', ')}, but there is no such parameter. Add it above or fix the step.
        </p>
      )}
      {lockedSteps.length > 0 && (
        <p className="m-0 text-[12px]" style={{ color: 'var(--danger)' }}>
          {lockedSteps.join(', ')} {lockedSteps.length === 1 ? 'runs' : 'run'} code on the notebook server, so only an instance admin can save this
          pipeline. Remove {lockedSteps.length === 1 ? 'it' : 'them'} or ask an instance admin.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1" />
        <ActionButton onClick={onDone}>Cancel</ActionButton>
        <ActionButton
          onClick={onSave}
          disabled={save.isPending || !name.trim() || steps.length === 0 || paramProblems || undeclared.length > 0 || lockedSteps.length > 0}
        >
          {save.isPending ? 'Saving…' : pipeline ? 'Save pipeline' : 'Create pipeline'}
        </ActionButton>
      </div>
      {save.isError && (
        <p className="m-0 whitespace-pre-wrap text-[12px]" style={{ color: 'var(--danger)' }}>
          {save.error.message.replace(/^\w+ \S+ failed: \d+ /, '').replace(/^invalid pipeline: /, '')}
        </p>
      )}
    </Well>
  );
}
