import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Download, Map as MapIcon, Maximize, Minimize, RotateCcw, Scan, ZoomIn, ZoomOut } from 'lucide-react';
import { EDGE_COLOR, fullOffsets, type Applied, type NetworkGraphHandle } from './NetworkGraph';
import { IconButton } from './ui';
import { edgeKind } from '../lib/graph';
import { formatPaise } from '../lib/format';
import type { NetworkEdge, SelectedCycle } from '../lib/types';

/* ---------- Controls ---------- */

export const GraphControls: React.FC<{
  graph: React.RefObject<NetworkGraphHandle | null>;
  onExport?: () => void;
  fullscreen?: boolean;
  onFullscreen?: () => void;
  minimap?: boolean;
  onMinimap?: () => void;
  className?: string;
}> = ({ graph, onExport, fullscreen, onFullscreen, minimap, onMinimap, className = '' }) => (
  <div role="toolbar" aria-label="Graph controls" className={`flex rounded-control border border-line bg-white p-0.5 ${className}`}>
    <IconButton icon={ZoomIn} label="Zoom in" onClick={() => graph.current?.zoomIn()} />
    <IconButton icon={ZoomOut} label="Zoom out" onClick={() => graph.current?.zoomOut()} />
    <IconButton icon={Scan} label="Fit to screen" onClick={() => graph.current?.fit()} />
    <IconButton icon={RotateCcw} label="Reset layout" onClick={() => graph.current?.resetLayout()} />
    {onMinimap && <IconButton icon={MapIcon} label={minimap ? 'Hide overview map' : 'Show overview map'} active={minimap} aria-pressed={minimap} onClick={onMinimap} />}
    {onExport && <IconButton icon={Download} label="Export graph image" onClick={onExport} />}
    {onFullscreen && <IconButton icon={fullscreen ? Minimize : Maximize} label={fullscreen ? 'Exit presentation' : 'Present fullscreen'} onClick={onFullscreen} />}
  </div>
);

export const GraphLegend: React.FC<{ edges: NetworkEdge[]; className?: string }> = ({ edges, className = '' }) => {
  const kinds = new Set(edges.map(edgeKind));
  const items = [
    { color: EDGE_COLOR.outstanding, label: 'Outstanding', show: true },
    { color: EDGE_COLOR.offset, label: 'Can be offset', show: true },
    { color: EDGE_COLOR.restricted, label: 'Restricted', dashed: true, show: kinds.has('restricted') },
    { color: EDGE_COLOR.disputed, label: 'Disputed', dashed: true, show: kinds.has('disputed') },
  ].filter((i) => i.show);
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 rounded-control bg-white/90 px-3 py-2 text-[13px] text-[#46546a] ${className}`}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-2">
          <svg width="18" height="4" aria-hidden="true">
            <path d="M0 2h18" stroke={i.color} strokeWidth="3" strokeDasharray={i.dashed ? '5 3' : undefined} />
          </svg>
          {i.label}
        </li>
      ))}
    </ul>
  );
};

/* ---------- Cycles ---------- */

export const CyclePath: React.FC<{ nodes: string[]; className?: string }> = ({ nodes, className = '' }) => (
  <span className={`flex flex-wrap items-center gap-x-1 gap-y-0.5 ${className}`}>
    {nodes.map((n, i) => (
      <React.Fragment key={`${n}-${i}`}>
        {i > 0 && <ArrowRight className="size-3 text-[#94a3b8]" aria-label="to" />}
        <span className="num text-[13px] font-medium">{n}</span>
      </React.Fragment>
    ))}
  </span>
);

export const CycleList: React.FC<{
  cycles: SelectedCycle[];
  currency: string;
  selected: string | null;
  onSelect: (id: string | null) => void;
  limit?: number;
}> = ({ cycles, currency, selected, onSelect, limit = 6 }) => {
  const [all, setAll] = useState(false);
  const shown = all ? cycles : cycles.slice(0, limit);
  return (
    <>
      <ul className="-mx-2 space-y-0.5">
        {shown.map((c) => {
          const on = selected === c.cycle_id;
          return (
            <li key={c.cycle_id}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onSelect(on ? null : c.cycle_id)}
                className={`w-full rounded-[10px] px-2 py-2.5 text-left transition-colors duration-150 ${on ? 'bg-positive-soft' : 'hover:bg-wash'}`}
              >
                <span className="flex items-start justify-between gap-3">
                  <CyclePath nodes={c.nodes} />
                  <span className="num shrink-0 text-sm font-semibold text-positive-ink">{formatPaise(c.total_offset_contribution, currency)}</span>
                </span>
                <span className="mt-1 block text-[13px] text-muted">
                  {formatPaise(c.flow_amount, currency)} on each of {c.length} payments
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {cycles.length > limit && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-[13px] font-medium text-brand hover:underline">
          {all ? 'Show fewer' : `Show all ${cycles.length} cycles`}
        </button>
      )}
    </>
  );
};

/* ---------- Settlement playback ---------- */

export interface Playback {
  applied: Applied;
  highlight: Set<string>;
  step: number;
  steps: number;
  label: string;
}

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Plays the proposed offsets cycle by cycle on screen. Purely visual: nothing is sent to the API,
 * so a preview can never approve or execute a settlement.
 */
export function useSettlementPlayback(edges: NetworkEdge[], cycles: SelectedCycle[], onDone: () => void) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const run = useRef(0);
  const done = useRef(onDone);
  done.current = onDone;

  const stop = useCallback(() => {
    run.current += 1;
    setPlayback(null);
  }, []);
  useEffect(() => () => { run.current += 1; }, []);

  const play = useCallback(async () => {
    const id = (run.current += 1);
    const per = Math.max(1, Math.ceil(cycles.length / 6));
    const groups = Array.from({ length: Math.ceil(cycles.length / per) }, (_, i) => cycles.slice(i * per, i * per + per));
    const applied: Applied = {};
    for (let i = 0; i < groups.length; i += 1) {
      const g = groups[i];
      const label = g.length === 1 ? `Cycle ${i + 1} of ${groups.length}` : `Cycles ${i * per + 1} to ${i * per + g.length} of ${cycles.length}`;
      const highlight = new Set(g.flatMap((c) => c.invoice_ids));
      setPlayback({ applied: { ...applied }, highlight, step: i, steps: groups.length, label });
      await sleep(1100);
      if (run.current !== id) return;
      g.forEach((c) => c.invoice_ids.forEach((inv) => { applied[inv] = (applied[inv] ?? 0) + c.flow_amount; }));
      setPlayback({ applied: { ...applied }, highlight, step: i, steps: groups.length, label });
      await sleep(900);
      if (run.current !== id) return;
    }
    setPlayback(null);
    done.current();
  }, [cycles]);

  return { playback, play, stop, full: fullOffsets(edges) };
}

/* ---------- Fullscreen ---------- */

export function usePresentation(ref: React.RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  const enter = useCallback(() => {
    setOn(true);
    // The page falls back to filling the window when the browser declines fullscreen.
    void ref.current?.requestFullscreen?.().catch(() => undefined);
  }, [ref]);
  const exit = useCallback(() => {
    setOn(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!on) return;
    let entered = Boolean(document.fullscreenElement);
    const change = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) setOn(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[data-overlay]') && exit();
    document.addEventListener('fullscreenchange', change);
    document.addEventListener('keydown', key);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('fullscreenchange', change);
      document.removeEventListener('keydown', key);
      document.body.style.overflow = overflow;
    };
  }, [on, exit]);
  return { on, enter, exit, toggle: on ? exit : enter };
}
