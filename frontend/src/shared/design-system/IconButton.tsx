import type { ComponentPropsWithoutRef } from 'react';

interface IconButtonProps extends ComponentPropsWithoutRef<'button'> {
  variant?: 'default' | 'crit';
  label: string;
}

/** Icon-only button (restart, stop, edit in list rows); `label` names it. */
export function IconButton({ variant = 'default', label, className = '', ...rest }: IconButtonProps) {
  const variantClass = variant === 'crit' ? 'os-icon-btn-crit' : '';
  return (
    <button type="button" aria-label={label} title={label} className={`os-icon-btn ${variantClass} ${className}`} {...rest} />
  );
}
