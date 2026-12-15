import { useEffect, useRef } from 'react';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';

/** Syntax colours from notebook.css, so they follow the console's theme. */
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--nb-keyword)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--nb-string)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--nb-number)' },
  { tag: t.comment, color: 'var(--nb-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--nb-function)' },
  { tag: [t.className, t.typeName, t.definition(t.className)], color: 'var(--nb-type)' },
  { tag: [t.operator, t.punctuation], color: 'var(--nb-operator)' },
  { tag: t.heading, color: 'var(--text-heading)', fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700' },
  { tag: [t.link, t.url], color: 'var(--text-link)' },
  { tag: t.monospace, color: 'var(--nb-string)' },
]);

export interface EditorKeys {
  /** Shift+Enter */
  runAndAdvance: () => void;
  /** Ctrl/Cmd+Enter */
  run: () => void;
  /** Alt+Enter */
  runAndInsert: () => void;
  /** Ctrl/Cmd+S */
  save: () => void;
  /** Arrow up on the first line / down on the last: the neighbouring cell. */
  leave: (direction: -1 | 1) => void;
  escape: () => void;
}

interface CodeEditorProps {
  value: string;
  language: 'python' | 'markdown';
  onChange: (value: string) => void;
  onFocus: () => void;
  keys: EditorKeys;
  autoFocus?: boolean;
  placeholder?: string;
  /** Set to focus the editor from outside (a new cell, arrow navigation). */
  focusToken?: number;
}

/** One cell's CodeMirror editor. The view is made once; outside changes
 * to `value` (a reload) are applied without losing the cursor otherwise. */
export function CodeEditor({ value, language, onChange, onFocus, keys, autoFocus, placeholder, focusToken }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const callbacks = useRef({ onChange, onFocus, keys });
  callbacks.current = { onChange, onFocus, keys };

  useEffect(() => {
    const k = () => callbacks.current.keys;
    const atEdge = (v: EditorView, dir: -1 | 1) => {
      const sel = v.state.selection.main;
      if (!sel.empty) return false;
      const line = v.state.doc.lineAt(sel.head);
      return dir === -1 ? line.number === 1 : line.number === v.state.doc.lines;
    };
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          Prec.highest(
            keymap.of([
              { key: 'Shift-Enter', run: () => (k().runAndAdvance(), true) },
              { key: 'Mod-Enter', run: () => (k().run(), true) },
              { key: 'Alt-Enter', run: () => (k().runAndInsert(), true) },
              { key: 'Mod-s', run: () => (k().save(), true), preventDefault: true },
              { key: 'Escape', run: (ed) => (ed.contentDOM.blur(), k().escape(), true) },
              { key: 'ArrowUp', run: (ed) => (atEdge(ed, -1) ? (k().leave(-1), true) : false) },
              { key: 'ArrowDown', run: (ed) => (atEdge(ed, 1) ? (k().leave(1), true) : false) },
            ]),
          ),
          history(),
          closeBrackets(),
          bracketMatching(),
          indentOnInput(),
          indentUnit.of('    '),
          EditorState.tabSize.of(4),
          autocompletion({ activateOnTyping: false }),
          keymap.of([...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          syntaxHighlighting(highlight),
          language === 'python' ? python() : markdown(),
          EditorView.lineWrapping,
          placeholder ? placeholderExt(placeholder) : [],
          EditorView.updateListener.of((u) => {
            if (u.docChanged) callbacks.current.onChange(u.state.doc.toString());
            if (u.focusChanged && u.view.hasFocus) callbacks.current.onFocus();
          }),
        ],
      }),
    });
    view.current = v;
    if (autoFocus) v.focus();
    return () => v.destroy();
    // The view is made once per mount; language changes remount (keyed by the parent).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  useEffect(() => {
    if (focusToken) view.current?.focus();
  }, [focusToken]);

  return <div ref={host} className="nb-editor" />;
}
