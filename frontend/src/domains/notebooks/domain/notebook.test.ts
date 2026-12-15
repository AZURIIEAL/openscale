import { describe, expect, it } from 'vitest';
import {
  ansiSegments,
  collapseCarriageReturns,
  fromIpynb,
  initialState,
  isDirty,
  notebookReducer,
  pickMime,
  toIpynb,
  type NotebookState,
} from './notebook';

const ipynb = {
  cells: [
    { cell_type: 'markdown', id: 'm1', metadata: {}, source: ['# Title\n', 'text'] },
    {
      cell_type: 'code',
      id: 'c1',
      metadata: { tags: ['x'] },
      execution_count: 3,
      source: 'print(1)',
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['1\n'] },
        { output_type: 'execute_result', execution_count: 3, metadata: {}, data: { 'text/plain': ['a\n', 'b'] } },
      ],
    },
    { cell_type: 'code', metadata: {}, execution_count: null, source: [], outputs: [] },
  ],
  metadata: { kernelspec: { name: 'python3' } },
  nbformat: 4,
  nbformat_minor: 4,
};

const load = (): NotebookState => notebookReducer(initialState, { type: 'load', notebook: fromIpynb(ipynb, () => 'gen') });

describe('fromIpynb / toIpynb', () => {
  it('joins multi-line fields and gives every cell an id', () => {
    const nb = fromIpynb(ipynb, () => 'gen');
    expect(nb.cells[0]).toMatchObject({ id: 'm1', type: 'markdown', source: '# Title\ntext' });
    expect(nb.cells[1].outputs[0]).toEqual({ output_type: 'stream', name: 'stdout', text: '1\n' });
    expect(nb.cells[1].outputs[1]).toMatchObject({ data: { 'text/plain': 'a\nb' } });
    expect(nb.cells[2].id).toBe('gen');
  });

  it('writes nbformat 4.5 with lines split the way Jupyter does', () => {
    const out = toIpynb(fromIpynb(ipynb, () => 'gen'));
    expect(out.nbformat_minor).toBe(5);
    expect(out.metadata).toEqual({ kernelspec: { name: 'python3' } });
    expect(out.cells[0]).toEqual({ cell_type: 'markdown', id: 'm1', metadata: {}, source: ['# Title\n', 'text'] });
    expect(out.cells[1]).toMatchObject({ execution_count: 3, metadata: { tags: ['x'] }, source: ['print(1)'] });
    expect((out.cells[1] as { outputs: unknown[] }).outputs[1]).toMatchObject({ data: { 'text/plain': ['a\n', 'b'] } });
    expect(out.cells[2]).toMatchObject({ source: [], outputs: [] });
  });
});

describe('notebookReducer', () => {
  it('edits mark the notebook unsaved until a save of that version lands', () => {
    let s = load();
    expect(isDirty(s)).toBe(false);
    s = notebookReducer(s, { type: 'edit', id: 'c1', source: 'print(2)' });
    expect(isDirty(s)).toBe(true);
    const version = s.version;
    s = notebookReducer(s, { type: 'edit', id: 'c1', source: 'print(3)' });
    s = notebookReducer(s, { type: 'saved', version });
    expect(isDirty(s)).toBe(true); // a newer edit is still unsaved
    s = notebookReducer(s, { type: 'saved', version: s.version });
    expect(isDirty(s)).toBe(false);
  });

  it('inserts, moves and deletes cells, keeping one selected', () => {
    let s = load();
    s = notebookReducer(s, { type: 'insert', after: 'm1', cellType: 'code', id: 'n1' });
    expect(s.notebook.cells.map((c) => c.id)).toEqual(['m1', 'n1', 'c1', 'gen']);
    expect(s.selected).toBe('n1');
    s = notebookReducer(s, { type: 'move', id: 'n1', by: 1 });
    expect(s.notebook.cells.map((c) => c.id)).toEqual(['m1', 'c1', 'n1', 'gen']);
    s = notebookReducer(s, { type: 'move', id: 'm1', by: -1 });
    expect(s.notebook.cells[0].id).toBe('m1');
    s = notebookReducer(s, { type: 'delete', id: 'n1' });
    expect(s.notebook.cells.map((c) => c.id)).toEqual(['m1', 'c1', 'gen']);
    expect(s.selected).toBe('gen');
    s = notebookReducer(s, { type: 'insert', after: null, cellType: 'markdown', id: 'top' });
    expect(s.notebook.cells[0].id).toBe('top');
  });

  it('puts a deleted cell back where it was', () => {
    let s = load();
    const cell = s.notebook.cells[1];
    s = notebookReducer(s, { type: 'delete', id: cell.id });
    s = notebookReducer(s, { type: 'restore', cell, index: 1 });
    expect(s.notebook.cells.map((c) => c.id)).toEqual(['m1', 'c1', 'gen']);
    expect(s.selected).toBe('c1');
  });

  it('can drop unsaved edits so nothing writes them back', () => {
    let s = load();
    s = notebookReducer(s, { type: 'edit', id: 'c1', source: 'x' });
    s = notebookReducer(s, { type: 'discard' });
    expect(isDirty(s)).toBe(false);
  });

  it('never leaves a notebook with no cells', () => {
    let s = notebookReducer(initialState, { type: 'load', notebook: { cells: [], metadata: {}, nbformat: 4, nbformat_minor: 5 } });
    expect(s.notebook.cells).toHaveLength(0);
    s = notebookReducer(s, { type: 'insert', after: null, cellType: 'code', id: 'only' });
    s = notebookReducer(s, { type: 'delete', id: 'only', replacementId: 'fresh' });
    expect(s.notebook.cells.map((c) => c.id)).toEqual(['fresh']);
  });

  it('can insert a cell that already has code', () => {
    let s = load();
    s = notebookReducer(s, { type: 'insert', after: 'c1', cellType: 'code', id: 'd1', source: 'df = 1' });
    expect(s.notebook.cells[2]).toMatchObject({ id: 'd1', source: 'df = 1' });
  });

  it('turning code into text drops its outputs', () => {
    let s = load();
    s = notebookReducer(s, { type: 'setType', id: 'c1', cellType: 'markdown' });
    expect(s.notebook.cells[1]).toMatchObject({ type: 'markdown', outputs: [], executionCount: null });
  });

  it('runs a cell: clears it, collects outputs, records the count and time', () => {
    let s = load();
    s = notebookReducer(s, { type: 'queue', id: 'c1', msgId: 'm-1' });
    expect(s.notebook.cells[1].outputs).toEqual([]);
    expect(s.runs.c1).toMatchObject({ status: 'queued', msgId: 'm-1' });
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'execute_input', parent: 'm-1', content: { execution_count: 7 } }, now: 1000 });
    expect(s.runs.c1.status).toBe('running');
    expect(s.notebook.cells[1].executionCount).toBe(7);
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'stream', parent: 'm-1', content: { name: 'stdout', text: 'a' } }, now: 1100 });
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'stream', parent: 'm-1', content: { name: 'stdout', text: 'b\n' } }, now: 1200 });
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'error', parent: 'm-1', content: { ename: 'E', evalue: 'v', traceback: ['t'] } }, now: 1300 });
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'execute_reply', parent: 'm-1', content: { status: 'error', execution_count: 7 } }, now: 2500 });
    expect(s.notebook.cells[1].outputs).toEqual([
      { output_type: 'stream', name: 'stdout', text: 'ab\n' },
      { output_type: 'error', ename: 'E', evalue: 'v', traceback: ['t'] },
    ]);
    expect(s.runs.c1).toMatchObject({ status: 'error', durationMs: 1500 });
    expect(isDirty(s)).toBe(true);
  });

  it('marks cells skipped after an error as not run', () => {
    let s = load();
    s = notebookReducer(s, { type: 'queue', id: 'gen', msgId: 'm-2' });
    s = notebookReducer(s, { type: 'kernel', msg: { msg_type: 'execute_reply', parent: 'm-2', content: { status: 'aborted' } }, now: 1 });
    expect(s.runs.gen.status).toBe('skipped');
  });

  it('honours clear_output, waiting for the next output when asked', () => {
    let s = load();
    s = notebookReducer(s, { type: 'queue', id: 'c1', msgId: 'm' });
    const k = (msg_type: string, content: Record<string, unknown>) =>
      (s = notebookReducer(s, { type: 'kernel', msg: { msg_type, parent: 'm', content }, now: 0 }));
    k('stream', { name: 'stdout', text: '10%' });
    k('clear_output', { wait: true });
    expect(s.notebook.cells[1].outputs).toHaveLength(1);
    k('stream', { name: 'stdout', text: '20%' });
    expect(s.notebook.cells[1].outputs).toEqual([{ output_type: 'stream', name: 'stdout', text: '20%' }]);
    k('clear_output', { wait: false });
    expect(s.notebook.cells[1].outputs).toEqual([]);
    k('display_data', { data: { 'text/plain': 'x' }, metadata: {} });
    expect(s.notebook.cells[1].outputs).toEqual([{ output_type: 'display_data', data: { 'text/plain': 'x' }, metadata: {} }]);
  });

  it('ignores messages for runs it does not know', () => {
    const s = load();
    expect(notebookReducer(s, { type: 'kernel', msg: { msg_type: 'stream', parent: 'other', content: { name: 'stdout', text: 'x' } }, now: 0 })).toBe(s);
  });

  it('forgets queued and running cells when the kernel restarts', () => {
    let s = load();
    s = notebookReducer(s, { type: 'queue', id: 'c1', msgId: 'm' });
    s = notebookReducer(s, { type: 'kernelReset' });
    expect(s.runs.c1.status).toBe('skipped');
  });
});

describe('pickMime', () => {
  it('prefers images, then HTML, then plain text', () => {
    expect(pickMime({ 'text/plain': 'x', 'text/html': '<b>' })).toBe('text/html');
    expect(pickMime({ 'text/plain': 'x', 'image/png': 'abc', 'text/html': '<b>' })).toBe('image/png');
    expect(pickMime({ 'application/x-unknown': {} })).toBeUndefined();
  });
});

describe('collapseCarriageReturns', () => {
  it('keeps what a terminal would show after \\r', () => {
    expect(collapseCarriageReturns('10%\r50%\r100%\ndone')).toBe('100%\ndone');
    expect(collapseCarriageReturns('a\r\nb')).toBe('a\nb');
  });
});

describe('ansiSegments', () => {
  it('turns colour codes into styled segments', () => {
    expect(ansiSegments('\u001b[0;31mValueError\u001b[0m: bad')).toEqual([
      { text: 'ValueError', color: 'red', bold: false },
      { text: ': bad', bold: false },
    ]);
    expect(ansiSegments('\u001b[1;32mok')).toEqual([{ text: 'ok', color: 'green', bold: true }]);
    expect(ansiSegments('\u001b[38;5;28mx\u001b[39m y')).toEqual([{ text: 'x', bold: false }, { text: ' y', bold: false }]);
  });
});
