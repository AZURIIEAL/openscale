import type { InputHTMLAttributes, ReactNode } from 'react';
import { Field as LabelledField } from '@/shared/design-system/Field';
import { Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { Wordmark } from '@/shared/layout/Wordmark';
import { inputClass } from './formStyles';

/** The centered card every signed-out screen uses (setup, sign-in,
 * invitation, password reset), outside the app shell. */
export function AuthFrame({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4 sm:p-6">
      <Panel className="flex w-full max-w-md flex-col gap-5 p-5 sm:p-7">
        <div>
          <Wordmark size={22} />
          <h1 className="m-0 mt-6 text-xl font-semibold" style={{ color: 'var(--text-heading)' }}>
            {title}
          </h1>
          {intro && (
            <p className="m-0 mt-1.5" style={{ color: 'var(--text-muted)' }}>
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
    <LabelledField label={label} hint={hint} error={error}>
      <input className={inputClass} aria-invalid={error ? true : undefined} {...input} />
    </LabelledField>
  );
}

export function FormError({ message }: { message: string }) {
  return message ? <Notice>{message}</Notice> : null;
}
