import { useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Eraser, Play, RotateCcw, Square, Type } from 'lucide-react';
import { Badge } from '@/shared/design-system/Badge';
import { RunButton } from '@/shared/design-system/RunButton';
import { useNotebookDocument, type SaveState } from '../application/useNotebookDocument';
import type { Cell, CellType } from '../domain/notebook';
import type { KernelStatus } from '../infrastructure/kernelConnection';
import { CellView, type CellCommands } from './CellView';

export interface EditorControls {
  /** Writes pending edits now (before a rename). */
  flush: () => Promise<void>;
  /** Drops pending edits (before a delete), so nothing writes the file back. */
  discard: () => void;
  /** Adds a code cell with `source` below the selected cell and focuses it. */
  insertCode: (source: string) => void;
}

interface NotebookEditorProps {
  path: string;
  projectSlug: string;
  title: string;
  onRename: (to: string) => Promise<string | undefined>;
  register: (controls: EditorControls | null) => void;
}

const KERNEL: Record<KernelStatus, { label: string; tone: 'success' | 'info' | 'warning' | 'danger' }> = {
  idle: { label: 'Python · ready', tone: 'success' },
  busy: { label: 'Python · running', tone: 'info' },
  starting: { label: 'Python · starting', tone: 'warning' },
  connecting: { label: 'Python · connecting', tone: 'warning' },
  restarting: { label: 'Python · restarting', tone: 'warning' },
  disconnected: { label: 'Reconnecting…', tone: 'danger' },
  dead: { label: 'Kernel unavailable', tone: 'danger' },
};

const SAVE_LABEL: Record<SaveState, string> = { saved: 'Saved', unsaved: 'Unsaved changes', saving: 'Saving…', failed: 'Couldn’t save — retrying on next change' };

/** The notebook itself: a toolbar, then the cells. */
export function NotebookEditor({ path, projectSlug, title, onRename, register }: NotebookEditorProps) {
  const doc = useNotebookDocument(path, projectSlug);
  const { state, dispatch } = doc;
  const cells = state.notebook.cells;
  const [editingText, setEditingText] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ id: string; token: number }>();
  const [undo, setUndo] = useState<{ cell: Cell; index: number }>();
  const [confirmRestart, setConfirmRestart] = useState(false);
  const live = useRef({ cells, doc, editingText, selected: state.selected });
  live.current = { cells, doc, editingText, selected: state.selected };

  useEffect(() => {
    register({
      flush: () => live.current.doc.save(),
      discard: () => dispatch({ type: 'discard' }),
      insertCode: (source) => {
        const { doc: d, selected, cells: list } = live.current;
        const id = d.insert(selected ?? list.at(-1)?.id ?? null, 'code', source);
        setFocus({ id, token: Date.now() });
      },
    });
    return () => register(null);
  }, [register, dispatch]);

  // The undo bar goes away on its own.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(undefined), 8000);
    return () => clearTimeout(t);
  }, [undo]);

  const commands: CellCommands = useMemo(() => {
    const now = () => live.current;
    const setEditing = (id: string, on: boolean) =>
      setEditingText((prev) => {
        if (prev.has(id) === on) return prev;
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    const insertAfter = (id: string | null, type: CellType) => {
      const newId = now().doc.insert(id, type);
      if (type === 'markdown') setEditing(newId, true);
      setFocus({ id: newId, token: Date.now() });
      return newId;
    };
    return {
      select: (id) => dispatch({ type: 'select', id }),
      change: (id, source) => dispatch({ type: 'edit', id, source }),
      run: (id, then) => {
        const { cells: list, doc: d } = now();
        const cell = list.find((c) => c.id === id);
        if (!cell) return;
        if (cell.type === 'code') d.run([id]);
        else setEditing(id, false);
        const at = list.findIndex((c) => c.id === id);
        if (then === 'insert') insertAfter(id, 'code');
        else if (then === 'advance') {
          const next = list[at + 1];
          if (next) {
            dispatch({ type: 'select', id: next.id });
            setFocus({ id: next.id, token: Date.now() });
          } else insertAfter(id, 'code');
        }
      },
      move: (id, by) => dispatch({ type: 'move', id, by }),
      remove: (id) => {
        const list = now().cells;
        const index = list.findIndex((c) => c.id === id);
        if (index === -1) return;
        setUndo({ cell: list[index], index });
        dispatch({ type: 'delete', id, replacementId: crypto.randomUUID().slice(0, 8) });
      },
      toggleType: (id) => {
        const cell = now().cells.find((c) => c.id === id);
        if (!cell) return;
        const to = cell.type === 'code' ? 'markdown' : 'code';
        dispatch({ type: 'setType', id, cellType: to });
        setEditing(id, to === 'markdown');
      },
      editText: (id, on) => setEditing(id, on),
      leave: (id, direction) => {
        const list = now().cells;
        const next = list[list.findIndex((c) => c.id === id) + direction];
        if (!next) return;
        if (next.type === 'markdown') setEditing(next.id, true);
        dispatch({ type: 'select', id: next.id });
        setFocus({ id: next.id, token: Date.now() });
      },
      save: () => void now().doc.save(),
    };
  }, [dispatch]);

  const add = (type: CellType, after: string | null) => {
    const id = doc.insert(after, type);
    if (type === 'markdown') setEditingText((prev) => new Set(prev).add(id));
    setFocus({ id, token: Date.now() });
  };

  const busy = Object.values(state.runs).some((r) => r.status === 'queued' || r.status === 'running');
  const kernel = KERNEL[doc.kernelStatus];

  if (doc.loadError) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-[13px]" style={{ color: 'var(--danger)' }}>
        Couldn’t open this notebook: {doc.loadError}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 px-5 py-3" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
        <TitleField title={title} onRename={async (to) => {
          await doc.save();
          return onRename(to);
        }} />
        <span className="text-[12px]" style={{ color: doc.saveState === 'failed' ? 'var(--danger)' : 'var(--text-subtle)' }}>
          {SAVE_LABEL[doc.saveState]}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Badge tone={kernel.tone} dot>
            {kernel.label}
          </Badge>
          {confirmRestart ? (
            <span className="flex items-center gap-2 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              Restart? Variables are lost.
              <button type="button" className="nb-pill" onClick={() => (doc.restart(), setConfirmRestart(false))}>
                Restart
              </button>
              <button type="button" className="nb-pill" onClick={() => setConfirmRestart(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <>
              <button type="button" className="nb-tool" onClick={doc.interrupt} disabled={!busy} title="Stop the running cell" aria-label="Interrupt">
                <Square size={13} /> Stop
              </button>
              <button type="button" className="nb-tool" onClick={() => setConfirmRestart(true)} title="Restart the kernel" aria-label="Restart kernel">
                <RotateCcw size={13} /> Restart
              </button>
              <button type="button" className="nb-tool" onClick={() => dispatch({ type: 'clearOutputs' })} title="Clear every output" aria-label="Clear outputs">
                <Eraser size={13} /> Clear
              </button>
            </>
          )}
          <RunButton onClick={() => doc.run(cells.map((c) => c.id))} disabled={!doc.loaded || doc.kernelStatus === 'dead'} style={{ height: 34, padding: '0 16px' }}>
            <Play size={13} fill="currentColor" /> Run all
          </RunButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto" style={{ background: 'var(--surface-card)' }}>
        <div className="mx-auto max-w-[980px] px-4 pb-10 pt-5 pr-8">
          {!doc.loaded ? (
            <div className="p-8 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Opening…
            </div>
          ) : (
            cells.map((cell, i) => (
              <div key={cell.id}>
                <InsertBar onAdd={(type) => add(type, i === 0 ? null : cells[i - 1].id)} />
                <CellView
                  cell={cell}
                  index={i}
                  count={cells.length}
                  run={state.runs[cell.id]}
                  selected={state.selected === cell.id}
                  editingText={editingText.has(cell.id)}
                  focusToken={focus?.id === cell.id ? focus.token : undefined}
                  commands={commands}
                />
              </div>
            ))
          )}
          {doc.loaded && (
            <div className="nb-insert" data-always="true">
              <button type="button" className="nb-pill" onClick={() => add('code', cells.at(-1)?.id ?? null)}>
                <Code2 size={13} /> Code
              </button>
              <button type="button" className="nb-pill" onClick={() => add('markdown', cells.at(-1)?.id ?? null)}>
                <Type size={13} /> Text
              </button>
              <span className="ml-3 hidden items-center gap-1.5 text-[11.5px] md:flex" style={{ color: 'var(--text-subtle)' }}>
                <kbd className="nb-kbd">Shift</kbd>+<kbd className="nb-kbd">Enter</kbd> run & next
                <span className="mx-1">·</span>
                <kbd className="nb-kbd">Ctrl</kbd>+<kbd className="nb-kbd">Enter</kbd> run
                <span className="mx-1">·</span>
                <kbd className="nb-kbd">Alt</kbd>+<kbd className="nb-kbd">Enter</kbd> run & insert
              </span>
            </div>
          )}
        </div>
      </div>

      {undo && (
        <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-[13px]" style={{ background: 'var(--surface-inverse)', color: 'var(--text-on-inverse)', boxShadow: 'var(--shadow-pop)' }}>
          Cell deleted
          <button
            type="button"
            className="font-semibold"
            style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', textDecoration: 'underline' }}
            onClick={() => {
              dispatch({ type: 'restore', cell: undo.cell, index: undo.index });
              setUndo(undefined);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

function InsertBar({ onAdd }: { onAdd: (type: CellType) => void }) {
  return (
    <div className="nb-insert">
      <span className="nb-insert-line" />
      <button type="button" className="nb-pill" onClick={() => onAdd('code')}>
        <Code2 size={12} /> Code
      </button>
      <button type="button" className="nb-pill" onClick={() => onAdd('markdown')}>
        <Type size={12} /> Text
      </button>
      <span className="nb-insert-line" />
    </div>
  );
}

/** The notebook's name; edit in place, Enter or leaving the field renames. */
function TitleField({ title, onRename }: { title: string; onRename: (to: string) => Promise<string | undefined> }) {
  const [value, setValue] = useState(title);
  const [error, setError] = useState('');
  useEffect(() => setValue(title), [title]);
  const commit = async () => {
    if (value.trim() === title || !value.trim()) {
      setValue(title);
      setError('');
      return;
    }
    const problem = await onRename(value.trim());
    setError(problem ?? '');
    if (problem) setValue(title);
  };
  return (
    <div className="flex min-w-0 flex-col">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setValue(title);
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-label="Notebook name"
        className="min-w-0 rounded-md px-1.5 py-0.5 text-[16px] font-semibold"
        style={{ background: 'transparent', border: '1px solid transparent', color: 'var(--text-heading)', outline: 'none', width: `${Math.max(8, value.length + 2)}ch`, maxWidth: 420 }}
        onFocus={(e) => (e.target.style.borderColor = 'var(--border-default)')}
        onBlurCapture={(e) => (e.target.style.borderColor = 'transparent')}
      />
      {error && (
        <span className="px-1.5 text-[11.5px]" style={{ color: 'var(--danger)' }}>
          {error}
        </span>
      )}
    </div>
  );
}
