/**
 * The notebook editor's model: an .ipynb document held as plain data, and
 * every change to it (typing, cell moves, kernel output) as one pure
 * reducer. Nothing here touches the network or the DOM.
 */

export type CellType = 'code' | 'markdown' | 'raw';

/** Mime type -> value. Text values are joined into one string. */
export type MimeBundle = Record<string, unknown>;

export type Output =
  | { output_type: 'stream'; name: string; text: string }
  | { output_type: 'display_data'; data: MimeBundle; metadata: Record<string, unknown> }
  | { output_type: 'execute_result'; data: MimeBundle; metadata: Record<string, unknown>; execution_count: number | null }
  | { output_type: 'error'; ename: string; evalue: string; traceback: string[] };

export interface Cell {
  id: string;
  type: CellType;
  source: string;
  outputs: Output[];
  executionCount: number | null;
  metadata: Record<string, unknown>;
  attachments?: unknown;
}

export interface Notebook {
  cells: Cell[];
  metadata: Record<string, unknown>;
  nbformat: number;
  nbformat_minor: number;
}

// ---------- .ipynb in and out ----------

const joined = (v: unknown): string => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');

/** Jupyter stores text as lines that keep their newline. */
function splitLines(text: string): string[] {
  if (!text) return [];
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function bundleIn(data: unknown): MimeBundle {
  const out: MimeBundle = {};
  for (const [mime, value] of Object.entries((data ?? {}) as Record<string, unknown>)) {
    out[mime] = Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.join('') : value;
  }
  return out;
}

function bundleOut(data: MimeBundle): MimeBundle {
  const out: MimeBundle = {};
  for (const [mime, value] of Object.entries(data)) {
    out[mime] = typeof value === 'string' && !mime.endsWith('json') ? splitLines(value) : value;
  }
  return out;
}

function outputIn(raw: Record<string, unknown>): Output | undefined {
  switch (raw.output_type) {
    case 'stream':
      return { output_type: 'stream', name: String(raw.name ?? 'stdout'), text: joined(raw.text) };
    case 'display_data':
      return { output_type: 'display_data', data: bundleIn(raw.data), metadata: (raw.metadata ?? {}) as Record<string, unknown> };
    case 'execute_result':
      return {
        output_type: 'execute_result',
        data: bundleIn(raw.data),
        metadata: (raw.metadata ?? {}) as Record<string, unknown>,
        execution_count: (raw.execution_count as number | null) ?? null,
      };
    case 'error':
      return {
        output_type: 'error',
        ename: String(raw.ename ?? ''),
        evalue: String(raw.evalue ?? ''),
        traceback: Array.isArray(raw.traceback) ? raw.traceback.map(String) : [],
      };
    default:
      return undefined;
  }
}

function outputOut(o: Output): Record<string, unknown> {
  switch (o.output_type) {
    case 'stream':
      return { output_type: 'stream', name: o.name, text: splitLines(o.text) };
    case 'display_data':
      return { output_type: 'display_data', data: bundleOut(o.data), metadata: o.metadata };
    case 'execute_result':
      return { output_type: 'execute_result', execution_count: o.execution_count, data: bundleOut(o.data), metadata: o.metadata };
    case 'error':
      return { ...o };
  }
}

/** Reads an .ipynb (nbformat 4); cells without an id get one from `newId`. */
export function fromIpynb(raw: unknown, newId: () => string): Notebook {
  const nb = (raw ?? {}) as Record<string, unknown>;
  const cells = (Array.isArray(nb.cells) ? nb.cells : []) as Record<string, unknown>[];
  return {
    metadata: (nb.metadata ?? {}) as Record<string, unknown>,
    nbformat: Number(nb.nbformat ?? 4),
    nbformat_minor: Number(nb.nbformat_minor ?? 5),
    cells: cells.map((c) => {
      const type = (c.cell_type === 'markdown' || c.cell_type === 'raw' ? c.cell_type : 'code') as CellType;
      return {
        id: typeof c.id === 'string' && c.id ? c.id : newId(),
        type,
        source: joined(c.source),
        outputs: type === 'code' && Array.isArray(c.outputs) ? c.outputs.map((o) => outputIn(o as Record<string, unknown>)).filter((o): o is Output => !!o) : [],
        executionCount: type === 'code' ? ((c.execution_count as number | null) ?? null) : null,
        metadata: (c.metadata ?? {}) as Record<string, unknown>,
        ...(c.attachments !== undefined ? { attachments: c.attachments } : {}),
      };
    }),
  };
}

/** Writes nbformat 4.5 (cell ids need at least .5). */
export function toIpynb(nb: Notebook): { cells: Record<string, unknown>[]; metadata: Record<string, unknown>; nbformat: number; nbformat_minor: number } {
  return {
    nbformat: 4,
    nbformat_minor: Math.max(5, nb.nbformat === 4 ? nb.nbformat_minor : 5),
    metadata: nb.metadata,
    cells: nb.cells.map((c) => {
      const base: Record<string, unknown> = { cell_type: c.type, id: c.id, metadata: c.metadata, source: splitLines(c.source) };
      if (c.attachments !== undefined && c.type !== 'code') base.attachments = c.attachments;
      if (c.type === 'code') {
        base.execution_count = c.executionCount;
        base.outputs = c.outputs.map(outputOut);
      }
      return base;
    }),
  };
}

// ---------- editor state ----------

export type RunStatus = 'queued' | 'running' | 'ok' | 'error' | 'skipped';

export interface CellRun {
  status: RunStatus;
  msgId: string;
  startedAt?: number;
  durationMs?: number;
  /** clear_output(wait=True): clear just before the next output. */
  clearPending?: boolean;
}

export interface NotebookState {
  notebook: Notebook;
  selected?: string;
  /** Bumped by every change to the document; `savedVersion` is the last one written. */
  version: number;
  savedVersion: number;
  /** The latest run of each cell, by cell id. */
  runs: Record<string, CellRun>;
}

export const initialState: NotebookState = {
  notebook: { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 },
  version: 0,
  savedVersion: 0,
  runs: {},
};

/** A kernel message, cut down to what the reducer reads. */
export interface KernelMessage {
  msg_type: string;
  /** The msg_id of the request it answers. */
  parent: string;
  content: Record<string, unknown>;
}

export type NotebookAction =
  | { type: 'load'; notebook: Notebook }
  | { type: 'select'; id: string }
  | { type: 'edit'; id: string; source: string }
  | { type: 'insert'; after: string | null; cellType: CellType; id: string; source?: string }
  | { type: 'delete'; id: string; replacementId?: string }
  | { type: 'move'; id: string; by: -1 | 1 }
  | { type: 'setType'; id: string; cellType: CellType }
  | { type: 'clearOutputs'; id?: string }
  | { type: 'queue'; id: string; msgId: string }
  | { type: 'kernel'; msg: KernelMessage; now: number }
  | { type: 'kernelReset' }
  | { type: 'saved'; version: number }
  | { type: 'restore'; cell: Cell; index: number }
  | { type: 'discard' };

export const isDirty = (s: NotebookState) => s.version !== s.savedVersion;

export function emptyCell(id: string, type: CellType = 'code'): Cell {
  return { id, type, source: '', outputs: [], executionCount: null, metadata: {} };
}

function mapCell(s: NotebookState, id: string, f: (c: Cell) => Cell): NotebookState {
  return { ...s, version: s.version + 1, notebook: { ...s.notebook, cells: s.notebook.cells.map((c) => (c.id === id ? f(c) : c)) } };
}

export function notebookReducer(s: NotebookState, a: NotebookAction): NotebookState {
  const cells = s.notebook.cells;
  switch (a.type) {
    case 'load':
      return { ...initialState, notebook: a.notebook, selected: a.notebook.cells[0]?.id };
    case 'select':
      return s.selected === a.id ? s : { ...s, selected: a.id };
    case 'edit':
      return mapCell(s, a.id, (c) => (c.source === a.source ? c : { ...c, source: a.source }));
    case 'insert': {
      const at = a.after === null ? 0 : cells.findIndex((c) => c.id === a.after) + 1;
      const next = [...cells.slice(0, at), { ...emptyCell(a.id, a.cellType), source: a.source ?? '' }, ...cells.slice(at)];
      return { ...s, version: s.version + 1, selected: a.id, notebook: { ...s.notebook, cells: next } };
    }
    case 'delete': {
      const at = cells.findIndex((c) => c.id === a.id);
      if (at === -1) return s;
      let next = cells.filter((c) => c.id !== a.id);
      if (next.length === 0 && a.replacementId) next = [emptyCell(a.replacementId)];
      const selected = s.selected === a.id ? (next[Math.min(at, next.length - 1)]?.id ?? undefined) : s.selected;
      return { ...s, version: s.version + 1, selected, notebook: { ...s.notebook, cells: next } };
    }
    case 'move': {
      const at = cells.findIndex((c) => c.id === a.id);
      const to = at + a.by;
      if (at === -1 || to < 0 || to >= cells.length) return s;
      const next = [...cells];
      [next[at], next[to]] = [next[to], next[at]];
      return { ...s, version: s.version + 1, notebook: { ...s.notebook, cells: next } };
    }
    case 'setType':
      return mapCell(s, a.id, (c) =>
        c.type === a.cellType ? c : { ...c, type: a.cellType, outputs: a.cellType === 'code' ? c.outputs : [], executionCount: a.cellType === 'code' ? c.executionCount : null },
      );
    case 'clearOutputs': {
      const clear = (c: Cell): Cell => (c.type === 'code' ? { ...c, outputs: [], executionCount: null } : c);
      return a.id
        ? mapCell(s, a.id, clear)
        : { ...s, version: s.version + 1, notebook: { ...s.notebook, cells: cells.map(clear) } };
    }
    case 'queue':
      return { ...mapCell(s, a.id, (c) => ({ ...c, outputs: [] })), runs: { ...s.runs, [a.id]: { status: 'queued', msgId: a.msgId } } };
    case 'kernel':
      return applyKernelMessage(s, a.msg, a.now);
    case 'kernelReset': {
      const runs: Record<string, CellRun> = {};
      for (const [id, run] of Object.entries(s.runs)) {
        runs[id] = run.status === 'queued' || run.status === 'running' ? { ...run, status: 'skipped' } : run;
      }
      return { ...s, runs };
    }
    case 'saved':
      return { ...s, savedVersion: Math.max(s.savedVersion, a.version) };
    case 'restore': {
      const at = Math.max(0, Math.min(a.index, cells.length));
      const next = [...cells.slice(0, at), a.cell, ...cells.slice(at)];
      return { ...s, version: s.version + 1, selected: a.cell.id, notebook: { ...s.notebook, cells: next } };
    }
    case 'discard':
      return { ...s, savedVersion: s.version };
  }
}

function applyKernelMessage(s: NotebookState, msg: KernelMessage, now: number): NotebookState {
  const id = Object.keys(s.runs).find((k) => s.runs[k].msgId === msg.parent);
  if (!id) return s;
  const run = s.runs[id];
  const withRun = (next: NotebookState, r: CellRun): NotebookState => ({ ...next, runs: { ...next.runs, [id]: r } });
  const c = msg.content;

  switch (msg.msg_type) {
    case 'execute_input':
      return withRun(
        mapCell(s, id, (cell) => ({ ...cell, executionCount: (c.execution_count as number) ?? null })),
        { ...run, status: 'running', startedAt: now },
      );
    case 'clear_output':
      if (c.wait) return withRun(s, { ...run, clearPending: true });
      return withRun(mapCell(s, id, (cell) => ({ ...cell, outputs: [] })), { ...run, clearPending: false });
    case 'stream':
    case 'display_data':
    case 'execute_result':
    case 'error': {
      const output = outputIn({ output_type: msg.msg_type, ...c });
      if (!output) return s;
      const next = mapCell(s, id, (cell) => {
        const outputs = run.clearPending ? [] : cell.outputs;
        const last = outputs.at(-1);
        if (output.output_type === 'stream' && last?.output_type === 'stream' && last.name === output.name) {
          return { ...cell, outputs: [...outputs.slice(0, -1), { ...last, text: last.text + output.text }] };
        }
        return { ...cell, outputs: [...outputs, output] };
      });
      return withRun(next, { ...run, clearPending: false });
    }
    case 'execute_reply': {
      const status: RunStatus = c.status === 'ok' ? 'ok' : c.status === 'aborted' ? 'skipped' : 'error';
      const durationMs = run.startedAt !== undefined ? now - run.startedAt : undefined;
      return withRun(s, { ...run, status, durationMs, clearPending: false });
    }
    default:
      return s;
  }
}

// ---------- rendering helpers ----------

const MIME_ORDER = ['image/png', 'image/jpeg', 'image/svg+xml', 'text/html', 'text/markdown', 'text/plain'];

/** The richest representation of an output the editor can show. */
export function pickMime(data: MimeBundle): string | undefined {
  return MIME_ORDER.find((m) => typeof data[m] === 'string');
}

/** Progress bars rewrite their line with \r: keep only what's left. */
export function collapseCarriageReturns(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .join('\n');
}

export type AnsiColor = 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan';

export interface AnsiSegment {
  text: string;
  color?: AnsiColor;
  bold: boolean;
}

const ANSI_COLORS: (AnsiColor | undefined)[] = [undefined, 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', undefined];

/** Splits text with ANSI SGR codes (IPython tracebacks) into styled runs.
 * The basic and bright colours map to theme colours; 256-colour and
 * other codes are dropped. */
export function ansiSegments(text: string): AnsiSegment[] {
  const out: AnsiSegment[] = [];
  let color: AnsiColor | undefined;
  let bold = false;
  // ESC [ codes m -- built from a string so the pattern has no raw control character.
  const re = new RegExp(String.fromCharCode(27) + '\\[([\\d;]*)m', 'g');
  let last = 0;
  const push = (t: string) => {
    if (!t) return;
    out.push(color ? { text: t, color, bold } : { text: t, bold });
  };
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(text.slice(last, m.index));
    last = re.lastIndex;
    const codes = m[1] === '' ? [0] : m[1].split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) [color, bold] = [undefined, false];
      else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code === 39) color = undefined;
      else if (code >= 30 && code <= 37) color = ANSI_COLORS[code - 30];
      else if (code >= 90 && code <= 97) color = ANSI_COLORS[code - 90];
      else if (code === 38 || code === 48) i += codes[i + 1] === 5 ? 2 : 4; // 256 / truecolour: skip
    }
  }
  push(text.slice(last));
  return out;
}
