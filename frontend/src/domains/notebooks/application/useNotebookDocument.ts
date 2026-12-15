import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { emptyCell, fromIpynb, initialState, isDirty, notebookReducer, toIpynb, type CellType } from '../domain/notebook';
import { contents } from '../infrastructure/jupyterApi';
import { KernelConnection, type KernelStatus } from '../infrastructure/kernelConnection';

const AUTOSAVE_MS = 1500;
export const newCellId = () => crypto.randomUUID().slice(0, 8);

export type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed';

/**
 * One open notebook: its document (loaded from and autosaved to the
 * notebook server), its kernel, and the commands the editor offers.
 */
export function useNotebookDocument(path: string) {
  const [state, dispatch] = useReducer(notebookReducer, initialState);
  const [loadError, setLoadError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [kernelStatus, setKernelStatus] = useState<KernelStatus>('connecting');
  const kernel = useRef<KernelConnection | null>(null);
  const latest = useRef(state);
  latest.current = state;

  // Load the file and connect its kernel.
  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setLoadError('');
    setKernelStatus('connecting');
    contents
      .read(path)
      .then((raw) => {
        if (cancelled) return;
        const nb = fromIpynb(raw, newCellId);
        if (nb.cells.length === 0) nb.cells.push(emptyCell(newCellId()));
        dispatch({ type: 'load', notebook: nb });
        setSaveState('saved');
        setLoaded(true);
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message));

    let conn: KernelConnection | null = null;
    KernelConnection.open(path)
      .then((k) => {
        if (cancelled) return k.dispose();
        conn = k;
        kernel.current = k;
        k.onStatus((s) => {
          setKernelStatus(s);
          if (s === 'restarting' || s === 'dead') dispatch({ type: 'kernelReset' });
        });
        k.onMessage((msg) => dispatch({ type: 'kernel', msg, now: performance.now() }));
      })
      .catch(() => !cancelled && setKernelStatus('dead'));

    return () => {
      cancelled = true;
      conn?.dispose();
      kernel.current = null;
      // Leaving with unsaved edits: write them now.
      const s = latest.current;
      if (isDirty(s) && s.notebook.cells.length) void contents.write(path, toIpynb(s.notebook));
    };
  }, [path]);

  const save = useCallback(async () => {
    const s = latest.current;
    if (!isDirty(s)) return;
    setSaveState('saving');
    try {
      await contents.write(path, toIpynb(s.notebook));
      dispatch({ type: 'saved', version: s.version });
      setSaveState(latest.current.version === s.version ? 'saved' : 'unsaved');
    } catch {
      setSaveState('failed');
    }
  }, [path]);

  // Autosave a moment after the last change.
  useEffect(() => {
    if (!loaded || !isDirty(state)) return;
    setSaveState((s) => (s === 'saving' ? s : 'unsaved'));
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [state.version, loaded, save]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warn before closing the tab with edits not yet written.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (isDirty(latest.current)) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  /** Runs code cells in order (text cells are just shown). */
  const run = useCallback((ids: string[]) => {
    const k = kernel.current;
    if (!k) return;
    for (const id of ids) {
      const cell = latest.current.notebook.cells.find((c) => c.id === id);
      if (!cell || cell.type !== 'code' || !cell.source.trim()) continue;
      dispatch({ type: 'queue', id, msgId: k.execute(cell.source) });
    }
  }, []);

  const insert = useCallback((after: string | null, cellType: CellType = 'code') => {
    const id = newCellId();
    dispatch({ type: 'insert', after, cellType, id });
    return id;
  }, []);

  return {
    state,
    dispatch,
    loaded,
    loadError,
    saveState,
    save,
    kernelStatus,
    run,
    insert,
    interrupt: () => void kernel.current?.interrupt(),
    restart: () => void kernel.current?.restart(),
  };
}
