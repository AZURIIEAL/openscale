import { useCallback, useEffect, useRef, useState } from 'react';
import { FileCode2, Plus } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { Spinner } from '@/shared/design-system/Spinner';
import { Well } from '@/shared/design-system/Well';
import { useThemeStore } from '@/app/theme-store';
import { useSession } from '@/shared/auth/useAuth';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { jupyterUrl } from '../config';
import { newNotebookPath, notebookEntries, projectNotebookDir, type NotebookEntry } from '../domain/rules';
import { connectJupyter, type JupyterBridge } from '../infrastructure/jupyterBridge';

const headingClass = 'os-font-mono m-0 text-[11px] font-semibold uppercase tracking-[0.08em]';

/**
 * Notebooks: JupyterLab runs the code, but the console owns the screen.
 * The list on the left is the project's own folder (plus the shipped
 * examples); the right side is one notebook at a time, with JupyterLab's
 * menus and side bars hidden and its colours and fonts taken from the
 * console's theme (see infrastructure/jupyterBridge.ts).
 *
 * Jupyter runs arbitrary code next to every project's data, so the gateway
 * lets only instance admins through (/api/auth/check?resource=jupyter).
 */
export function NotebooksScreen() {
  const { user } = useSession();
  if (!user.isInstanceAdmin) {
    return (
      <Panel className="flex max-w-xl flex-col gap-2 p-6">
        <h2 className="m-0 text-lg" style={{ color: 'var(--text-heading)' }}>
          Notebooks are for instance admins
        </h2>
        <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
          Notebooks run code with access to every project on this install, so only the people who administer it can open them. Use the
          SQL Editor to explore this project’s data.
        </p>
      </Panel>
    );
  }
  return <NotebookWorkspace />;
}

function NotebookWorkspace() {
  const { slug } = useCurrentProject();
  const dir = projectNotebookDir(slug);
  const frame = useRef<HTMLIFrameElement>(null);
  const [bridge, setBridge] = useState<JupyterBridge>();
  const [failed, setFailed] = useState('');
  const [own, setOwn] = useState<NotebookEntry[]>([]);
  const [examples, setExamples] = useState<NotebookEntry[]>([]);
  const [current, setCurrent] = useState<string>();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const { themeOverride, visualMode, accentId } = useThemeStore();

  const refresh = useCallback(async (b: JupyterBridge) => {
    await b.ensureDir(dir);
    const [mine, root] = await Promise.all([b.list(dir), b.list('')]);
    setOwn(notebookEntries(mine));
    setExamples(notebookEntries(root));
    return notebookEntries(mine);
  }, [dir]);

  const open = useCallback(
    async (path: string, b = bridge) => {
      if (!b) return;
      await b.open(path);
      setCurrent(path);
    },
    [bridge],
  );

  const onLoad = async () => {
    if (!frame.current) return;
    try {
      const b = await connectJupyter(frame.current);
      await b.applyTheme(useThemeStore.getState().themeOverride === 'dark');
      const mine = await refresh(b);
      if (mine[0]) await open(mine[0].path, b);
      setBridge(b);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
  };

  // Follow the console's theme. The shell sets data-theme in its own
  // effect, which runs after this one, so read the tokens a frame later.
  useEffect(() => {
    if (!bridge) return;
    const id = requestAnimationFrame(() => void bridge.applyTheme(themeOverride === 'dark'));
    return () => cancelAnimationFrame(id);
  }, [bridge, themeOverride, visualMode, accentId]);

  // Switching project: its own folder, and nothing open from the last one.
  useEffect(() => {
    if (!bridge) return;
    setCurrent(undefined);
    void refresh(bridge).then((mine) => mine[0] && open(mine[0].path));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir]);

  const create = async () => {
    if (!bridge) return;
    const result = newNotebookPath(dir, name, own.map((n) => `${n.name}.ipynb`));
    if ('error' in result) {
      setNameError(result.error);
      return;
    }
    setNameError('');
    setName('');
    await bridge.create(result.path);
    setCurrent(result.path);
    await refresh(bridge);
  };

  const showNotebook = bridge && current;

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(220px, 260px) minmax(0, 1fr)', height: 'calc(100vh - 130px)' }}>
      <Panel className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-col gap-2">
          <h3 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
            This project
          </h3>
          {bridge && own.length === 0 && (
            <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              No notebooks yet.
            </span>
          )}
          {own.map((n) => (
            <NotebookItem key={n.path} entry={n} active={n.path === current} onOpen={() => void open(n.path)} />
          ))}
          <form
            className="mt-1 flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <div className="flex gap-1.5">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="New notebook"
                aria-label="New notebook name"
                disabled={!bridge}
                className="os-well min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-[12.5px]"
                style={{ border: 'none', outline: 'none', background: 'transparent', color: 'var(--text-body)' }}
              />
              <ActionButton onClick={() => void create()} disabled={!bridge || !name.trim()} label="Create notebook">
                <Plus size={14} />
              </ActionButton>
            </div>
            {nameError && (
              <span className="text-[12px]" style={{ color: 'var(--danger)' }}>
                {nameError}
              </span>
            )}
          </form>
        </div>
        {examples.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
              Examples
            </h3>
            {examples.map((n) => (
              <NotebookItem key={n.path} entry={n} active={n.path === current} onOpen={() => void open(n.path)} />
            ))}
          </div>
        )}
      </Panel>

      <Panel className="relative min-h-0 overflow-hidden p-0">
        <iframe
          ref={frame}
          src={jupyterUrl()}
          title="Notebook"
          onLoad={() => void onLoad()}
          className="h-full w-full border-0"
          style={{ visibility: showNotebook ? 'visible' : 'hidden' }}
        />
        {!showNotebook && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
            {failed ? (
              <span className="text-[13px]" style={{ color: 'var(--danger)' }}>
                The notebook server isn’t responding ({failed}). Check the openscale-jupyter container on Infrastructure.
              </span>
            ) : !bridge ? (
              <>
                <Spinner />
                <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  Starting notebooks…
                </span>
              </>
            ) : (
              <>
                <span className="text-sm font-medium" style={{ color: 'var(--text-heading)' }}>
                  Pick a notebook, or start a new one
                </span>
                <span className="max-w-sm text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  Notebooks you create here are saved in this project’s own folder.
                </span>
              </>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

function NotebookItem({ entry, active, onOpen }: { entry: NotebookEntry; active: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-current={active} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}>
      <Well className="flex items-center gap-2 px-2.5 py-2" style={active ? { outline: '1.5px solid var(--brand)' } : undefined}>
        <FileCode2 size={14} style={{ color: active ? 'var(--brand)' : 'var(--text-subtle)', flex: '0 0 auto' }} />
        <span className="truncate text-[12.5px]" style={{ color: 'var(--text-body)' }}>
          {entry.name}
        </span>
      </Well>
    </button>
  );
}
