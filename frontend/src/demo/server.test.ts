import { describe, expect, it } from 'vitest';
import { DemoServer, MESSAGE, shiftTimes, type ProjectRecording, type SharedRecording } from './server';

const at = (s: number) => new Date(Date.UTC(2026, 11, 23, 10, 0, s)).toISOString();
const NOW = Date.UTC(2027, 2, 1, 12, 0, 0);

const shared: SharedRecording = {
  recordedAt: at(60),
  get: { '/api/orgs': [{ id: 'o1' }], '/api/appearance-settings': { accentId: 'lamp', uiScale: 1 } },
  accounts: {
    'a@x.example': { status: { user: { email: 'a@x.example' } }, projects: [{ slug: 'taxi' }] },
    'b@x.example': { status: { user: { email: 'b@x.example' } }, projects: [] },
  },
};
const job = (id: string, from: number, to: number) => ({ id, projectId: 'p', jobType: 'sql_transform', params: {}, status: 'succeeded', submittedAt: at(from), startedAt: at(from), finishedAt: at(to), logOutput: `${id} start\n${id} end` });
const taxi: ProjectRecording = {
  get: {
    '/api/projects/taxi/datasets': [{ name: 'trips' }],
    '/api/projects/taxi/datasets/trips/preview?limit=20': { columns: [{ name: 'fare', type: 'DOUBLE' }], rows: [[1], [2]] },
    '/api/projects/taxi/streaming/topics': { topics: [{ name: 'taxi.zones', partitions: 1, messageCount: 9 }], brokerReachable: true },
    '/api/projects/taxi/suggestions': [{ id: 's1', status: 'pending' }, { id: 's2', status: 'applied' }],
    '/api/projects/taxi/home/jobs': [{ kind: 'pipeline', name: 'daily', runs: [{ id: 'r1' }] }],
  },
  queries: { 'select 1': { columns: ['a'], rows: [[1]], rowCount: 1, durationMs: 3, truncated: false } },
  jobRuns: [job('j2', 10, 20), job('j1', 0, 10)],
  pipelineRuns: [
    { id: 'r1', projectId: 'p', pipelineName: 'daily', steps: [{ id: 'one' }, { id: 'two' }], status: 'succeeded', currentStep: 2, submittedAt: at(0), finishedAt: at(20), jobs: [{ stepIndex: 0, runId: 'j1', status: 'succeeded' }, { stepIndex: 1, runId: 'j2', status: 'succeeded' }] },
  ],
  answers: [{ question: 'How many trips?', reply: { reply: '2', steps: [], next: [] } }],
  notebooks: { '/jupyter/api/contents/projects/taxi?content=1': { content: [] } },
};

function setup() {
  const clock = { now: NOW };
  const server = new DemoServer(shared, async (slug) => (slug === 'taxi' ? taxi : undefined), () => clock.now);
  const P = '/api/projects/taxi';
  return { clock, P, get: async (p: string) => (await server.handle('GET', p)).body as never, server };
}

describe('shiftTimes', () => {
  it('moves the recording to now and leaves the data in it alone', () => {
    const out = shiftTimes({ submittedAt: at(0), row: '2025-01-03T10:00:00Z', n: 1 }, at(60), NOW) as Record<string, unknown>;
    expect(out).toEqual({ submittedAt: new Date(NOW - 60_000).toISOString(), row: '2025-01-03T10:00:00Z', n: 1 });
  });
  it('moves the days of the runs-per-day chart by whole days', () => {
    expect(shiftTimes({ runsByDay: [{ date: '2026-12-22' }, { date: '2026-12-23' }] }, at(60), NOW)).toEqual({ runsByDay: [{ date: '2027-02-28' }, { date: '2027-03-01' }] });
  });
});

describe('DemoServer', () => {
  it('answers recorded reads and 404s what was not recorded', async () => {
    const { server, P } = setup();
    expect(await server.handle('GET', '/api/orgs')).toEqual({ status: 200, body: [{ id: 'o1' }] });
    expect((await server.handle('GET', `${P}/datasets/none`)).status).toBe(404);
    expect((await server.handle('GET', '/api/projects/other/datasets')).status).toBe(404);
  });

  it('refuses writes with a plain reason', async () => {
    const { server, P } = setup();
    expect(await server.handle('POST', `${P}/datasets`, {})).toEqual({ status: 403, body: MESSAGE });
    expect((await server.handle('DELETE', `${P}/saved-queries/x`)).status).toBe(403);
  });

  it('replays recorded SQL however it is spaced, and explains the rest', async () => {
    const { server, P } = setup();
    expect((await server.handle('POST', `${P}/query`, { sql: ' SELECT  1 ;\n' })).body).toMatchObject({ rows: [[1]] });
    expect((await server.handle('POST', `${P}/query`, { sql: 'select 2' })).body).toMatchObject({ error: expect.stringContaining('recorded') });
  });

  it('keeps string literals apart when matching SQL', async () => {
    const { server, P } = setup();
    taxi.queries["select 'A'"] = { error: 'x' };
    expect((await server.handle('POST', `${P}/query`, { sql: "select 'a'" })).body).toMatchObject({ error: expect.stringContaining('recorded') });
  });

  it('signs in as any recorded account and signs out', async () => {
    const { server, get } = setup();
    await server.handle('POST', '/api/auth/login', { email: 'b@x.example' });
    expect(await get('/api/auth/status')).toMatchObject({ user: { email: 'b@x.example' } });
    expect(await get('/api/projects')).toEqual([]);
    await server.handle('POST', '/api/auth/logout');
    expect(await get('/api/auth/status')).toMatchObject({ user: null });
  });

  it('keeps a changed look for the visit', async () => {
    const { server, get } = setup();
    await server.handle('PUT', '/api/appearance-settings', { accentId: 'teal' });
    expect(await get('/api/appearance-settings')).toEqual({ accentId: 'teal', uiScale: 1 });
  });

  it('filters suggestions by status', async () => {
    const { get, P } = setup();
    expect(await get(`${P}/suggestions?status=pending`)).toEqual([{ id: 's1', status: 'pending' }]);
  });

  it('pages the recorded job runs without their logs', async () => {
    const { get, P } = setup();
    const page = (await get(`${P}/jobs/runs?limit=1&offset=1`)) as { runs: { id: string; logOutput?: string }[]; hasMore: boolean };
    expect(page.runs.map((r) => r.id)).toEqual(['j1']);
    expect(page.runs[0].logOutput).toBeUndefined();
    expect(page.hasMore).toBe(false);
    expect(((await get(`${P}/jobs/runs?limit=1&offset=0`)) as { hasMore: boolean }).hasMore).toBe(true);
  });

  it('plays a pipeline run back step by step, then keeps it as finished', async () => {
    const { server, clock, get, P } = setup();
    const started = await server.handle('POST', `${P}/pipelines/daily/run`);
    const id = (started.body as { id: string }).id;
    expect(started.body).toMatchObject({ status: 'running', currentStep: 0, submittedAt: new Date(NOW).toISOString() });
    clock.now += 12_000;
    const run = await get(`${P}/pipeline-runs/${id}`);
    expect(run).toMatchObject({ status: 'running', currentStep: 1, jobs: [{ stepIndex: 0, status: 'succeeded' }, { stepIndex: 1, status: 'running' }] });
    expect(((await get(`${P}/jobs/runs?limit=9&offset=0`)) as { runs: unknown[] }).runs).toHaveLength(4);
    expect(await get(`${P}/home/jobs`)).toMatchObject([{ name: 'daily', runs: [{ id, status: 'running', stepsDone: 1, stepsTotal: 2, step: 'two' }, { id: 'r1' }] }]);
    clock.now += 60_000;
    expect(((await get(`${P}/pipeline-runs?limit=20`)) as unknown[])[0]).toMatchObject({ id, status: 'succeeded', currentStep: 2 });
  });

  it('leaves out the time the real run waited in the queue', async () => {
    const waited = { ...taxi, pipelineRuns: [{ ...taxi.pipelineRuns[0], submittedAt: at(-600) }] };
    const server = new DemoServer(shared, async () => waited, () => NOW);
    const run = (await server.handle('POST', '/api/projects/taxi/pipelines/daily/run')).body;
    expect(run).toMatchObject({ jobs: [{ stepIndex: 0, status: 'running' }] });
  });

  it('stops a playback when asked', async () => {
    const { server, clock, get, P } = setup();
    const id = ((await server.handle('POST', `${P}/pipelines/daily/run`)).body as { id: string }).id;
    clock.now += 5_000;
    await server.handle('POST', `${P}/pipeline-runs/${id}/cancel`);
    clock.now += 60_000;
    expect(await get(`${P}/pipeline-runs/${id}`)).toMatchObject({ status: 'cancelled', jobs: [{ status: 'cancelled' }] });
  });

  it('gives a job its log: whole when it is over, line by line while it plays', async () => {
    const { server, clock, P } = setup();
    expect((await server.jobFrames('taxi', 'j1'))?.map((f) => f.at)).toEqual([0]);
    const run = (await server.handle('POST', `${P}/pipelines/daily/run`)).body as { jobs: { runId: string }[] };
    clock.now += 10;
    const frames = await server.jobFrames('taxi', run.jobs[0].runId);
    expect(frames?.map((f) => (f.data as { type?: string }).type)).toEqual([undefined, 'log', 'log', 'status']);
    expect(await server.jobFrames('taxi', 'nope')).toBeUndefined();
  });

  it('lists the topic of a stream started here', async () => {
    const { server, get, P } = setup();
    expect(await get(`${P}/streaming/topics`)).toEqual({ topics: [{ name: 'taxi.zones', partitions: 1, messageCount: 9 }], brokerReachable: true });
    await server.handle('POST', `${P}/jobs/stream_dataset/run`, { dataset: 'trips' });
    await server.handle('POST', `${P}/jobs/stream_dataset/run`, { dataset: 'zones' });
    expect(((await get(`${P}/streaming/topics`)) as { topics: { name: string }[] }).topics.map((t) => t.name)).toEqual(['taxi.trips', 'taxi.zones']);
  });

  it('streams a dataset only while its stream runs', async () => {
    const { server, P } = setup();
    expect(await server.streamRows('taxi', 'taxi.trips')).toBeUndefined();
    const run = (await server.handle('POST', `${P}/jobs/stream_dataset/run`, { dataset: 'trips' })).body as { id: string };
    expect(await server.streamRows('taxi', 'taxi.trips')).toEqual([{ fare: 1 }, { fare: 2 }]);
    await server.handle('POST', `${P}/jobs/${run.id}/control`, { action: 'pause' });
    expect(await server.streamRows('taxi', 'taxi.trips')).toBeUndefined();
    await server.handle('POST', `${P}/jobs/${run.id}/control`, { action: 'resume' });
    expect(await server.streamRows('taxi', 'taxi.trips')).toHaveLength(2);
    await server.handle('POST', `${P}/jobs/${run.id}/control`, { action: 'cancel' });
    expect(await server.streamRows('taxi', 'taxi.trips')).toBeUndefined();
  });

  it('answers the recorded questions and says which they are', async () => {
    const { server, P } = setup();
    const ask = async (text: string) => (await server.handle('POST', `${P}/assistant`, { messages: [{ role: 'user', text }] })).body as { reply: string; next: string[] };
    expect((await ask('how many trips')).reply).toBe('2');
    expect((await ask('Who are you?')).next).toEqual(['How many trips?']);
  });

  it('reads recorded notebooks and keeps edits for the visit', async () => {
    const { server } = setup();
    const path = '/jupyter/api/contents/projects/taxi/a.ipynb';
    expect((await server.handle('GET', '/jupyter/api/contents/projects/taxi?content=1')).status).toBe(200);
    expect((await server.handle('GET', '/jupyter/api/contents/projects?content=1')).body).toMatchObject({ content: [] });
    await server.handle('PUT', path, { content: { cells: [1] } });
    expect((await server.handle('GET', `${path}?type=notebook&content=1`)).body).toMatchObject({ content: { cells: [1] } });
  });
});
