import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { axisFor, shownLabels, type Axis, type ValueFormat } from '../../domain/rules';
import { useChartZoom } from './useChartZoom';
import './charts.css';

export interface ChartPoint {
  label: string;
  value: number;
}

/** What a chart needs to draw its marks, in pixels of the plot. */
export interface Plot {
  points: ChartPoint[];
  width: number;
  height: number;
  axis: Axis;
  /** The point under the pointer or the arrow keys. */
  active: number | null;
  x: (index: number) => number;
  y: (value: number) => number;
}

interface ChartFrameProps {
  points: ChartPoint[];
  /** Said by screen readers, with how many points there are. */
  name: string;
  height: number;
  format: ValueFormat;
  /** `band`: each point owns a slot (bars, measured from zero). `point`:
   * points run edge to edge (lines, fitted to their values). */
  placement: 'band' | 'point';
  children: (plot: Plot) => ReactNode;
}

/**
 * Everything around a chart's marks: the value axis and its lines, the labels
 * that fit, the readout that follows the pointer or the arrow keys, and
 * zooming by dragging across a range. It measures its own width, so marks are
 * drawn at true size.
 */
export function ChartFrame({ points: all, name, height, format, placement, children }: ChartFrameProps) {
  const zoom = useChartZoom(all, (p) => p.label);
  const points = zoom.displayPoints;
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const area = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!area.current) return;
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    watch.observe(area.current);
    return () => watch.disconnect();
  }, []);

  const axis = axisFor(
    points.map((p) => p.value),
    placement === 'band',
  );
  const step = axis.ticks[1] - axis.ticks[0];
  // The readout is finer than the axis it is read against.
  const read = (value: number) => format(value, step / 100);
  const band = width / points.length;
  const x = (i: number) => (placement === 'band' ? (i + 0.5) * band : points.length > 1 ? (i / (points.length - 1)) * width : width / 2);
  const y = (v: number) => height * (1 - (v - axis.min) / (axis.max - axis.min));
  const labels = shownLabels(
    points.map((p) => p.label),
    width,
  );
  const at = active !== null && active < points.length && !zoom.isDragging ? active : null;

  function indexAt(e: PointerEvent<HTMLDivElement>): number {
    const box = e.currentTarget.getBoundingClientRect();
    const share = (e.clientX - box.left) / box.width;
    const i = placement === 'band' ? Math.floor(share * points.length) : Math.round(share * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  }

  function onKeyDown(e: KeyboardEvent) {
    const last = points.length - 1;
    const to = { ArrowRight: Math.min(last, (at ?? -1) + 1), ArrowLeft: Math.max(0, (at ?? last + 1) - 1), Home: 0, End: last }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      setActive(to);
    } else if (e.key === 'Escape') {
      setActive(null);
      zoom.reset();
    }
  }

  const drag = zoom.dragLocalRange;
  const half = placement === 'band' ? band / 2 : 0;
  return (
    <div>
      {zoom.isZoomed && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
          <span className="os-tabular-nums">{zoom.zoomLabel}</span>
          <button type="button" className="os-link" onClick={zoom.reset}>
            Show all
          </button>
        </div>
      )}
      <div className="chart">
        <div className="chart-scale" style={{ height }} aria-hidden="true">
          {/* Sizes the column to the widest value. */}
          {axis.ticks.map((t) => (
            <span key={t} className="chart-scale-size">
              {format(t, step)}
            </span>
          ))}
          {axis.ticks.map((t) => (
            <span key={t} className="chart-tick" style={{ top: y(t) }}>
              {format(t, step)}
            </span>
          ))}
        </div>
        <div
          ref={area}
          className="chart-area"
          style={{ height, cursor: zoom.isDragging ? 'ew-resize' : 'crosshair' }}
          role="img"
          aria-label={`${name}, ${points.length} values. Use the arrow keys to read them.`}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
          onPointerDown={(e) => {
            // On a touch screen a drag scrolls the page; a tap reads a value.
            if (e.pointerType === 'mouse' && e.button === 0) zoom.startDrag(indexAt(e));
            else setActive(indexAt(e));
          }}
          onPointerMove={(e) => (zoom.isDragging ? zoom.updateDrag(indexAt(e)) : setActive(indexAt(e)))}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        >
          {axis.ticks.map((t) => (
            <div key={t} className="chart-line" data-zero={t === 0 && axis.min < 0} style={{ top: y(t) }} />
          ))}
          {width > 0 && children({ points, width, height, axis, active: at, x, y })}
          {drag && <div className="chart-drag" style={{ left: x(drag[0]) - half, width: Math.max(1, x(drag[1]) - x(drag[0]) + 2 * half) }} />}
          {at !== null && (
            <div className="chart-readout" style={{ left: `clamp(48px, ${x(at)}px, calc(100% - 48px))`, top: Math.max(0, y(Math.max(points[at].value, 0 > axis.min ? 0 : axis.min))) }}>
              <strong>{read(points[at].value)}</strong>
              {points[at].label && <span>{points[at].label}</span>}
            </div>
          )}
        </div>
        <div className="chart-labels" aria-hidden="true">
          {points.map((p, i) => {
            if (!labels.has(i)) return null;
            const edge = placement === 'point' && i > 0 && i === points.length - 1 ? 'end' : 'mid';
            return (
              <span key={i} data-edge={edge} style={{ left: x(i) }}>
                {p.label}
              </span>
            );
          })}
        </div>
      </div>
      <span className="sr-only" aria-live="polite">
        {at !== null && `${points[at].label}: ${read(points[at].value)}`}
      </span>
    </div>
  );
}
