import type { ComponentPropsWithoutRef } from 'react';

/** The main action, filled with the accent. One per area of a screen;
 * everything beside it is a Button. */
export function RunButton({ children, className = '', ...rest }: ComponentPropsWithoutRef<'button'>) {
  return (
    <button type="button" className={`os-run-btn ${className}`} {...rest}>
      {children}
    </button>
  );
}
