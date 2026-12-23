import { describe, expect, it } from 'vitest';
import type { ParamSpec, PipelineStep } from './entities';
import { previewHeight,
  addDependency,
  layoutSteps,
  newStepId,
  normalizeSteps,
  parameterErrors,
  removeDependency,
  removeStep,
  renameStep,
  stepIdError,
  suggestedEdges,
  undeclaredReferences,
} from './graph';

const step = (id: string, dependsOn: string[] = [], jobType = 'sql_transform', params: Record<string, unknown> = {}): PipelineStep => ({
  id,
  jobType,
  params,
  dependsOn,
});

describe('normalizeSteps', () => {
  it('reads a list without dependencies as a chain, like the server', () => {
    const steps = normalizeSteps([{ jobType: 'a', params: {} }, { jobType: 'b', params: {} }] as PipelineStep[]);
    expect(steps.map((s) => [s.id, s.dependsOn])).toEqual([
      ['step1', []],
      ['step2', ['step1']],
    ]);
  });
  it('keeps a graph as it is', () => {
    const steps = [step('a'), step('b'), step('c', ['a', 'b'])];
    expect(normalizeSteps(steps)).toEqual(steps);
  });
});

describe('dependencies', () => {
  const steps = [step('load'), step('clean', ['load']), step('report', ['clean'])];

  it('adds an edge', () => {
    const out = addDependency(steps, 'load', 'report');
    expect(out.ok && out.steps[2].dependsOn).toEqual(['clean', 'load']);
  });
  it('refuses a loop, a self edge and a repeat, saying why', () => {
    expect(addDependency(steps, 'report', 'load')).toEqual({ ok: false, reason: 'That would make a loop: report already runs after load.' });
    expect(addDependency(steps, 'load', 'load')).toMatchObject({ ok: false });
    expect(addDependency(steps, 'load', 'clean')).toMatchObject({ ok: false, reason: 'clean already runs after load.' });
  });
  it('removes an edge', () => {
    expect(removeDependency(steps, 'load', 'clean')[1].dependsOn).toEqual([]);
  });
  it('removing a step drops the edges to it', () => {
    expect(removeStep(steps, 'clean').map((s) => [s.id, s.dependsOn])).toEqual([
      ['load', []],
      ['report', []],
    ]);
  });
  it('renaming a step follows it into the steps after it', () => {
    expect(renameStep(steps, 'clean', 'tidy').map((s) => [s.id, s.dependsOn])).toEqual([
      ['load', []],
      ['tidy', ['load']],
      ['report', ['tidy']],
    ]);
  });
});

describe('step ids', () => {
  it('gives a new step a free id from its job type', () => {
    expect(newStepId([step('sql_transform'), step('sql_transform_2')], 'sql_transform')).toBe('sql_transform_3');
    expect(newStepId([], 'validate')).toBe('validate');
  });
  it('checks an id like the server', () => {
    expect(stepIdError([step('a'), step('b')], 'b', 'a')).toBe('Another step is called a');
    expect(stepIdError([step('a')], 'a', '1x')).toMatch(/start with a letter/);
    expect(stepIdError([step('a')], 'a', 'ok-id_2')).toBeNull();
  });
});

describe('layoutSteps', () => {
  it('puts each step one column after its latest dependency', () => {
    const pos = layoutSteps([step('a'), step('b'), step('c', ['a']), step('d', ['c', 'b'])]);
    expect(pos).toEqual({ a: { col: 0, row: 0 }, b: { col: 0, row: 1 }, c: { col: 1, row: 0 }, d: { col: 2, row: 0 } });
  });
});

describe('suggestedEdges', () => {
  const schemas: Record<string, ParamSpec[]> = {
    sql_transform: [
      { name: 'output', type: 'dataset_name', label: 'Output' },
      { name: 'sql', type: 'text', label: 'SQL' },
    ],
    validate: [
      { name: 'dataset', type: 'dataset', label: 'Dataset' },
      { name: 'output', type: 'dataset_name', label: 'Output' },
    ],
  };
  const schemaOf = (t: string) => schemas[t] ?? [];

  it('connects a step to the step that writes what it reads', () => {
    const steps = [
      step('clean', [], 'validate', { dataset: 'raw', output: 'trips_clean' }),
      step('daily', [], 'sql_transform', { output: 'daily', sql: 'select day, count(*) from trips_clean group by day' }),
    ];
    expect(suggestedEdges(steps, schemaOf)).toEqual([{ from: 'clean', to: 'daily', dataset: 'trips_clean' }]);
  });
  it('skips edges already there, or already implied', () => {
    const steps = [
      step('a', [], 'validate', { dataset: 'raw', output: 'x' }),
      step('b', ['a'], 'validate', { dataset: 'x', output: 'y' }),
      step('c', ['b'], 'sql_transform', { output: 'z', sql: 'select * from x join y using (id)' }),
    ];
    expect(suggestedEdges(steps, schemaOf)).toEqual([]);
  });
});

describe('parameters', () => {
  it('checks names', () => {
    expect(parameterErrors([{ name: 'day', default: '' }, { name: 'day', default: '' }, { name: 'Bad', default: '' }])).toEqual({
      1: 'Another parameter is called day',
      2: 'Lowercase letters, digits and _; start with a letter',
    });
  });
  it('finds {{params.x}} that name no parameter', () => {
    const steps = [step('a', [], 'validate', { dataset: 'raw_{{ params.region }}', output: 'out_{{params.regoin}}_{{run.date}}' })];
    expect(undeclaredReferences(steps, [{ name: 'region', default: 'eu' }])).toEqual(['regoin']);
  });
});

describe('previewHeight', () => {
  const column = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, jobType: 'x', params: {}, dependsOn: [] }));

  it('shows every row of a tall graph at the smallest scale the preview uses', () => {
    for (const rows of [1, 3, 6, 12]) expect(previewHeight(column(rows))).toBeGreaterThanOrEqual(rows * 112 * 0.7);
  });
  it('stays compact for short graphs', () => {
    expect(previewHeight(column(1))).toBeLessThanOrEqual(180);
    expect(previewHeight(column(3))).toBeLessThanOrEqual(360);
  });
});
