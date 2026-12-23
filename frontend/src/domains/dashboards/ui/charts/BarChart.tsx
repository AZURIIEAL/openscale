import { useThemeStore } from '@/app/theme-store';
import type { ValueFormat } from '../../domain/rules';
import { BarMark } from './BarMark';
import { ChartFrame, type ChartPoint } from './ChartFrame';

interface BarChartProps {
  points: ChartPoint[];
  name: string;
  height?: number;
  format: ValueFormat;
}

/** Bars side by side, up from zero or down from it. They take the chart
 * style chosen in Settings. */
export function BarChart({ points, name, height = 180, format }: BarChartProps) {
  const chartStyle = useThemeStore((s) => s.chartStyle);
  return (
    <ChartFrame points={points} name={name} height={height} format={format} placement="band">
      {({ points, width, axis, active, x, y }) => {
        const slot = width / points.length;
        const thick = Math.max(1, Math.min(28, slot - (slot > 6 ? 2 : slot * 0.2)));
        const zero = y(0);
        return points.map((p, i) => {
          const down = p.value < 0;
          // The space a bar on this side of zero can fill.
          const room = down ? y(axis.min) - zero : zero;
          const length = Math.abs(y(p.value) - zero);
          return (
            <div
              key={i}
              style={{
                position: 'absolute',
                left: x(i) - thick / 2,
                width: thick,
                top: down ? zero : 0,
                height: room,
                transform: down ? 'scaleY(-1)' : undefined,
              }}
            >
              {p.value !== 0 && <BarMark variant={chartStyle} pct={(length / room) * 100} dimmed={active !== null && active !== i} orientation="vertical" />}
            </div>
          );
        });
      }}
    </ChartFrame>
  );
}
