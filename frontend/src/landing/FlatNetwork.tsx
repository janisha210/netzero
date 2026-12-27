import React from 'react';
import { motion } from 'framer-motion';
import { BUSINESSES, OBLIGATIONS, inr } from './demoScenario';
import { useNarrow } from './useNarrow';

/** Shared 2D drawing of the four-business network. viewBox 600 x 420. */
export const POS = [
  [130, 96],
  [452, 80],
  [492, 296],
  [176, 326],
] as const;
const CTRL: Record<string, [number, number]> = { AB: [292, 18], BC: [540, 178], CA: [318, 168], CD: [338, 372], DA: [96, 214] };
const R = 30;

const at = (a: readonly number[], c: readonly number[], b: readonly number[], t: number): [number, number] => {
  const m = 1 - t;
  return [m * m * a[0] + 2 * m * t * c[0] + t * t * b[0], m * m * a[1] + 2 * m * t * c[1] + t * t * b[1]];
};

/** Path trimmed to the node edges, its arrow angle and label point. */
export const edgeGeometry = (id: string) => {
  const o = OBLIGATIONS.find((x) => x.id === id)!;
  const a = POS[o.from];
  const b = POS[o.to];
  const c = CTRL[id];
  let t0 = 0;
  let t1 = 1;
  const d = (p: number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  while (d(at(a, c, b, t0), a) < R + 6) t0 += 0.005;
  while (d(at(a, c, b, t1), b) < R + 14) t1 -= 0.005;
  const pts = Array.from({ length: 25 }, (_, i) => at(a, c, b, t0 + ((t1 - t0) * i) / 24));
  const [e0, e1] = [pts[23], pts[24]];
  return {
    d: `M${pts.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}`,
    tip: e1,
    angle: (Math.atan2(e1[1] - e0[1], e1[0] - e0[0]) * 180) / Math.PI,
    mid: at(a, c, b, 0.5),
  };
};
const GEO = Object.fromEntries(OBLIGATIONS.map((o) => [o.id, edgeGeometry(o.id)]));

export interface EdgeLook {
  amount: number;
  color?: string;
  visible?: boolean;
  dim?: boolean;
  flow?: boolean;
}

export const FlatNetwork: React.FC<{
  edges: Record<string, EdgeLook>;
  nodeBadge?: (i: number) => React.ReactNode;
  showLabels?: boolean;
  className?: string;
  children?: React.ReactNode;
  title: string;
}> = ({ edges, nodeBadge, showLabels = true, className, children, title }) => {
  const narrow = useNarrow();
  const k = narrow ? 1.56 : 1;
  return (
  <svg viewBox={narrow ? '40 10 545 382' : '0 0 600 420'} className={className} role="img" aria-label={title}>
    {OBLIGATIONS.map((o) => {
      const e = edges[o.id];
      const g = GEO[o.id];
      const on = e.visible !== false;
      const color = e.color ?? '#2455F5';
      return (
        <motion.g key={o.id} initial={false} animate={{ opacity: on ? (e.dim ? 0.18 : 1) : 0 }} transition={{ duration: 0.45 }}>
          <motion.path d={g.d} fill="none" strokeLinecap="round" initial={false} animate={{ stroke: color, strokeWidth: 1.6 + Math.sqrt(Math.max(e.amount, 0) / 80000) * 3 }} transition={{ duration: 0.5 }} />
          {e.flow && on && <path d={g.d} fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeDasharray="3 25" style={{ animation: 'nz-dash 1.1s linear infinite' }} />}
          <motion.path d="M-1-6.5 11 0-1 6.5z" initial={false} animate={{ fill: color }} transition={{ duration: 0.5 }} transform={`translate(${g.tip}) rotate(${g.angle})`} />
        </motion.g>
      );
    })}
    {children}
    {showLabels &&
      OBLIGATIONS.map((o) => {
        const e = edges[o.id];
        const on = e.visible !== false && !e.dim;
        const [x, y] = GEO[o.id].mid;
        const green = e.color === '#00A878';
        return (
          <motion.g key={o.id} initial={false} animate={{ opacity: on ? 1 : 0 }} transition={{ duration: 0.3 }}>
            <rect x={x - 41 * k} y={y - 14 * k} width={82 * k} height={28 * k} rx={14 * k} fill="#fff" stroke={green ? '#9ADBC8' : '#E5E9F0'} />
            <text x={x} y={y + 5 * k} textAnchor="middle" fontSize={14 * k} fontWeight="600" fontFamily="var(--font-mono)" letterSpacing="-0.3" fill={green ? '#00765A' : '#0B1324'}>
              {inr(e.amount)}
            </text>
          </motion.g>
        );
      })}
    {BUSINESSES.map((b, i) => (
      <g key={b.id} transform={`translate(${POS[i]})`}>
        <circle r={R} fill="#fff" stroke="#CDD5E1" />
        <circle r={R - 7} fill="#0B1324" />
        <text textAnchor="middle" dy={narrow ? 7.5 : 5.5} fontSize={narrow ? 22 : 16} fontWeight="600" fill="#fff">{b.id}</text>
        <text textAnchor="middle" y={i < 2 ? -R - 11 : R + (narrow ? 24 : 20)} fontSize={14 * k} fontWeight="600" fill="#0B1324">{b.name}</text>
        {nodeBadge?.(i)}
      </g>
    ))}
  </svg>
  );
};
