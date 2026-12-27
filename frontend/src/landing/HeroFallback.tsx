import React from 'react';
import { BUSINESSES, OBLIGATIONS, inr } from './demoScenario';
import { frameAt } from './timeline';
import { useNarrow } from './useNarrow';

const P = [
  [150, 130],
  [470, 90],
  [540, 330],
  [240, 400],
] as const;
const CTRL: Record<string, [number, number]> = { AB: [300, 40], BC: [580, 190], CA: [330, 190], CD: [410, 440], DA: [130, 290] };

const quad = (a: readonly number[], c: readonly number[], b: readonly number[], t: number): [number, number] => {
  const m = 1 - t;
  return [m * m * a[0] + 2 * m * t * c[0] + t * t * b[0], m * m * a[1] + 2 * m * t * c[1] + t * t * b[1]];
};

/** Lightweight drawing of the same timeline, for reduced motion or when WebGL is unavailable. */
export const HeroFallback: React.FC<{ t: number }> = ({ t }) => {
  const f = frameAt(t);
  // The drawing shrinks on phones, so its type is enlarged to stay readable.
  const narrow = useNarrow();
  const k = narrow ? 1.45 : 1;
  return (
    <svg viewBox={narrow ? '56 14 594 480' : '0 0 680 520'} className="h-full w-full" role="img" aria-label="Four businesses connected by the payments they owe each other">
      <defs>
        <radialGradient id="hf-glass" cx="35%" cy="28%" r="80%">
          <stop offset="0" stopColor="#fff" />
          <stop offset="0.55" stopColor="#DCE6FF" />
          <stop offset="1" stopColor="#9DB6FF" />
        </radialGradient>
        <radialGradient id="hf-shadow">
          <stop offset="0" stopColor="#22345F" stopOpacity="0.2" />
          <stop offset="1" stopColor="#22345F" stopOpacity="0" />
        </radialGradient>
      </defs>
      {OBLIGATIONS.map((o, i) => {
        const e = f.edges[i];
        if (e.dissolve >= 1 || e.draw <= 0) return null;
        const a = P[o.from];
        const b = P[o.to];
        const c = CTRL[o.id];
        const s = quad(a, c, b, 0.13);
        const end = quad(a, c, b, 0.83);
        const tip = quad(a, c, b, 0.86);
        const angle = (Math.atan2(tip[1] - end[1], tip[0] - end[0]) * 180) / Math.PI;
        const color = e.settle > 0.5 ? '#00A878' : '#2455F5';
        const [lx, ly] = quad(a, c, b, 0.5);
        return (
          <g key={o.id} opacity={(1 - e.dissolve) * Math.min(1, e.draw * 2)}>
            <path d={`M${s} Q${c} ${end}`} fill="none" stroke={color} strokeWidth={1.5 + Math.sqrt(e.amount / 80000) * 3 + e.highlight * 1.5} strokeLinecap="round" pathLength={1} strokeDasharray={`${e.draw} 1`} />
            {e.draw > 0.95 && <path d="M0-6 11 0 0 6z" fill={color} transform={`translate(${end}) rotate(${angle})`} />}
            <g opacity={e.label} transform={`translate(${lx} ${ly}) scale(${k})`}>
              <rect x="-42" y="-14" width="84" height="28" rx="14" fill="#fff" stroke="#E5E9F0" />
              <text textAnchor="middle" dy="5" fontSize="14" fontWeight="600" fontFamily="var(--font-mono)" fill={e.chip || e.settle > 0.5 ? '#00765A' : '#0B1324'}>
                {e.chip ? `−${inr(e.chip)}` : inr(e.amount)}
              </text>
            </g>
          </g>
        );
      })}
      {BUSINESSES.map((b, i) => (
        <g key={b.id} opacity={f.nodes[i]} transform={`translate(${P[i]})`}>
          <ellipse cy="52" rx="38" ry="9" fill="url(#hf-shadow)" />
          <circle r="34" fill="url(#hf-glass)" />
          <circle r="19" fill="#2455F5" />
          <text textAnchor="middle" dy={6 * k} fontSize={narrow ? 21 : 16} fontWeight="600" fill="#fff">{b.id}</text>
          <text textAnchor="middle" y={b.id === 'A' || (narrow && b.id === 'B') ? -46 : narrow ? 76 : 72} fontSize={15 * k} fontWeight="600" fill="#0B1324">{b.name}</text>
        </g>
      ))}
    </svg>
  );
};
