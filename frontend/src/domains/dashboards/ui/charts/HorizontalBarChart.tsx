import { Fragment } from 'react';
import { useThemeStore } from '@/app/theme-store';
import { axisFor, type ValueFormat } from '../../domain/rules';
import { BarMark } from './BarMark';
import type { ChartPoint } from './ChartFrame';
import './charts.css';

interface HorizontalBarChartProps {
  points: ChartPoint[];
  format: ValueFormat;
}

/** Names with a bar each, for ranked lists. Every value is written out, so
 * there is nothing to hover for. */
export function HorizontalBarChart({ points, format }: HorizontalBarChartProps) {
  const chartStyle = useThemeStore((s) => s.chartStyle);
  const values = points.map((p) => p.value);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || axisFor(values, true).max;
  const zero = (-lo / span) * 100;
  return (
    <dl className="chart-ranked">
      {points.map((p, i) => {
        const down = p.value < 0;
        const room = down ? zero : 100 - zero;
        return (
          <Fragment key={i}>
            <dt title={p.label}>{p.label}</dt>
            <dd className="relative h-4" aria-hidden="true">
              <div style={{ position: 'absolute', inset: 0, left: down ? 0 : `${zero}%`, right: down ? `${100 - zero}%` : 0, transform: down ? 'scaleX(-1)' : undefined }}>
                {p.value !== 0 && <BarMark variant={chartStyle} pct={((Math.abs(p.value) / span) * 10000) / room} orientation="horizontal" />}
              </div>
            </dd>
            <dd className="os-tabular-nums text-right" style={{ color: 'var(--text-heading)' }}>
              {format(p.value)}
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}
