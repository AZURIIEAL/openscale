import type { InputHTMLAttributes, ReactNode } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { inputClass, inputStyle } from './formStyles';

/** The centered card every signed-out screen uses (setup, sign-in,
 * invitation, password reset), outside the app shell. */
export function AuthFrame({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Panel className="flex w-full max-w-md flex-col gap-5 p-7">
        <div>
          <div style={{ fontSize: 21, fontWeight: 800, letterSpacing: '-0.03em', color: 'var(--text-heading)', lineHeight: 1 }}>
            <span style={{ color: 'var(--brand)', fontWeight: 500 }}>[</span>
            OpenScale
            <span style={{ color: 'var(--brand)', fontWeight: 500 }}>]</span>
          </div>
          <span className="os-font-mono mt-5 block text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
            {eyebrow}
          </span>
          <h1 className="m-0 mt-1 text-lg" style={{ color: 'var(--text-heading)' }}>
            {title}
          </h1>
          {intro && (
            <p className="m-0 mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
              {intro}
            </p>
          )}
        </div>
        {children}
      </Panel>
    </main>
  );
}


/** A labelled input with an optional hint or error under it. */
export function Field({ label, hint, error, ...input }: { label: string; hint?: string; error?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1">
      <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
        {label}
      </span>
      <input className={inputClass} style={inputStyle} {...input} />
      {(error || hint) && (
        <span className="text-[12px]" style={{ color: error ? 'var(--danger)' : 'var(--text-muted)' }}>
          {error || hint}
        </span>
      )}
    </label>
  );
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="m-0 text-[13px]" style={{ color: 'var(--danger)' }}>
      {message}
    </p>
  );
}
