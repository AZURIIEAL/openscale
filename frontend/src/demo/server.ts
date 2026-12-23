/**
 * The control-plane of the public demo (docs: README, "Live demo"): a
 * recording of a real install, played back in the browser. Reads answer with
 * what was recorded, and Run replays a recorded pipeline run. Nothing is
 * computed or saved, and everything it can't do says so.
 *
 * Pure: install.ts puts it behind fetch() and WebSocket, record.mjs makes the
 * recording. Only the demo build (`npm run build:demo`) contains it.
 */

type Json = Record<string, unknown>;

export interface JobRunRecord extends Json {
  id: string;
  jobType: string;
  params: Json;
  status: string;
  submittedAt: string;
  startedAt?: string;
  finishedAt?: string;
  logOutput?: string;
}

export interface PipelineRunRecord extends Json {
  id: string;
  pipelineName: string;
  steps: { id: string }[];
  status: string;
  currentStep: number;
  submittedAt: string;
  finishedAt?: string;
  jobs: { stepIndex: number; runId: string; status: string }[];
}

export interface SharedRecording {
  /** When the recording ended; every time in it is shown relative to now. */
  recordedAt: string;
  get: Record<string, unknown>;
  accounts: Record<string, { status: Json; projects: unknown[] }>;
}

export interface ProjectRecording {
  get: Record<string, unknown>;
  /** Results by the SQL that was run. */
  queries: Record<string, unknown>;
  /** Newest first, with their logs. */
  jobRuns: JobRunRecord[];
  pipelineRuns: PipelineRunRecord[];
  answers: { question: string; reply: unknown }[];
  notebooks: Record<string, unknown>;
}

export interface DemoResponse {
  status: number;
  body: unknown;
}

/** One WebSocket message and how long after connecting to send it (ms). */
export interface Frame {
  at: number;
  data: unknown;
}

export const MESSAGE = 'This is a recorded demo, so nothing can be changed here. Install OpenScale to do this with your own data.';
const SQL_MESSAGE =
  'This demo plays back recorded results, so it can’t run new SQL. Open a saved query, or press Query on a dataset, to see one. Your own install runs any SELECT.';

/** Longest a replayed pipeline run takes, however long the real one did. */
const MAX_REPLAY_MS = 24_000;
const DAY_MS = 86_400_000;

const ok = (body: unknown): DemoResponse => ({ status: 200, body });
const refused: DemoResponse = { status: 403, body: MESSAGE };
const missing: DemoResponse = { status: 404, body: 'This part of the install was not recorded for the demo.' };

const iso = (ms: number) => new Date(ms).toISOString();
const TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** Moves every time the install itself wrote so the recording ended at `now`.
 * Times in the datasets are years older than the recording; those stay. */
export function shiftTimes<T>(value: T, recordedAt: string, now: number): T {
  const end = Date.parse(recordedAt);
  const days = Math.floor(now / DAY_MS) - Math.floor(end / DAY_MS);
  const walk = (v: unknown, key = ''): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v !== 'string') return v;
    if (key === 'date' && /^\d{4}-\d\d-\d\d$/.test(v)) return iso(Date.parse(v) + days * DAY_MS).slice(0, 10);
    const t = TIMESTAMP.test(v) ? Date.parse(v) : NaN;
    return Math.abs(t - end) < 30 * DAY_MS ? iso(t + now - end) : v;
  };
  return walk(value) as T;
}

/** SQL as a key: spacing, letter case and the last semicolon don't matter,
 * except inside quotes. */
const sqlKey = (sql: string) =>
  sql
    .trim()
    .replace(/;\s*$/, '')
    .split(/('[^']*'|"[^"]*")/)
    .map((part, i) => (i % 2 ? part : part.replace(/\s+/g, ' ').toLowerCase()))
    .join('')
    .trim();

const questionKey = (q: string) => q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** A pipeline run being played back: a recorded one, started at `start` and
 * sped up by `speed`. */
interface Playback {
  slug: string;
  id: string;
  source: PipelineRunRecord;
  jobs: JobRunRecord[];
  /** When the recorded run's first step started. */
  began: number;
  start: number;
  speed: number;
  cancelledAt?: number;
}

interface Stream {
  slug: string;
  run: JobRunRecord;
  paused: boolean;
}

export class DemoServer {
  private readonly shared: SharedRecording;
  private readonly load: (slug: string) => Promise<ProjectRecording | undefined>;
  private readonly now: () => number;
  private readonly projects = new Map<string, Promise<ProjectRecording | undefined>>();
  private account: string | null;
  private appearance: Json = {};
  private playbacks: Playback[] = [];
  private streams: Stream[] = [];
  private readonly written = new Map<string, unknown>();
  private count = 0;

  constructor(shared: SharedRecording, load: (slug: string) => Promise<ProjectRecording | undefined>, now: () => number = Date.now) {
    this.shared = shiftTimes(shared, shared.recordedAt, now());
    this.load = async (slug) => {
      const recording = await load(slug);
      return recording && shiftTimes(recording, shared.recordedAt, now());
    };
    this.now = now;
    this.account = Object.keys(shared.accounts)[0] ?? null;
  }

  async handle(method: string, url: string, body?: unknown): Promise<DemoResponse> {
    const [path, query = ''] = url.split('?');
    if (path.startsWith('/jupyter/')) return this.jupyter(method, url, path, body);
    const inProject = path.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
    if (inProject) return this.project(method, url, decodeURIComponent(inProject[1]), inProject[2], new URLSearchParams(query), (body ?? {}) as Json);

    const account = this.account === null ? undefined : this.shared.accounts[this.account];
    if (path === '/api/auth/status') return ok(this.status());
    if (path === '/api/auth/login') {
      const email = String((body as Json)?.email ?? '');
      if (!this.shared.accounts[email]) return { status: 401, body: 'Pick one of the demo accounts.' };
      this.account = email;
      return ok(this.status());
    }
    if (path === '/api/auth/logout') {
      this.account = null;
      return { status: 204, body: undefined };
    }
    if (path === '/api/auth/notebook-token') return ok({ token: 'demo', expiresAt: iso(this.now() + DAY_MS) });
    if (path === '/api/projects' && method === 'GET') return ok(account?.projects ?? []);
    if (path === '/api/appearance-settings') {
      if (method === 'PUT') this.appearance = { ...this.appearance, ...(body as Json) };
      return ok({ ...(this.shared.get[path] as Json), ...this.appearance });
    }
    if (method !== 'GET') return refused;
    return url in this.shared.get ? ok(this.shared.get[url]) : missing;
  }

  /** What a job's live socket sends: a finished run whole, one being played
   * back line by line. Undefined for a run nobody knows. */
  async jobFrames(slug: string, id: string): Promise<Frame[] | undefined> {
    const recording = await this.recording(slug);
    const recorded = recording?.jobRuns.find((r) => r.id === id);
    if (recorded) return [{ at: 0, data: recorded }];
    const stream = this.streams.find((s) => s.slug === slug && s.run.id === id);
    if (stream) return [{ at: 0, data: stream.run }];

    for (const p of this.playbacks) {
      const index = p.jobs.findIndex((_, i) => jobId(p, i) === id);
      if (index < 0 || p.slug !== slug) continue;
      const run = this.jobView(p, index);
      if (!run) return undefined;
      if (run.status !== 'running') return [{ at: 0, data: run }];
      const lines = (p.jobs[index].logOutput ?? '').split('\n').filter((l) => l !== '');
      const { from, to } = span(p, index);
      const elapsed = this.now() - p.start;
      const frames: Frame[] = [{ at: 0, data: { ...run, logOutput: undefined } }];
      lines.forEach((line, i) => frames.push({ at: Math.max(0, from + ((to - from) * (i + 1)) / (lines.length + 1) - elapsed), data: { type: 'log', line } }));
      frames.push({ at: Math.max(0, to - elapsed), data: { type: 'status', status: p.jobs[index].status } });
      return frames;
    }
    return undefined;
  }

  /** The rows going through a topic, or undefined while nothing streams. */
  async streamRows(slug: string, topic: string): Promise<Json[] | undefined> {
    const dataset = topic.slice(slug.length + 1);
    const live = this.streams.some((s) => s.slug === slug && !s.paused && s.run.status === 'running' && s.run.params.dataset === dataset);
    if (!live) return undefined;
    const preview = (await this.recording(slug))?.get[`/api/projects/${slug}/datasets/${encodeURIComponent(dataset)}/preview?limit=20`] as
      | { columns: { name: string }[]; rows: unknown[][] }
      | undefined;
    return preview?.rows.map((row) => Object.fromEntries(preview.columns.map((c, i) => [c.name, row[i]])));
  }

  /** What a notebook cell printed when it was recorded. */
  async cellOutputs(code: string): Promise<Json[] | undefined> {
    for (const loading of this.projects.values()) {
      for (const file of Object.values((await loading)?.notebooks ?? {})) {
        const cells = (file as { content?: { cells?: Json[] } }).content?.cells ?? [];
        const cell = cells.find((c) => c.cell_type === 'code' && [c.source].flat().join('').trim() === code.trim());
        if (cell) return (cell.outputs as Json[]) ?? [];
      }
    }
    return undefined;
  }

  private status(): Json {
    const accounts = Object.values(this.shared.accounts);
    const recorded = this.account === null ? accounts[0]?.status : this.shared.accounts[this.account].status;
    return this.account === null ? { ...recorded, user: null, orgs: [] } : { ...recorded };
  }

  private recording(slug: string): Promise<ProjectRecording | undefined> {
    let loading = this.projects.get(slug);
    if (!loading) {
      loading = this.load(slug);
      this.projects.set(slug, loading);
    }
    return loading;
  }

  private async project(method: string, url: string, slug: string, rest: string, query: URLSearchParams, body: Json): Promise<DemoResponse> {
    const recording = await this.recording(slug);
    if (!recording) return missing;
    const at = `/api/projects/${slug}`;
    const parts = rest.split('/').map(decodeURIComponent);

    if (method === 'POST') {
      if (rest === 'query') return ok(this.runSql(recording, String(body.sql ?? '')));
      if (rest === 'assistant') return ok(this.answer(recording, body));
      if (rest === 'jobs/stream_dataset/run') return this.startStream(slug, body);
      if (parts[0] === 'pipelines' && parts[2] === 'run') return this.startPlayback(slug, recording, parts[1]);
      if (parts[0] === 'pipeline-runs' && parts[2] === 'cancel') {
        const p = this.playbacks.find((x) => x.id === parts[1]);
        if (!p) return missing;
        if (this.isOver(p) === false) p.cancelledAt = this.now();
        return ok(this.runView(p));
      }
      if (parts[0] === 'jobs' && parts[2] === 'control') return this.controlStream(parts[1], String(body.action));
      if (rest === 'jobs/cancel-all') {
        for (const p of this.playbacks) if (p.slug === slug && !this.isOver(p)) p.cancelledAt = this.now();
        for (const s of this.streams) if (s.slug === slug) this.endStream(s);
        return ok({});
      }
    }
    if (method !== 'GET') return refused;

    const mine = this.playbacks.filter((p) => p.slug === slug);
    if (rest === 'jobs/runs') {
      const live = mine.flatMap((p) => p.jobs.map((_, i) => this.jobView(p, i)).filter((r) => r !== undefined));
      const started = [...live, ...this.streams.filter((s) => s.slug === slug).map((s) => s.run)];
      const runs = [...started.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)), ...recording.jobRuns];
      const from = Number(query.get('offset') ?? 0);
      const to = from + Number(query.get('limit') ?? 50);
      return ok({ runs: runs.slice(from, to).map((r) => ({ ...r, logOutput: undefined })), hasMore: runs.length > to });
    }
    if (rest === 'pipeline-runs') return ok([...mine.map((p) => this.runView(p)), ...recording.pipelineRuns].slice(0, Number(query.get('limit') ?? 20)));
    if (parts[0] === 'pipeline-runs') {
      const p = mine.find((x) => x.id === parts[1]);
      const run = p ? this.runView(p) : recording.pipelineRuns.find((r) => r.id === parts[1]);
      return run ? ok(run) : missing;
    }
    if (rest === 'home/jobs') {
      const jobs = (recording.get[`${at}/home/jobs`] ?? []) as { kind: string; name: string; runs: Json[] }[];
      return ok(jobs.map((j) => (j.kind === 'pipeline' ? { ...j, runs: [...mine.filter((p) => p.source.pipelineName === j.name).map((p) => this.homeRun(p)), ...j.runs] } : j)));
    }
    if (rest === 'streaming/topics') {
      const recorded = recording.get[`${at}/streaming/topics`] as { topics: { name: string }[] };
      const started = [...new Set(this.streams.filter((s) => s.slug === slug).map((s) => `${slug}.${String(s.run.params.dataset)}`))];
      const added = started.filter((name) => !recorded.topics.some((t) => t.name === name)).map((name) => ({ name, partitions: 1, messageCount: 0 }));
      return ok({ ...recorded, topics: [...recorded.topics, ...added].sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (rest === 'suggestions') {
      const all = (recording.get[`${at}/suggestions`] ?? []) as { status: string }[];
      const status = query.get('status');
      return ok(status ? all.filter((s) => s.status === status) : all);
    }
    return url in recording.get ? ok(recording.get[url]) : missing;
  }

  private runSql(recording: ProjectRecording, sql: string): unknown {
    const key = sqlKey(sql);
    const found = Object.entries(recording.queries).find(([recorded]) => sqlKey(recorded) === key);
    return found ? found[1] : { error: SQL_MESSAGE };
  }

  private answer(recording: ProjectRecording, body: Json): unknown {
    const messages = (body.messages ?? []) as { role: string; text: string }[];
    const asked = questionKey(messages.at(-1)?.text ?? '');
    const found = recording.answers.find((a) => questionKey(a.question) === asked);
    if (found) return found.reply;
    const next = recording.answers.slice(0, 3).map((a) => a.question);
    return {
      reply: next.length > 0 ? 'This demo plays back recorded answers, so I can only answer the questions below. On your own install, ask anything.' : 'No answers were recorded for this project. Try the assistant in the NYC Taxi project.',
      steps: [],
      next,
    };
  }

  private startPlayback(slug: string, recording: ProjectRecording, name: string): DemoResponse {
    const source = recording.pipelineRuns.find((r) => r.pipelineName === name && r.status === 'succeeded' && r.finishedAt);
    if (!source) return refused;
    const byStep = [...source.jobs].sort((a, b) => a.stepIndex - b.stepIndex);
    const jobs = byStep.map((j) => recording.jobRuns.find((r) => r.id === j.runId)).filter((r) => r !== undefined);
    // The real run may have waited in the queue first; start at its first step.
    const began = Math.min(...jobs.map((j) => Date.parse(j.startedAt ?? j.submittedAt)));
    const length = Date.parse(source.finishedAt ?? '') - began;
    const p: Playback = { slug, id: `demo-run-${++this.count}`, source, jobs, began, start: this.now(), speed: Math.max(1, length / MAX_REPLAY_MS) };
    this.playbacks.unshift(p);
    return { status: 202, body: this.runView(p) };
  }

  private isOver(p: Playback): boolean {
    return p.cancelledAt !== undefined || this.now() - p.start >= runLength(p);
  }

  private runView(p: Playback): PipelineRunRecord {
    const jobs = p.jobs.flatMap((_, i) => {
      const run = this.jobView(p, i);
      return run ? [{ stepIndex: i, runId: run.id, status: run.status }] : [];
    });
    const over = this.isOver(p);
    return {
      ...p.source,
      id: p.id,
      status: p.cancelledAt !== undefined ? 'cancelled' : over ? p.source.status : 'running',
      currentStep: jobs.filter((j) => j.status === 'succeeded' || j.status === 'partial').length,
      submittedAt: iso(p.start),
      finishedAt: over ? iso(p.cancelledAt ?? p.start + runLength(p)) : undefined,
      jobs,
    };
  }

  /** One step's job as it stands now; undefined until it has been queued. */
  private jobView(p: Playback, index: number): JobRunRecord | undefined {
    const { from, to } = span(p, index);
    const until = p.cancelledAt ?? this.now();
    if (until - p.start < from) return undefined;
    const done = until - p.start >= to;
    const stopped = !done && p.cancelledAt !== undefined;
    return {
      ...p.jobs[index],
      id: jobId(p, index),
      status: done ? p.jobs[index].status : stopped ? 'cancelled' : 'running',
      submittedAt: iso(p.start + from),
      startedAt: iso(p.start + from),
      finishedAt: done ? iso(p.start + to) : stopped ? iso(until) : undefined,
      rowsProcessed: done ? p.jobs[index].rowsProcessed : undefined,
      logOutput: done ? p.jobs[index].logOutput : undefined,
    };
  }

  private homeRun(p: Playback): Json {
    const run = this.runView(p);
    const last = run.jobs.find((j) => j.status === 'running') ?? run.jobs.at(-1);
    return {
      id: run.id,
      status: run.status,
      submittedAt: run.submittedAt,
      startedAt: run.submittedAt,
      finishedAt: run.finishedAt,
      stepsDone: run.currentStep,
      stepsTotal: run.steps.length,
      step: last && run.steps[last.stepIndex]?.id,
      logRunId: last?.runId,
    };
  }

  private startStream(slug: string, params: Json): DemoResponse {
    const at = iso(this.now());
    const run: JobRunRecord = { id: `demo-stream-${++this.count}`, jobType: 'stream_dataset', params, status: 'running', submittedAt: at, startedAt: at };
    for (const s of this.streams) if (s.slug === slug) this.endStream(s);
    this.streams.unshift({ slug, run, paused: false });
    return { status: 202, body: run };
  }

  private controlStream(id: string, action: string): DemoResponse {
    const stream = this.streams.find((s) => s.run.id === id);
    if (!stream) return missing;
    if (action === 'cancel') this.endStream(stream);
    else if (action === 'pause' || action === 'resume') stream.paused = action === 'pause';
    return ok({ ok: true });
  }

  private endStream(s: Stream) {
    if (s.run.status === 'running') s.run = { ...s.run, status: 'cancelled', finishedAt: iso(this.now()) };
  }

  /** Jupyter's contents: recorded files, and edits kept while the page is open. */
  private async jupyter(method: string, url: string, path: string, body: unknown): Promise<DemoResponse> {
    if (path === '/jupyter/api/sessions') return ok({ id: 'demo', kernel: { id: 'demo', execution_state: 'idle' } });
    if (path.startsWith('/jupyter/api/kernels/')) return ok({});
    if (method === 'PUT' && path.endsWith('.ipynb')) {
      this.written.set(path, (body as Json).content);
      return ok({ name: path.split('/').pop(), path: decodeURIComponent(path.replace('/jupyter/api/contents/', '')), type: 'notebook' });
    }
    if (method === 'PUT') return ok({});
    if (method !== 'GET') return { status: 403, body: { message: MESSAGE } };
    if (this.written.has(path)) return ok({ content: this.written.get(path) });
    const slug = path.match(/\/contents\/projects\/([^/?]+)/)?.[1];
    const file = slug && (await this.recording(decodeURIComponent(slug)))?.notebooks[url];
    return ok(file || { content: [] });
  }
}

const jobId = (p: Playback, index: number) => `${p.id}-${index}`;

const runLength = (p: Playback) => (Date.parse(p.source.finishedAt ?? '') - p.began) / p.speed;

/** When a step's job starts and ends, in ms after the playback started. */
function span(p: Playback, index: number): { from: number; to: number } {
  const since = (t?: string) => Math.max(0, (Date.parse(t ?? '') - p.began) / p.speed);
  const job = p.jobs[index];
  return { from: since(job.startedAt ?? job.submittedAt), to: since(job.finishedAt) };
}
