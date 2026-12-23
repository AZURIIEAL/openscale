import { useEffect, useMemo, useRef, useState } from 'react';
import { Background, Controls, Handle, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './pipelines.css';
import type { JobDefinition, JobState, PipelineStep } from '../domain/entities';
import { CANVAS_COL_WIDTH as COL_WIDTH, CANVAS_MIN_FIT, CANVAS_ROW_HEIGHT as ROW_HEIGHT, layoutSteps } from '../domain/graph';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { describeParams, runTone, stateLabel } from '../domain/rules';

type StepState = JobState | 'pending' | 'skipped';

interface StepData extends Record<string, unknown> {
  step: PipelineStep;
  label: string;
  stage?: string;
  state?: StepState;
  readOnly: boolean;
}

function StepNode({ data, selected }: NodeProps<Node<StepData>>) {
  const { step, label, stage, state, readOnly } = data;
  return (
    <div className="os-step-node" data-selected={selected} data-state={state}>
      <Handle type="target" position={Position.Left} isConnectable={!readOnly} />
      <div className="flex items-center gap-2">
        <span className="os-font-mono min-w-0 flex-1 truncate text-[13px] font-semibold" style={{ color: 'var(--text-heading)' }}>
          {step.id}
        </span>
        {stage && (
          <span className="shrink-0 text-[12px]" style={{ color: 'var(--text-subtle)' }}>
            {stage}
          </span>
        )}
      </div>
      <div className="mt-0.5 truncate text-[12px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      {state && state !== 'pending' && state !== 'skipped' ? (
        <div className="mt-1">
          <StatusPill status={runTone(state)}>{stateLabel(state)}</StatusPill>
        </div>
      ) : (
        <div className="mt-1 truncate text-[12px]" style={{ color: 'var(--text-subtle)' }} title={describeParams(step.params)}>
          {state === 'skipped' ? 'not started' : describeParams(step.params)}
        </div>
      )}
      <Handle type="source" position={Position.Right} isConnectable={!readOnly} />
    </div>
  );
}

const nodeTypes = { step: StepNode };

/** Never so small that a step's name can't be read: drag to see the rest. */
const FIT = { padding: 0.12, minZoom: CANVAS_MIN_FIT, maxZoom: 1 };

interface PipelineCanvasProps {
  steps: PipelineStep[];
  jobs: JobDefinition[];
  /** The step shown in the side panel. */
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  /** A connection dragged from `from`'s right handle to `to`'s left one. */
  onConnect?: (from: string, to: string) => void;
  onRemoveEdge?: (from: string, to: string) => void;
  /** Per-step run state, for a run's view. */
  states?: Record<string, StepState>;
  readOnly?: boolean;
  height: number;
}

/**
 * A pipeline as a graph: each step a card, each dependency an arrow from
 * the step that runs first. Steps are laid out by depth (a step sits one
 * column after its latest dependency), so the picture is the same for
 * everyone and never needs arranging; editing happens by drawing arrows
 * and in the side panel.
 */
export function PipelineCanvas({ steps, jobs, selected, onSelect, onConnect, onRemoveEdge, states, readOnly = false, height }: PipelineCanvasProps) {
  // The arrow picked for deletion. The graph is drawn from props, so React Flow
  // can't keep this itself.
  const [arrow, setArrow] = useState<string | null>(null);
  const { nodes, edges, shape, columns } = useMemo(() => {
    const pos = layoutSteps(steps);
    const columns = Math.max(0, ...Object.values(pos).map((p) => p.col)) + 1;
    const job = (t: string) => jobs.find((j) => j.type === t);
    const nodes: Node<StepData>[] = steps.map((s) => ({
      id: s.id,
      type: 'step',
      position: { x: pos[s.id].col * COL_WIDTH, y: pos[s.id].row * ROW_HEIGHT },
      data: { step: s, label: job(s.jobType)?.label ?? s.jobType, stage: job(s.jobType)?.stage, state: states?.[s.id], readOnly },
      selected: s.id === selected,
      draggable: false,
      deletable: false,
    }));
    const edges: Edge[] = steps.flatMap((s) =>
      s.dependsOn.map((d) => ({
        id: `${d}->${s.id}`,
        source: d,
        target: s.id,
        deletable: !readOnly,
        selected: !readOnly && `${d}->${s.id}` === arrow,
        animated: states?.[s.id] === 'running' || states?.[s.id] === 'queued',
      })),
    );
    // Re-fit the view when the graph's shape changes, not on every edit.
    const shape = steps.map((s) => `${s.id}<${s.dependsOn.join(',')}`).join(';');
    return { nodes, edges, shape, columns };
  }, [steps, jobs, selected, states, readOnly, arrow]);

  // Fit again when the canvas itself changes size (the step panel opening).
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<Node<StepData>, Edge> | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(() => void flow.current?.fitView(FIT));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  return (
    // Only looked at, a long pipeline scrolls sideways: shrunk to fit it can't
    // be read, and cut off nothing says there is more.
    <div className="overflow-x-auto" tabIndex={readOnly ? 0 : undefined} role={readOnly ? 'group' : undefined} aria-label={readOnly ? 'Steps' : undefined}>
    <div ref={box} style={{ height, minWidth: readOnly ? columns * COL_WIDTH * FIT.minZoom + 48 : undefined }} className="os-flow">
      <ReactFlow
        key={shape}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={FIT}
        onInit={(instance) => {
          flow.current = instance;
        }}
        minZoom={0.3}
        nodesDraggable={false}
        nodesConnectable={!readOnly}
        elementsSelectable
        panOnScroll={false}
        panOnDrag={!readOnly}
        zoomOnScroll={!readOnly}
        preventScrolling={!readOnly}
        nodesFocusable={!readOnly}
        edgesFocusable={!readOnly}
        onEdgesChange={(changes) => {
          for (const c of changes) {
            if (c.type === 'select' && c.selected) setArrow(c.id);
            else if (c.type === 'select') setArrow((id) => (id === c.id ? null : id));
          }
        }}
        // Enter or Space on a focused step picks it, like a click.
        onNodesChange={(changes) => {
          const picked = changes.find((c) => c.type === 'select' && c.selected);
          if (picked?.type === 'select') onSelect?.(picked.id);
        }}
        onNodeClick={(_, node) => onSelect?.(node.id)}
        onPaneClick={() => onSelect?.(null)}
        onConnect={(c: Connection) => c.source && c.target && onConnect?.(c.source, c.target)}
        onEdgesDelete={(removed) => removed.forEach((e) => onRemoveEdge?.(e.source, e.target))}
        deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
      >
        <Background gap={20} size={1} color="var(--border-default)" />
        {!readOnly && <Controls showInteractive={false} />}
      </ReactFlow>
    </div>
    </div>
  );
}
