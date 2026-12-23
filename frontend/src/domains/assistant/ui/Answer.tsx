import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

const TAGS = ['p', 'br', 'hr', 'strong', 'em', 'del', 'code', 'pre', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td'];

/**
 * A model's answer, formatted. Text only: no images, links or attributes. A
 * value inside a dataset can steer what the model writes, and an image
 * address would carry project data out of the install just by being shown.
 */
export function Answer({ text }: { text: string }) {
  const html = useMemo(
    () => DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }), { ALLOWED_TAGS: TAGS, ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false }),
    [text],
  );
  return <div className="os-prose overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />;
}
