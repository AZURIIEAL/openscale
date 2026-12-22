import { memo } from 'react';
import { ArrowDown, ArrowUp, Check, Code2, Loader2, Play, Trash2, Type, X } from 'lucide-react';
import type { Cell, CellRun } from '../domain/notebook';
import { CodeEditor, type EditorKeys } from './CodeEditor';
import { OutputArea } from './OutputArea';
import { MarkdownView } from './RichText';

export interface CellCommands {
  select: (id: string) => void;
  change: (id: string, source: string) => void;
  run: (id: string, then: 'stay' | 'advance' | 'insert') => void;
  move: (id: string, by: -1 | 1) => void;
  remove: (id: string) => void;
  toggleType: (id: string) => void;
  editText: (id: string, editing: boolean) => void;
  leave: (id: string, direction: -1 | 1) => void;
  save: () => void;
}

interface CellViewProps {
  cell: Cell;
  index: number;
  count: number;
  run?: CellRun;
  selected: boolean;
  editingText: boolean;
  focusToken?: number;
  commands: CellCommands;
}

/** One cell: a code editor with its outputs, or a text cell that shows
 * rendered markdown until it's double-clicked. */
export const CellView = memo(function CellView({ cell, index, count, run, selected, editingText, focusToken, commands: c }: CellViewProps) {
  const isCode = cell.type === 'code';
  const busy = run?.status === 'queued' || run?.status === 'running';
  const keys: EditorKeys = {
    runAndAdvance: () => c.run(cell.id, 'advance'),
    run: () => c.run(cell.id, 'stay'),
    runAndInsert: () => c.run(cell.id, 'insert'),
    save: c.save,
    leave: (d) => c.leave(cell.id, d),
    escape: () => !isCode && c.editText(cell.id, false),
  };

  return (
    <div
      className="nb-cell"
      data-selected={selected}
      data-running={busy}
      onMouseDown={() => c.select(cell.id)}
      role="group"
      aria-label={`${isCode ? 'Code' : 'Text'} cell ${index + 1}`}
    >
      <div className="nb-gutter">
        {isCode ? (
          <>
            <span className="nb-count">
              {run?.status === 'queued' ? '[*]' : run?.status === 'running' ? <Loader2 size={14} className="animate-spin" style={{ color: 'var(--live)' }} /> : `[${cell.executionCount ?? ' '}]`}
            </span>
            <button type="button" className="nb-run" title="Run (Shift+Enter)" aria-label="Run cell" onClick={() => c.run(cell.id, 'stay')}>
              <Play size={12} fill="currentColor" />
            </button>
          </>
        ) : null}
      </div>

      <div className="nb-body">
        {isCode ? (
          <div className="nb-code">
            <CodeEditor
              key="python"
              value={cell.source}
              language="python"
              onChange={(v) => c.change(cell.id, v)}
              onFocus={() => c.select(cell.id)}
              keys={keys}
              focusToken={focusToken}
              placeholder={index === 0 && count === 1 ? 'import pandas as pd    # Shift+Enter runs a cell' : ''}
            />
          </div>
        ) : editingText ? (
          <div className="nb-code">
            <CodeEditor
              key="markdown"
              value={cell.source}
              language="markdown"
              onChange={(v) => c.change(cell.id, v)}
              onFocus={() => c.select(cell.id)}
              keys={keys}
              autoFocus
              focusToken={focusToken}
              placeholder="Write in markdown: # heading, **bold**, - list. Shift+Enter shows it."
            />
          </div>
        ) : (
          <MarkdownView source={cell.source} onEdit={() => c.editText(cell.id, true)} />
        )}

        {isCode && <OutputArea outputs={cell.outputs} />}
        {isCode && run && <RunInfo run={run} />}
      </div>

      <div className="nb-tools" onMouseDown={(e) => e.stopPropagation()}>
        <button type="button" className="nb-tool" onClick={() => c.toggleType(cell.id)} title={isCode ? 'Turn into text' : 'Turn into code'}>
          {isCode ? <Type size={13} /> : <Code2 size={13} />}
          {isCode ? 'Text' : 'Code'}
        </button>
        <button type="button" className="nb-tool" onClick={() => c.move(cell.id, -1)} disabled={index === 0} aria-label="Move up" title="Move up">
          <ArrowUp size={13} />
        </button>
        <button type="button" className="nb-tool" onClick={() => c.move(cell.id, 1)} disabled={index === count - 1} aria-label="Move down" title="Move down">
          <ArrowDown size={13} />
        </button>
        <button type="button" className="nb-tool nb-tool-danger" onClick={() => c.remove(cell.id)} aria-label="Delete cell" title="Delete cell">
          <Trash2 size={13} />
        </button>
      </div>
    </div>
  );
});

function RunInfo({ run }: { run: CellRun }) {
  const took = run.durationMs !== undefined ? formatDuration(run.durationMs) : '';
  switch (run.status) {
    case 'ok':
      return (
        <div className="nb-runinfo">
          <Check size={12} style={{ color: 'var(--success)' }} /> {took}
        </div>
      );
    case 'error':
      return (
        <div className="nb-runinfo">
          <X size={12} style={{ color: 'var(--danger)' }} /> Failed{took && ` after ${took}`}
        </div>
      );
    case 'skipped':
      return <div className="nb-runinfo">Not run: an earlier cell failed or the kernel restarted.</div>;
    case 'queued':
      return <div className="nb-runinfo">Waiting for the cells above…</div>;
    case 'running':
      return <div className="nb-runinfo">Running…</div>;
  }
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}
