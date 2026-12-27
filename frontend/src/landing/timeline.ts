/** Pure timeline for the 18-second illustrative settlement. Both renderers read from this. */
import { CYCLES, GROSS, OBLIGATIONS, OFFSET, REDUCTION, REMAINING, inr, offsetOf } from './demoScenario';

export const LOOP = 18;
export const PHASES = [
  { start: 0, end: 3, caption: 'Mapping business obligations' },
  { start: 3, end: 6, caption: `${CYCLES.length} circular payment cycles detected` },
  { start: 6, end: 9, caption: 'Calculating optimal settlement' },
  { start: 9, end: 13, caption: `${inr(OFFSET)} in obligations offset` },
  { start: 13, end: 16, caption: `${inr(REMAINING)} left to pay` },
  { start: 16, end: 18, caption: 'Returning to the original network' },
];
export const BEFORE_AT = 2.98;
export const AFTER_AT = 15;

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const out = (x: number) => 1 - (1 - x) ** 3;
const inOut = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);

export interface EdgeFrame {
  /** 0..1 how much of the path is drawn */
  draw: number;
  /** outstanding rupees shown on the label */
  amount: number;
  /** 0 cobalt, 1 emerald */
  settle: number;
  /** 0..1 dissolved into particles */
  dissolve: number;
  highlight: number;
  /** rupees offset by the cycle currently being calculated, 0 when none */
  chip: number;
  label: number;
}

export interface Frame {
  phase: number;
  nodes: number[];
  edges: EdgeFrame[];
  /** 0..1 radius of the scanning pulse, -1 when idle */
  scan: number;
  /** 0..1 visibility of the closing summary */
  summary: number;
  reduction: number;
}

export function frameAt(t: number): Frame {
  const phase = Math.max(0, PHASES.findIndex((p) => t < p.end));
  const leave = inOut(span(t, 16.5, 17.7));

  const edges = OBLIGATIONS.map((o, i): EdgeFrame => {
    const inFirst = CYCLES[0].edges.includes(o.id);
    const inSecond = CYCLES[1].edges.includes(o.id);
    const total = offsetOf(o.id);
    const cleared = total === o.amount;

    const windowed = (a: number, b: number) => span(t, a, a + 0.25) * (1 - span(t, b - 0.25, b));
    const h1 = inFirst ? Math.max(windowed(3.7, 4.85), windowed(6, 7.5)) : 0;
    const h2 = inSecond ? Math.max(windowed(4.85, 6), windowed(7.5, 9)) : 0;

    const first = inFirst ? CYCLES[0].flow * inOut(span(t, 9.2, 10.4)) : 0;
    const second = inSecond ? CYCLES[1].flow * inOut(span(t, 10.4, 11.4)) : 0;

    const draw = out(span(t, 0.8 + i * 0.28, 1.75 + i * 0.28));
    // What stays behind is a normal outstanding obligation again, so it returns to blue.
    const settle = span(t, 9, 9.6) * (cleared ? 1 : 1 - span(t, 12.2, 13));
    const dissolve = cleared ? span(t, 11.3, 12.8) : leave;

    return {
      draw,
      amount: o.amount - first - second,
      settle,
      dissolve,
      highlight: Math.max(h1, h2),
      chip: inFirst && t >= 6 && t < 7.5 ? CYCLES[0].flow : inSecond && t >= 7.5 && t < 9 ? CYCLES[1].flow : 0,
      label: span(t, 1.4 + i * 0.28, 1.9 + i * 0.28) * (1 - span(dissolve, 0, 0.35)),
    };
  });

  return {
    phase,
    nodes: [0, 1, 2, 3].map((i) => out(span(t, 0.1 + i * 0.22, 0.95 + i * 0.22)) * (1 - inOut(span(t, 16.9 + i * 0.08, 17.75 + i * 0.08)))),
    edges,
    scan: t >= 3 && t < 4.4 ? span(t, 3, 4.4) : -1,
    summary: out(span(t, 13, 13.6)) * (1 - span(t, 16, 16.5)),
    reduction: REDUCTION * out(span(t, 13.1, 14.3)),
  };
}

export const gross = GROSS;
