import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

/**
 * Markdown cells and HTML outputs are rendered in the console's own page,
 * so they are always sanitised: no scripts, no event handlers, no <style>
 * (pandas ships one; the editor styles tables itself). Links open in a
 * new tab.
 */
function sanitize(html: string): string {
  const clean = DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'input', 'button'], ADD_ATTR: ['target'] });
  return clean.replace(/<a /g, '<a target="_blank" rel="noopener noreferrer" ');
}

export function MarkdownView({ source, onEdit }: { source: string; onEdit: () => void }) {
  const html = useMemo(() => sanitize(marked.parse(source, { async: false, gfm: true })), [source]);
  if (!source.trim()) {
    return (
      <div className="os-prose nb-md nb-md-empty" onDoubleClick={onEdit}>
        Empty text cell. Double-click to write.
      </div>
    );
  }
  return <div className="os-prose nb-md" onDoubleClick={onEdit} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function HtmlOutput({ html }: { html: string }) {
  const clean = useMemo(() => sanitize(html), [html]);
  return <div className="nb-html" dangerouslySetInnerHTML={{ __html: clean }} />;
}

export function MarkdownOutput({ source }: { source: string }) {
  const clean = useMemo(() => sanitize(marked.parse(source, { async: false, gfm: true })), [source]);
  return <div className="os-prose nb-md" style={{ padding: 0, cursor: 'auto' }} dangerouslySetInnerHTML={{ __html: clean }} />;
}
