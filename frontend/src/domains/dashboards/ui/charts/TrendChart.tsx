import { useId } from 'react';
import { useThemeStore } from '@/app/theme-store';
import type { ChartVariant } from '@/shared/design-system';
import type { ValueFormat } from '../../domain/rules';
import { ChartFrame, type ChartPoint } from './ChartFrame';

interface TrendChartProps {
  points: ChartPoint[];
  name: string;
  height?: number;
  format: ValueFormat;
}

/** Same grouping idea as BarMark: the Connections screen's chart-style
 * picker was designed for ConsoleBarChart's two-series bars, so on a
 * continuous single-series line these 11 options collapse to the handful
 * that read as genuinely different treatments (fill, stroke, line shape)
 * rather than being drawn identically for no reason. */
function trendTreatment(variant: ChartVariant) {
  switch (variant) {
    case 'grid':
    case 'paired':
    case 'ledger':
      return { area: 'none' as const, strokeWidth: 1.5, dash: undefined, step: false, dots: false };
    case 'block':
      return { area: 'gradient' as const, strokeWidth: 2, dash: undefined, step: true, dots: false };
    case 'ticks':
    case 'split':
      return { area: 'gradient' as const, strokeWidth: 2, dash: '5,4', step: false, dots: false };
    case 'lollipop':
      return { area: 'gradient' as const, strokeWidth: 2, dash: undefined, step: false, dots: true };
    case 'capsule':
      return { area: 'none' as const, strokeWidth: 4, dash: undefined, step: false, dots: false };
    case 'ghost':
      return { area: 'ghost' as const, strokeWidth: 1.5, dash: undefined, step: false, dots: false };
    case 'hatch':
      return { area: 'hatch' as const, strokeWidth: 2, dash: undefined, step: false, dots: false };
    case 'area':
    default:
      return { area: 'gradient' as const, strokeWidth: 2, dash: undefined, step: false, dots: false };
  }
}

/** Rewrites a straight-line point string into a step-after staircase
 * (block variant) -- each segment holds at the previous value until the
 * next x, rather than sloping directly to it. */
function toStepPoints(coords: readonly (readonly [number, number])[]): string {
  const out: string[] = [];
  coords.forEach(([x, y], i) => {
    if (i > 0) out.push(`${x},${coords[i - 1][1]}`);
    out.push(`${x},${y}`);
  });
  return out.join(' ');
}

/** Values over an ordered axis, as a line. Its fill and stroke follow the
 * chart style chosen in Settings. */
export function TrendChart({ points, name, height = 180, format }: TrendChartProps) {
  const chartStyle = useThemeStore((s) => s.chartStyle);
  const { area, strokeWidth, dash, step, dots } = trendTreatment(chartStyle);
  const id = useId();
  const color = 'var(--chart-primary)';

  return (
    <ChartFrame points={points} name={name} height={height} format={format} placement="point">
      {({ points, width, height, active, x, y }) => {
        const coords = points.map((p, i) => [x(i), y(p.value)] as const);
        const line = step ? toStepPoints(coords) : coords.map(([px, py]) => `${px},${py}`).join(' ');
        const marked = dots ? coords.map((_, i) => i) : [coords.length - 1];
        return (
          <svg className="chart-svg" width={width} height={height} aria-hidden="true">
            <defs>
              <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={area === 'ghost' ? 0.08 : 0.22} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
              <pattern id={`${id}-hatch`} patternUnits="userSpaceOnUse" width={5} height={5} patternTransform="rotate(-60)">
                <line x1={0} y1={0} x2={0} y2={5} stroke={color} strokeWidth={1} opacity={0.45} />
              </pattern>
            </defs>
            {area !== 'none' && <polygon points={`${line} ${width},${height} 0,${height}`} fill={`url(#${id}-${area === 'hatch' ? 'hatch' : 'fade'})`} />}
            <polyline
              points={line}
              fill="none"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin={step ? 'miter' : 'round'}
              strokeDasharray={dash}
            />
            {active !== null && <line x1={coords[active][0]} x2={coords[active][0]} y1={0} y2={height} stroke="var(--border-strong)" strokeWidth={1} />}
            {[...new Set(active === null ? marked : [...marked, active])].map((i) => (
              <circle key={i} cx={coords[i][0]} cy={coords[i][1]} r={i === active ? 5 : 4} fill={color} stroke="var(--surface-card)" strokeWidth={2} />
            ))}
          </svg>
        );
      }}
    </ChartFrame>
  );
}
