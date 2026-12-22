import type { JobState } from '@/domains/pipelines/domain/entities';

/** Wire shape of GET /api/projects/{p}/home/jobs (control-plane
 * internal/db.HomeJob). */
export interface HomeJobRun {
  id: string;
  status: JobState;
  submittedAt: string;
  startedAt?: string;
  finishedAt?: string;
  stepsDone: number;
  stepsTotal: number;
  /** The step that failed, else the one running or last run. */
  step?: string;
  error?: string;
  /** The job run whose log explains this run. */
  logRunId?: string;
  rowsProcessed?: number;
  /** Only on the newest run: what to send to run it again. */
  params?: Record<string, unknown>;
}

export interface HomeJob {
  kind: 'pipeline' | 'job';
  /** The pipeline's name, or the job type. */
  name: string;
  /** The dataset a one-off job works on. */
  target?: string;
  scheduleText?: string;
  nextRunAt?: string;
  /** Newest first. */
  runs: HomeJobRun[];
}

export type CardState = 'failed' | 'running' | 'partial' | 'succeeded' | 'cancelled' | 'never';

export interface JobCard {
  key: string;
  job: HomeJob;
  title: string;
  subtitle: string;
  /** The name in a sentence, where the subtitle is not there to help. */
  fullName: string;
  state: CardState;
  latest?: HomeJobRun;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const cardState = (run?: HomeJobRun): CardState => (!run ? 'never' : run.status === 'queued' ? 'running' : run.status);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const endedAt = (run: HomeJobRun) => Date.parse(run.finishedAt ?? run.submittedAt);

export function toCards(jobs: HomeJob[], jobLabel: (jobType: string) => string): JobCard[] {
  return jobs.map((job) => {
    const title = job.kind === 'pipeline' ? job.name : jobLabel(job.name);
    const subtitle =
      job.kind === 'pipeline'
        ? job.scheduleText
          ? capitalize(job.scheduleText)
          : 'Run by hand'
        : job.target
          ? `${job.target}, run on its own`
          : 'Run on its own';
    return {
      key: `${job.kind}/${job.name}/${job.target ?? ''}`,
      job,
      title,
      subtitle,
      fullName: job.target ? `${title} for ${job.target}` : title,
      state: cardState(job.runs[0]),
      latest: job.runs[0],
    };
  });
}

const RANK: Record<CardState, number> = { failed: 0, running: 1, partial: 2, succeeded: 3, cancelled: 3, never: 4 };

/** Failures first, then running work, then the most recent. */
export function arrangeCards(cards: JobCard[]): JobCard[] {
  return [...cards].sort(
    (a, b) => RANK[a.state] - RANK[b.state] || (b.latest ? Date.parse(b.latest.submittedAt) : 0) - (a.latest ? Date.parse(a.latest.submittedAt) : 0),
  );
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const count = (n: number) => WORDS[n] ?? String(n);

/** What to say about each state: of several, as one of a list, alone. */
const PHRASES: { state: CardState; listed: (n: number) => string; whole: string; alone: string }[] = [
  { state: 'failed', listed: () => 'failed', whole: 'failed', alone: 'failed' },
  { state: 'running', listed: () => 'running', whole: 'are running', alone: 'is running' },
  { state: 'partial', listed: () => 'finished with problems', whole: 'finished with problems', alone: 'finished with problems' },
  { state: 'succeeded', listed: () => 'succeeded', whole: 'succeeded', alone: 'succeeded' },
  { state: 'cancelled', listed: (n) => (n === 1 ? 'was stopped' : 'were stopped'), whole: 'were stopped', alone: 'was stopped' },
];

/** The last 24 hours in a sentence. A job counts once, by its latest run:
 * a failure that has since been fixed is not one. */
export function verdict(cards: JobCard[], now: Date): { headline: string; detail: string } {
  const isRecent = (c: JobCard) => c.latest !== undefined && (c.state === 'running' || now.getTime() - endedAt(c.latest) < DAY_MS);
  const recent = cards.filter(isRecent);
  const stale = cards.filter((c) => c.state === 'failed' && !isRecent(c));
  const older =
    stale.length === 0
      ? ''
      : stale.length === 1
        ? `${stale[0].fullName} failed before that and has not run since.`
        : `${capitalize(count(stale.length))} jobs failed before that and have not run since.`;

  if (recent.length === 0) return { headline: 'Nothing ran in the last 24 hours', detail: older };

  const groups = PHRASES.map((p) => ({ ...p, n: recent.filter((c) => c.state === p.state).length })).filter((g) => g.n > 0);
  let headline: string;
  if (recent.length === 1) headline = `${recent[0].fullName} ${groups[0].alone}`;
  else if (groups.length === 1) headline = `${recent.length === 2 ? 'Both' : `All ${count(recent.length)}`} jobs ${groups[0].whole}`;
  else {
    const last = groups.length - 1;
    headline = capitalize(
      groups.map((g, i) => (i === last && g.n > 1 ? `the rest ${g.listed(g.n)}` : `${count(g.n)} ${g.listed(g.n)}`)).join(', '),
    );
  }
  return { headline, detail: older ? `In the last 24 hours. ${older}` : 'In the last 24 hours' };
}

export interface ActivityEvent {
  id: string;
  at: string;
  text: string;
  state: CardState;
  logRunId?: string;
}

const HAPPENED: Record<CardState, string> = {
  failed: 'failed',
  running: 'started',
  partial: 'finished with problems',
  succeeded: 'succeeded',
  cancelled: 'was stopped',
  never: '',
};

/** The latest things that happened across all jobs, newest first. */
export function activity(cards: JobCard[], limit: number): ActivityEvent[] {
  return cards
    .flatMap((c) =>
      c.job.runs.map((r): ActivityEvent => {
        const state = cardState(r);
        return { id: `${c.key}/${r.id}`, at: r.finishedAt ?? r.startedAt ?? r.submittedAt, text: `${c.fullName} ${HAPPENED[state]}`, state, logRunId: r.logRunId };
      }),
    )
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, limit);
}

/** Seconds a run took, or has taken so far. */
export function runSeconds(run: HomeJobRun, now: Date): number {
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now.getTime();
  return Math.max(0, Math.round((end - Date.parse(run.startedAt ?? run.submittedAt)) / 1000));
}

export function secondsLabel(s: number): string {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/** A local time, with the day only when it is not today. `inSentence`
 * keeps "yesterday" lower-case. */
export function whenLabel(iso: string, now: Date, inSentence = false): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / DAY_MS);
  if (days === 0) return time;
  if (days === 1) return inSentence ? `yesterday at ${time}` : `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}
