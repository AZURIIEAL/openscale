import { HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

/** Syntax colours for every code editor, from tokens.css, so they follow the
 * theme. */
export const codeHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: 'var(--code-keyword)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--code-string)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--code-number)' },
  { tag: t.comment, color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--code-function)' },
  { tag: [t.className, t.typeName, t.definition(t.className)], color: 'var(--code-type)' },
  { tag: [t.operator, t.punctuation], color: 'var(--code-operator)' },
  { tag: t.heading, color: 'var(--text-heading)', fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: '700' },
  { tag: [t.link, t.url], color: 'var(--text-link)' },
  { tag: t.monospace, color: 'var(--code-string)' },
]);
