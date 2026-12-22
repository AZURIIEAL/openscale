import type { ComponentPropsWithoutRef } from 'react';

type PanelSize = 'default' | 'sm';

interface PanelProps extends ComponentPropsWithoutRef<'div'> {
  /** `sm` has tighter padding, for small cards in a row. */
  size?: PanelSize;
}

const sizeClass: Record<PanelSize, string> = {
  default: 'os-panel',
  sm: 'os-panel-sm',
};

/** The base card. */
export function Panel({ size = 'default', className = '', ...rest }: PanelProps) {
  return <div className={`${sizeClass[size]} ${className}`} {...rest} />;
}
