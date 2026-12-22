import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { PostgreSQL, sql as sqlLanguage } from '@codemirror/lang-sql';
import { bracketMatching, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, placeholder } from '@codemirror/view';
import { codeHighlight } from '@/shared/code/highlight';
import type { CatalogTable } from '../domain/entities';

export interface QueryEditorHandle {
  /** Types text at the cursor, over any selection. */
  insert: (text: string) => void;
}

interface QueryEditorProps {
  sql: string;
  onChange: (sql: string) => void;
  onRun: () => void;
  /** Offered as completions: dataset names, and their columns. */
  tables: CatalogTable[];
  ref: Ref<QueryEditorHandle>;
}

/** DuckDB's dialect is close to PostgreSQL's, and CodeMirror has no other
 * that fits better. */
function language(tables: CatalogTable[]) {
  return sqlLanguage({ dialect: PostgreSQL, schema: Object.fromEntries(tables.map((t) => [t.table, t.columns.map((c) => c.name)])) });
}

/** The query: SQL with syntax colours and completions from the project's
 * datasets. Ctrl/Cmd+Enter runs it. Escape, then Tab, leaves the editor. */
export function QueryEditor({ sql, onChange, onRun, tables, ref }: QueryEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const schema = useRef(new Compartment());
  const callbacks = useRef({ onChange, onRun });
  callbacks.current = { onChange, onRun };

  useImperativeHandle(ref, () => ({
    insert(text) {
      const v = view.current;
      if (!v) return;
      v.dispatch(v.state.replaceSelection(text));
      v.focus();
    },
  }));

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: sql,
        extensions: [
          Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (callbacks.current.onRun(), true) }])),
          lineNumbers(),
          history(),
          closeBrackets(),
          bracketMatching(),
          autocompletion(),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          syntaxHighlighting(codeHighlight),
          schema.current.of(language(tables)),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'SQL query' }),
          placeholder('select * from …'),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) callbacks.current.onChange(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
    // The view is made once; later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: schema.current.reconfigure(language(tables)) });
  }, [tables]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== sql) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: sql } });
  }, [sql]);

  return <div ref={host} className="sql-code" />;
}
