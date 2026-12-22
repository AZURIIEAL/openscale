import type { ReactNode } from 'react';

interface FieldProps {
  label: string;
  /** Helper text; `error` replaces it. */
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}

/** A labelled form control with its helper text or error. */
export function Field({ label, hint, error, className = '', children }: FieldProps) {
  return (
    <label className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <span className="os-label">{label}</span>
      {children}
      {(error || hint) && (
        <span className="text-[12px]" style={{ color: error ? 'var(--danger)' : 'var(--text-muted)' }}>
          {error || hint}
        </span>
      )}
    </label>
  );
}
