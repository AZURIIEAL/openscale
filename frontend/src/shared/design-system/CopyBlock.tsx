import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { IconButton } from './IconButton';

interface CopyBlockProps {
  /** Says what it is and, if it is secret, what to do with it. */
  label: ReactNode;
  text: string;
  /** Names the button: "Copy link". */
  copyLabel: string;
}

/** Text to take elsewhere: a link, a token, a config snippet. */
export function CopyBlock({ label, text, copyLabel }: CopyBlockProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="os-label">{label}</span>
      <div className="os-well flex items-start gap-2 py-1 pl-3 pr-1">
        <pre className="os-font-mono m-0 min-w-0 flex-1 whitespace-pre-wrap break-all py-2 text-[13px]" style={{ color: 'var(--text-heading)' }}>
          {text}
        </pre>
        <IconButton
          label={copied ? 'Copied' : copyLabel}
          // No clipboard on a plain-http address; the text can still be selected.
          onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true))}
        >
          {copied ? <Check size={16} strokeWidth={1.75} style={{ color: 'var(--success)' }} /> : <Copy size={16} strokeWidth={1.75} />}
        </IconButton>
      </div>
    </div>
  );
}
