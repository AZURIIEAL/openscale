import { useId } from 'react';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { CodeEditor, type EditorKeys } from '@/domains/notebooks/ui/CodeEditor';
import { useNotebookList } from '@/domains/notebooks/application/useNotebookList';
import { projectNotebookPaths } from '@/domains/notebooks/domain/tree';
import '@/domains/notebooks/ui/notebook.css';

const noop = () => {};
/** A step's code isn't run from the editor: its keys only edit text. */
const KEYS: EditorKeys = { runAndAdvance: noop, run: noop, runAndInsert: noop, save: noop, leave: noop, escape: noop };

const STARTER = [
  '# openscale.dataset("name") reads a dataset, openscale.sql("...") queries them,',
  '# openscale.save(df, "name") writes one; params holds the pipeline\'s values.',
  '',
].join('\n');

/** A Python step's code, in the notebook editor's code editor. */
export function PythonCodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="nb-code" style={{ minHeight: '9rem', width: '100%', border: '1px solid var(--border-default)' }} data-testid="python-code">
      <CodeEditor value={value} language="python" onChange={onChange} onFocus={noop} keys={KEYS} placeholder={STARTER} />
    </div>
  );
}

/** A notebook step's notebook: one of the project's notebooks, or a typed
 * path (for one that isn't written yet). */
export function NotebookField({ value, onChange, className, style }: { value: string; onChange: (v: string) => void; className: string; style: React.CSSProperties }) {
  const { slug } = useCurrentProject();
  const list = useNotebookList(slug);
  const listId = useId();
  const paths = list.data ? projectNotebookPaths(list.data.tree, list.data.dir) : [];
  return (
    <>
      <input
        className={className}
        style={style}
        list={listId}
        placeholder={list.isLoading ? 'Loading notebooks…' : 'folder/notebook.ipynb'}
        spellCheck={false}
        autoCapitalize="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={listId}>
        {paths.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
      {list.isError && <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Couldn't list the notebooks; type the path.</span>}
    </>
  );
}
