import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useInternalNode,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { useReducedMotion } from 'framer-motion';
import '@xyflow/react/dist/style.css';
import {
  NODE_SIZE,
  densityFor,
  edgeBends,
  edgeKind,
  edgePath,
  layoutNetwork,
  placeLabels,
  pointAt,
  type Canvas,
  type Density,
  type EdgeKind,
  type Point,
} from '../lib/graph';
import { formatPaise, formatShortPaise, formatSigned, initialsOf } from '../lib/format';
import { saveBlob } from '../lib/api';
import type { NetworkEdge, NetworkNode } from '../lib/types';

/** Paise already offset per invoice in the current view. */
export type Applied = Record<string, number>;

export const fullOffsets = (edges: NetworkEdge[]): Applied => Object.fromEntries(edges.map((e) => [e.invoice_id, e.offset_amount]));

export const EDGE_COLOR: Record<EdgeKind | 'offset', string> = {
  outstanding: '#2455F5',
  offset: '#00A878',
  restricted: '#F59E0B',
  disputed: '#E5484D',
  settled: '#CDD5E1',
};

const shortSigned = (v: number, c: string) => (v > 0 ? `+${formatShortPaise(v, c)}` : formatShortPaise(v, c).replace('-', '−'));

/* ---------- Node ---------- */

interface NodeData extends Record<string, unknown> {
  node: NetworkNode;
  payable: number;
  receivable: number;
  offsetLeft: number;
  density: Density;
  selected: boolean;
  dimmed: boolean;
  emphasis: 'none' | 'cycle' | 'waiting';
}
type BizNode = Node<NodeData, 'business'>;

const participation = (n: NetworkNode) =>
  n.is_withdrawn ? { text: 'Not participating', dot: '#E5484D' } : n.settlement_limit !== null ? { text: 'Limited', dot: '#F59E0B' } : { text: 'Participating', dot: '#00A878' };

const BusinessNode = React.memo(({ data }: NodeProps<BizNode>) => {
  const { node, density, selected, dimmed, emphasis, payable, receivable, offsetLeft } = data;
  const size = NODE_SIZE[density];
  const net = receivable - payable;
  const p = participation(node);
  const ring = selected
    ? 'border-brand shadow-[0_0_0_3px_rgb(36_85_245/0.16)]'
    : emphasis === 'cycle'
      ? 'border-positive shadow-[0_0_0_3px_rgb(0_168_120/0.14)]'
      : emphasis === 'waiting'
        ? 'border-warn shadow-[0_0_0_3px_rgb(245_158_11/0.16)]'
        : 'border-line-strong hover:border-[#94a3b8]';
  const netTone = net > 0 ? 'text-positive-ink' : net < 0 ? 'text-risk-ink' : 'text-muted';
  const handles = (
    <>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!pointer-events-none !opacity-0" />
      <Handle type="target" position={Position.Left} isConnectable={false} className="!pointer-events-none !opacity-0" />
    </>
  );
  const initials = (
    <span
      className={`num grid shrink-0 place-items-center rounded-[9px] font-semibold text-white ${density === 'medium' ? 'size-8 text-[13px]' : 'size-8 text-xs'} ${
        node.is_withdrawn ? 'bg-[#94a3b8]' : emphasis === 'cycle' ? 'bg-positive-ink' : 'bg-ink'
      }`}
    >
      {initialsOf(node.business_name)}
    </span>
  );

  if (density === 'dot') {
    return (
      <div className={`relative ${dimmed ? 'opacity-25' : ''}`} style={{ width: size.w, height: size.h }} title={node.business_name}>
        <div className={`grid size-full place-items-center rounded-full border-2 bg-white transition-[border-color,box-shadow] duration-200 ${ring}`}>
          <span
            className={`num grid size-[44px] place-items-center rounded-full text-[17px] font-semibold text-white ${
              node.is_withdrawn ? 'bg-[#94a3b8]' : emphasis === 'cycle' ? 'bg-positive-ink' : emphasis === 'waiting' ? 'bg-warn-ink' : 'bg-ink'
            }`}
          >
            {node.business_id.length <= 3 ? node.business_id : initialsOf(node.business_name)}
          </span>
        </div>
        {handles}
      </div>
    );
  }

  if (density === 'medium') {
    return (
      <div className={`rounded-[14px] border bg-white px-3 py-2.5 transition-[border-color,box-shadow] duration-200 ${ring} ${dimmed ? 'opacity-25' : ''}`} style={{ width: size.w, height: size.h }}>
        <div className="flex items-center gap-2">
          {initials}
          <span className="line-clamp-2 min-w-0 text-[14px] font-semibold leading-[1.15] tracking-[-0.01em]">{node.business_name}</span>
          <span className="ml-auto size-2 shrink-0 self-start rounded-full" style={{ background: p.dot }} title={p.text} />
        </div>
        <div className="mt-2 flex items-baseline justify-between gap-1 text-[13px]">
          <span className="num text-muted" title="Payables">
            {formatShortPaise(payable, node.currency)}
          </span>
          <span className={`num font-semibold ${netTone}`} title="Net position">
            {shortSigned(net, node.currency)}
          </span>
        </div>
        {handles}
      </div>
    );
  }

  return (
    <div className={`rounded-[16px] border bg-white transition-[border-color,box-shadow] duration-200 ${ring} ${dimmed ? 'opacity-25' : ''}`} style={{ width: size.w, height: size.h }}>
      <div className="flex items-center gap-2.5 px-3.5 pt-3">
        {initials}
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-semibold leading-tight tracking-[-0.01em]" title={node.business_name}>
            {node.business_name}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
            <span className="size-1.5 rounded-full" style={{ background: p.dot }} />
            {p.text}
          </span>
        </span>
      </div>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-line px-3.5 pt-2 text-[12px] leading-tight">
        {(
          [
            ['Payable', formatPaise(payable, node.currency), 'text-ink'],
            ['Receivable', formatPaise(receivable, node.currency), 'text-ink'],
            ['Net position', formatSigned(net, node.currency), netTone],
            ['Can offset', formatPaise(offsetLeft, node.currency), offsetLeft > 0 ? 'text-positive-ink' : 'text-muted'],
          ] as const
        ).map(([k, v, tone]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted">{k}</dt>
            <dd className={`num text-[13px] font-semibold ${tone}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {handles}
    </div>
  );
});
BusinessNode.displayName = 'BusinessNode';

/* ---------- Edge ---------- */

interface EdgeData extends Record<string, unknown> {
  edge: NetworkEdge;
  bend: number;
  density: Density;
  applied: number;
  labelAt: number | null;
  showLabel: boolean;
  dimmed: boolean;
  active: boolean;
  particles: boolean;
  onPick?: (e: NetworkEdge) => void;
}
type InvEdge = Edge<EdgeData, 'invoice'>;

const centre = (n: ReturnType<typeof useInternalNode>, density: Density): Point | null => {
  if (!n) return null;
  const s = NODE_SIZE[density];
  return { x: n.internals.positionAbsolute.x + s.w / 2, y: n.internals.positionAbsolute.y + s.h / 2 };
};

const InvoiceEdge = React.memo(({ source, target, data }: EdgeProps<InvEdge>) => {
  const sn = useInternalNode(source);
  const tn = useInternalNode(target);
  if (!data) return null;
  const { edge, bend, density, applied, labelAt, showLabel, dimmed, active, particles, onPick } = data;
  const a = centre(sn, density);
  const b = centre(tn, density);
  if (!a || !b) return null;

  const path = edgePath(a, b, bend, NODE_SIZE[density], density === 'dot');
  const kind = edgeKind(edge);
  const left = edge.outstanding_amount - applied;
  const gone = left <= 0;
  const color = active ? EDGE_COLOR.offset : EDGE_COLOR[kind];
  // While obligations are outstanding, the green portion of the line is the share that can be offset.
  const share = applied === 0 && !active && edge.outstanding_amount > 0 ? edge.offset_amount / edge.outstanding_amount : 0;
  const width = density === 'dot' ? (active ? 3.5 : 2) : active ? 3.25 : 2.25;
  const p = pointAt(path, labelAt ?? 0.5);

  return (
    <>
      <g style={{ opacity: gone ? 0 : dimmed ? 0.1 : 1, transition: 'opacity 420ms' }} pointerEvents={gone ? 'none' : undefined}>
        <path d={path.d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={kind === 'disputed' || kind === 'restricted' ? '6 6' : undefined} style={{ transition: 'stroke 250ms, stroke-width 250ms' }} />
        {share > 0 && <path d={path.d} fill="none" stroke={EDGE_COLOR.offset} strokeWidth={width} strokeLinecap="butt" pathLength={1} strokeDasharray={`${share} 1`} />}
        <path d="M-2-6 9 0-2 6z" fill={active || share >= 1 ? EDGE_COLOR.offset : color} transform={`translate(${path.b.x} ${path.b.y}) rotate(${path.angle})`} />
        {particles && !gone && !dimmed && (
          <circle r={density === 'dot' ? 4.5 : 3.5} fill={active || share >= 1 ? EDGE_COLOR.offset : color}>
            <animateMotion dur={active ? '1.6s' : '3.4s'} repeatCount="indefinite" path={path.d} keyPoints="0.04;0.92" keyTimes="0;1" calcMode="linear" />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.8;1" dur={active ? '1.6s' : '3.4s'} repeatCount="indefinite" />
          </circle>
        )}
        <path d={path.d} fill="none" stroke="transparent" strokeWidth={18} className="cursor-pointer" />
      </g>
      {showLabel && (labelAt !== null || active) && (
        <EdgeLabelRenderer>
          <button
            type="button"
            tabIndex={gone ? -1 : 0}
            onClick={(ev) => {
              ev.stopPropagation();
              onPick?.(edge);
            }}
            aria-label={`Invoice ${edge.invoice_number}, ${formatPaise(left, edge.currency)} outstanding`}
            style={{ transform: `translate(-50%,-50%) translate(${p.x}px,${p.y}px)`, opacity: gone || dimmed ? 0 : 1, pointerEvents: gone || dimmed || !onPick ? 'none' : 'all', zIndex: active ? 5 : 1 }}
            className={`nodrag nopan num absolute whitespace-nowrap rounded-full border bg-white font-semibold transition-[opacity,border-color] duration-300 hover:border-ink ${
              density === 'card' ? 'h-7 px-2.5 text-[13px]' : 'h-6 px-2 text-[13px]'
            } ${active || share > 0 ? 'border-[#9adbc8]' : kind === 'disputed' ? 'border-[#f3b6b8] text-risk-ink' : kind === 'restricted' ? 'border-[#f8d391] text-warn-ink' : 'border-line-strong'}`}
          >
            {density === 'card' ? formatPaise(left, edge.currency) : formatShortPaise(left, edge.currency)}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
InvoiceEdge.displayName = 'InvoiceEdge';

const nodeTypes = { business: BusinessNode };
const edgeTypes = { invoice: InvoiceEdge };

/* ---------- Graph ---------- */

export interface NetworkGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  resetLayout: () => void;
  exportPng: (filename: string, title: string) => Promise<void>;
}

interface Props {
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  applied?: Applied;
  /** Invoices drawn in emerald, with everything else dimmed. */
  highlight?: Set<string> | null;
  /** Businesses to emphasise when there is no invoice highlight. */
  focusNodes?: { ids: Set<string>; tone: 'cycle' | 'waiting' } | null;
  selectedNodeId?: string | null;
  selectedEdgeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (id: string | null) => void;
  interactive?: boolean;
  density?: Density;
  minimap?: boolean;
  padding?: number;
  /** Keeps nodes clear of the overlaid legend and control bar. */
  overlays?: boolean;
  handleRef?: React.Ref<NetworkGraphHandle>;
}

const Inner: React.FC<Props> = ({
  nodes, edges, applied = {}, highlight = null, focusNodes = null, selectedNodeId = null, selectedEdgeId = null,
  onSelectNode, onSelectEdge, interactive = true, density: forced, minimap = false, padding = 0.08, overlays = false, handleRef,
}) => {
  const wrap = useRef<HTMLDivElement>(null);
  const flow = useReactFlow<BizNode, InvEdge>();
  const reduced = useReducedMotion();
  const [canvas, setCanvas] = useState<Canvas>('wide');
  const [hovered, setHovered] = useState<string | null>(null);
  const density = forced ?? densityFor(nodes.length);
  const size = NODE_SIZE[density];

  // Only the shape of the network affects the layout, so refreshed amounts never move nodes.
  const shape = JSON.stringify([nodes.map((n) => n.business_id), edges.map((e) => [e.invoice_id, e.debtor_id, e.creditor_id])]);
  const layout = useMemo(() => {
    const [ids, es] = JSON.parse(shape) as [string[], Array<[string, string, string]>];
    return layoutNetwork(ids, es.map(([, a, b]) => [a, b]), density, canvas);
  }, [shape, density, canvas]);
  const bends = useMemo(() => edgeBends(edges, layout), [shape, layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = useMemo(
    () => placeLabels(edges, layout, bends, size, density === 'card' ? { w: 88, h: 28 } : { w: 68, h: 24 }, density === 'dot'),
    [layout, bends, size, density] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const cycleNodes = useMemo(() => {
    if (!highlight?.size) return null;
    const s = new Set<string>();
    edges.forEach((e) => {
      if (highlight.has(e.invoice_id)) {
        s.add(e.debtor_id);
        s.add(e.creditor_id);
      }
    });
    return s;
  }, [highlight, edges]);

  const perNode = useMemo(() => {
    const m = new Map(nodes.map((n) => [n.business_id, { out: 0, in: 0 }]));
    edges.forEach((e) => {
      const a = applied[e.invoice_id] ?? 0;
      if (!a) return;
      const d = m.get(e.debtor_id);
      const c = m.get(e.creditor_id);
      if (d) d.out += a;
      if (c) c.in += a;
    });
    return m;
  }, [nodes, edges, applied]);

  const built = useMemo<BizNode[]>(
    () =>
      nodes.map((n) => {
        const p = layout[n.business_id] ?? { x: 0, y: 0 };
        const off = perNode.get(n.business_id)!;
        const inCycle = cycleNodes?.has(n.business_id) ?? false;
        const focused = focusNodes?.ids.has(n.business_id) ?? false;
        return {
          id: n.business_id,
          type: 'business',
          position: { x: p.x - size.w / 2, y: p.y - size.h / 2 },
          width: size.w,
          height: size.h,
          // Declared up front: edges vanish if React Flow has to re-measure replaced nodes.
          measured: { width: size.w, height: size.h },
          handles: [
            { type: 'source', position: Position.Right, x: size.w, y: size.h / 2, width: 1, height: 1 },
            { type: 'target', position: Position.Left, x: 0, y: size.h / 2, width: 1, height: 1 },
          ],
          draggable: interactive,
          selectable: interactive,
          focusable: interactive,
          ariaLabel: n.business_name,
          data: {
            node: n,
            payable: n.outgoing_before - off.out,
            receivable: n.incoming_before - off.in,
            offsetLeft: Math.max(0, n.outgoing_offset - off.out),
            density,
            selected: selectedNodeId === n.business_id,
            dimmed: cycleNodes ? !inCycle : focusNodes ? !focused : false,
            emphasis: cycleNodes ? (inCycle ? 'cycle' : 'none') : focused ? focusNodes!.tone : 'none',
          },
        };
      }),
    [nodes, layout, perNode, cycleNodes, focusNodes, size, interactive, density, selectedNodeId]
  );

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<BizNode>(built);
  const layoutRef = useRef(layout);
  useEffect(() => {
    const moved = layoutRef.current !== layout;
    layoutRef.current = layout;
    // Keep positions the user has dragged unless the layout itself changed.
    setRfNodes((prev) => {
      if (moved) return built;
      const at = new Map(prev.map((n) => [n.id, n.position]));
      return built.map((n) => ({ ...n, position: at.get(n.id) ?? n.position }));
    });
  }, [built, layout, setRfNodes]);

  const pickEdge = useCallback((e: NetworkEdge) => onSelectEdge?.(e.invoice_id), [onSelectEdge]);
  const rfEdges = useMemo<InvEdge[]>(
    () =>
      edges
        .filter((e) => e.outstanding_amount > 0)
        .map((e) => {
          const active = Boolean(highlight?.has(e.invoice_id)) || selectedEdgeId === e.invoice_id;
          const touching = [selectedNodeId, hovered].some((id) => id && (id === e.debtor_id || id === e.creditor_id));
          return {
            id: e.invoice_id,
            source: e.debtor_id,
            target: e.creditor_id,
            type: 'invoice',
            focusable: false,
            zIndex: active ? 2 : 0,
            data: {
              edge: e,
              bend: bends[e.invoice_id] ?? 0,
              density,
              applied: applied[e.invoice_id] ?? 0,
              labelAt: labels[e.invoice_id] ?? null,
              showLabel: density !== 'dot' || (interactive && (active || touching)),
              dimmed: highlight?.size ? !highlight.has(e.invoice_id) : density === 'dot' && (selectedNodeId || hovered) ? !touching : false,
              active: Boolean(highlight?.has(e.invoice_id)),
              particles: !reduced && (density !== 'dot' || Boolean(highlight?.has(e.invoice_id)) || touching),
              onPick: onSelectEdge ? pickEdge : undefined,
            },
          };
        }),
    [edges, highlight, selectedEdgeId, selectedNodeId, hovered, bends, density, applied, labels, reduced, onSelectEdge, pickEdge]
  );

  const fit = useCallback((duration = 260) => {
    // Controls sit down the right side on wide screens and along the top on narrow ones.
    const wide = window.matchMedia('(min-width: 1024px)').matches;
    const room = overlays ? { left: '20px', bottom: '60px', right: wide ? '72px' : '20px', top: wide ? '24px' : '68px' } as const : padding;
    void flow.fitView({ padding: room, duration: reduced ? 0 : duration, maxZoom: 1.15 });
  }, [flow, padding, overlays, reduced]);

  useEffect(() => {
    const t = window.setTimeout(() => fit(), 60);
    return () => window.clearTimeout(t);
  }, [layout, fit]);

  // Covers window resize, sidebar collapse, side panels and fullscreen in one place.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let t = 0;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      const ratio = width / height;
      setCanvas(ratio < 0.95 ? 'portrait' : ratio < 1.35 ? 'square' : 'wide');
      window.clearTimeout(t);
      t = window.setTimeout(() => fit(180), 90);
    });
    ro.observe(el);
    return () => {
      window.clearTimeout(t);
      ro.disconnect();
    };
  }, [fit]);

  useImperativeHandle(
    handleRef,
    () => ({
      zoomIn: () => void flow.zoomIn({ duration: 180 }),
      zoomOut: () => void flow.zoomOut({ duration: 180 }),
      fit: () => fit(),
      resetLayout: () => {
        setRfNodes(built);
        window.setTimeout(() => fit(), 30);
      },
      exportPng: (filename, title) => {
        const positions = Object.fromEntries(
          flow.getNodes().map((n) => [n.id, { x: n.position.x + size.w / 2, y: n.position.y + size.h / 2 }])
        );
        return exportPng({ nodes, edges, applied, positions, bends, labels, density, filename, title });
      },
    }),
    [flow, fit, built, setRfNodes, nodes, edges, applied, bends, labels, density, size]
  );

  return (
    <div ref={wrap} className="h-full w-full">
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => onSelectNode?.(n.id)}
        onEdgeClick={(_, e) => onSelectEdge?.(e.id)}
        onPaneClick={() => {
          onSelectNode?.(null);
          onSelectEdge?.(null);
        }}
        onNodeMouseEnter={density === 'dot' && interactive ? (_, n) => setHovered(n.id) : undefined}
        onNodeMouseLeave={density === 'dot' && interactive ? () => setHovered(null) : undefined}
        onNodesDelete={undefined}
        deleteKeyCode={null}
        nodesConnectable={false}
        nodesDraggable={interactive}
        elementsSelectable={interactive}
        panOnDrag={interactive}
        zoomOnScroll={false}
        zoomOnPinch={interactive}
        zoomOnDoubleClick={interactive}
        preventScrolling={false}
        minZoom={0.12}
        maxZoom={2.2}
        fitView
        fitViewOptions={{ padding, maxZoom: 1.15 }}
      >
        {interactive && <Background variant={BackgroundVariant.Dots} gap={24} size={1.4} color="#D8DFEA" />}
        {minimap && (
          <MiniMap
            pannable
            zoomable
            position="bottom-right"
            style={{ width: 168, height: 104 }}
            nodeColor={(n) => ((n.data as NodeData).node.is_withdrawn ? '#94A3B8' : (n.data as NodeData).emphasis === 'cycle' ? '#00A878' : '#0B1324')}
            nodeBorderRadius={density === 'dot' ? 99 : 14}
            maskColor="rgb(240 243 248 / 0.7)"
          />
        )}
      </ReactFlow>
    </div>
  );
};

export const NetworkGraph: React.FC<Props> = (props) => (
  <ReactFlowProvider>
    <Inner {...props} />
  </ReactFlowProvider>
);

/* ---------- PNG export ---------- */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

async function exportPng(o: {
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  applied: Applied;
  positions: Record<string, Point>;
  bends: Record<string, number>;
  labels: Record<string, number | null>;
  density: Density;
  filename: string;
  title: string;
}): Promise<void> {
  const size = NODE_SIZE[o.density];
  const pts = Object.values(o.positions);
  const pad = 70;
  const minX = Math.min(...pts.map((p) => p.x)) - size.w / 2 - pad;
  const minY = Math.min(...pts.map((p) => p.y)) - size.h / 2 - pad - 50;
  const w = Math.max(...pts.map((p) => p.x)) + size.w / 2 + pad - minX;
  const h = Math.max(...pts.map((p) => p.y)) + size.h / 2 + pad + 30 - minY;
  const mono = "'JetBrains Mono',Consolas,monospace";
  const sans = "Geist,Inter,'Segoe UI',sans-serif";

  const edgeSvg = o.edges
    .map((e) => {
      const left = e.outstanding_amount - (o.applied[e.invoice_id] ?? 0);
      const [a, b] = [o.positions[e.debtor_id], o.positions[e.creditor_id]];
      if (left <= 0 || !a || !b) return '';
      const p = edgePath(a, b, o.bends[e.invoice_id] ?? 0, size, o.density === 'dot');
      const kind = edgeKind(e);
      const color = EDGE_COLOR[kind];
      const share = (o.applied[e.invoice_id] ?? 0) === 0 ? e.offset_amount / e.outstanding_amount : 0;
      const t = o.labels[e.invoice_id];
      const l = t == null || o.density === 'dot' ? null : pointAt(p, t);
      const text = o.density === 'card' ? formatPaise(left, e.currency) : formatShortPaise(left, e.currency);
      const lw = text.length * 8 + 20;
      return `<path d="${p.d}" fill="none" stroke="${color}" stroke-width="2.25"${kind === 'disputed' || kind === 'restricted' ? ' stroke-dasharray="6 6"' : ''}/>${
        share > 0 ? `<path d="${p.d}" fill="none" stroke="${EDGE_COLOR.offset}" stroke-width="2.25" pathLength="1" stroke-dasharray="${share} 1"/>` : ''
      }<path d="M-2-6 9 0-2 6z" fill="${share >= 1 ? EDGE_COLOR.offset : color}" transform="translate(${p.b.x} ${p.b.y}) rotate(${p.angle})"/>${
        l ? `<rect x="${l.x - lw / 2}" y="${l.y - 13}" width="${lw}" height="26" rx="13" fill="#fff" stroke="#CDD5E1"/><text x="${l.x}" y="${l.y + 4.5}" text-anchor="middle" font-family="${mono}" font-size="13" font-weight="600" fill="#0B1324">${text}</text>` : ''
      }`;
    })
    .join('');

  const nodeSvg = o.nodes
    .map((n) => {
      const p = o.positions[n.business_id];
      if (!p) return '';
      const x = p.x - size.w / 2;
      const y = p.y - size.h / 2;
      if (o.density === 'dot') {
        return `<circle cx="${p.x}" cy="${p.y}" r="27" fill="#fff" stroke="#CDD5E1" stroke-width="2"/><circle cx="${p.x}" cy="${p.y}" r="22" fill="${n.is_withdrawn ? '#94A3B8' : '#0B1324'}"/><text x="${p.x}" y="${p.y + 5.5}" text-anchor="middle" font-family="${mono}" font-size="15" font-weight="600" fill="#fff">${esc(n.business_id)}</text>`;
      }
      const out = o.edges.reduce((s, e) => s + (e.debtor_id === n.business_id ? (o.applied[e.invoice_id] ?? 0) : 0), 0);
      const inn = o.edges.reduce((s, e) => s + (e.creditor_id === n.business_id ? (o.applied[e.invoice_id] ?? 0) : 0), 0);
      const name = n.business_name.length > 20 ? `${n.business_name.slice(0, 19)}…` : n.business_name;
      const row = (label: string, v: string, dy: number) =>
        `<text x="${x + 14}" y="${y + dy}" font-family="${sans}" font-size="12" fill="#64748B">${label}</text><text x="${x + size.w - 14}" y="${y + dy}" text-anchor="end" font-family="${mono}" font-size="12.5" font-weight="600" fill="#0B1324">${v}</text>`;
      const rows =
        o.density === 'card'
          ? row('Payable', formatPaise(n.outgoing_before - out, n.currency), 72) + row('Receivable', formatPaise(n.incoming_before - inn, n.currency), 96) + row('Net position', formatSigned(n.net_position_before, n.currency), 120)
          : row('Net', shortSigned(n.net_position_before, n.currency), 68);
      return `<rect x="${x}" y="${y}" width="${size.w}" height="${size.h}" rx="16" fill="#fff" stroke="#CDD5E1"/><text x="${x + 14}" y="${y + 32}" font-family="${sans}" font-size="14" font-weight="600" fill="#0B1324">${esc(name)}</text><path d="M${x} ${y + 48}h${size.w}" stroke="#E5E9F0"/>${rows}`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${w} ${h}" width="${w}" height="${h}"><rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="#fff"/><text x="${minX + 40}" y="${minY + 48}" font-family="${sans}" font-size="20" font-weight="600" fill="#0B1324">${esc(o.title)}</text>${edgeSvg}${nodeSvg}<text x="${minX + 40}" y="${minY + h - 24}" font-family="${sans}" font-size="12" fill="#64748B">NETZERO sandbox. Synthetic data, no real funds.</text></svg>`;

  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const scale = Math.min(2, 4096 / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('The browser could not create the image.');
  saveBlob(blob, o.filename);
}
