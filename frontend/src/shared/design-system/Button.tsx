import type { ComponentPropsWithoutRef } from 'react';

interface ButtonProps extends ComponentPropsWithoutRef<'button'> {
  size?: 'default' | 'sm';
  danger?: boolean;
}

/** Every action that is not the screen's main one; that is RunButton. */
export function Button({ size = 'default', danger = false, className = '', ...rest }: ButtonProps) {
  return <button type="button" className={`os-btn ${size === 'sm' ? 'os-btn-sm' : ''} ${danger ? 'os-btn-danger' : ''} ${className}`} {...rest} />;
}
