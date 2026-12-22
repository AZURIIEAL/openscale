import type { ComponentPropsWithoutRef } from 'react';

/** A recessed area inside a card: rows, logs, tables. Form fields use the
 * `os-field` class instead, which has a visible edge. */
export function Well({ className = '', ...rest }: ComponentPropsWithoutRef<'div'>) {
  return <div className={`os-well ${className}`} {...rest} />;
}
