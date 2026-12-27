/** Layout and geometry shared by the interactive graph and the PNG exporter. */
import type { NetworkEdge, NetworkNode, OptimizationResult } from './types';

export type Density = 'card' | 'medium' | 'dot';
export interface Point {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}

export const NODE_SIZE: Record<Density, Size> = {
  card: { w: 216, h: 142 },
  medium: { w: 178, h: 88 },
  dot: { w: 58, h: 58 },
};

export const densityFor = (count: number): Density => (count <= 7 ? 'card' : count <= 22 ? 'medium' : 'dot');

/**
 * Orders businesses around the ring so that heavily connected ones sit close together.
 * Deterministic: the same network always produces the same picture.
 */
function ringOrder(ids: string[], pairs: Array<[string, string]>): string[] {
  const n = ids.length;
  const order = [...ids];
  const slot = new Map(order.map((id, i) => [id, i]));
  const adj = new Map<string, string[]>(ids.map((id) => [id, []]));
  pairs.forEach(([a, b]) => {
    adj.get(a)?.push(b);
    adj.get(b)?.push(a);
  });
  const chord = (a: number, b: number) => Math.sin((Math.PI * Math.abs(a - b)) / n);
  const cost = (id: string, at: number, other: string, otherAt: number) =>
    (adj.get(id) ?? []).reduce((s, nb) => s + chord(at, nb === other ? otherAt : slot.get(nb)!), 0);
  for (let pass = 0; pass < 14; pass += 1) {
    let improved = false;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const [a, b] = [order[i], order[j]];
        const now = cost(a, i, b, j) + cost(b, j, a, i);
        const swapped = cost(a, j, b, i) + cost(b, i, a, j);
        if (swapped < now - 1e-9) {
          order[i] = b;
          order[j] = a;
          slot.set(a, j);
          slot.set(b, i);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

/** Points spaced evenly by arc length so nodes never bunch at the ends of the ellipse. */
function ellipsePoints(n: number, rx: number, ry: number): Point[] {
  const samples = 1440;
  const pts = Array.from({ length: samples + 1 }, (_, i) => {
    const a = (i / samples) * Math.PI * 2 - Math.PI / 2;
    return { x: rx * Math.cos(a), y: ry * Math.sin(a) };
  });
  const len = [0];
  for (let i = 1; i <= samples; i += 1) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = len[samples];
  let k = 0;
  return Array.from({ length: n }, (_, i) => {
    const target = (total * i) / n;
    while (len[k + 1] < target) k += 1;
    return pts[k];
  });
}

export type Canvas = 'portrait' | 'square' | 'wide';

/** Returns node centres, shaped to the canvas they will be drawn on. */
export function layoutNetwork(ids: string[], pairs: Array<[string, string]>, density: Density, canvas: Canvas = 'wide'): Record<string, Point> {
  const out: Record<string, Point> = {};
  const n = ids.length;
  const portrait = canvas === 'portrait';
  if (n <= 4 && density === 'card') {
    const grid: Point[] = portrait
      ? [{ x: 0, y: 0 }, { x: 300, y: 130 }, { x: 260, y: 440 }, { x: -30, y: 330 }]
      : [{ x: 0, y: 0 }, { x: 540, y: -20 }, { x: 570, y: 320 }, { x: 40, y: 340 }];
    ids.forEach((id, i) => (out[id] = grid[i]));
    return out;
  }
  if (n <= 4 && density === 'medium') {
    const grid: Point[] = portrait
      ? [{ x: 0, y: 0 }, { x: 230, y: 90 }, { x: 210, y: 320 }, { x: -20, y: 240 }]
      : [{ x: 0, y: 0 }, { x: 330, y: -10 }, { x: 345, y: 215 }, { x: 15, y: 225 }];
    ids.forEach((id, i) => (out[id] = grid[i]));
    return out;
  }
  const size = NODE_SIZE[density];
  const gap = density === 'dot' ? 26 : 34;
  const aspect = portrait ? 0.8 : canvas === 'square' ? 1.12 : 1.72;
  // Large networks alternate between two rings, which lets every node be drawn bigger.
  const stagger = density === 'dot' && n > 24;
  const ring = (radius: number) => {
    const p = ellipsePoints(n, radius * aspect, radius);
    return stagger ? p.map((q, i) => (i % 2 ? { x: q.x * 0.8, y: q.y * 0.8 } : q)) : p;
  };
  // Grow the ring until neighbours no longer overlap.
  let ry = density === 'dot' ? 200 : 190;
  let pts = ring(ry);
  const clash = (p: Point[]) =>
    p.some((a, i) => p.some((b, j) => j > i && Math.abs(a.x - b.x) < size.w + gap && Math.abs(a.y - b.y) < size.h + (density === 'dot' ? 26 : 20)));
  while (clash(pts) && ry < 2400) {
    ry += 12;
    pts = ring(ry);
  }
  ringOrder(ids, pairs).forEach((id, i) => (out[id] = { x: Math.round(pts[i].x), y: Math.round(pts[i].y) }));
  return out;
}

export interface EdgePath {
  d: string;
  /** Control polygon, for label placement and export. */
  a: Point;
  c: Point;
  b: Point;
  angle: number;
}

/** Curved path between two node borders. Parallel and opposing edges fan out by `bend`. */
export function edgePath(from: Point, to: Point, bend: number, size: Size, round: boolean): EdgePath {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const c = { x: (from.x + to.x) / 2 - (dy / len) * bend, y: (from.y + to.y) / 2 + (dx / len) * bend };
  const exit = (p: Point, pad: number): Point => {
    const vx = c.x - p.x;
    const vy = c.y - p.y;
    const l = Math.hypot(vx, vy) || 1;
    const reach = round
      ? size.w / 2 + pad
      : Math.min((size.w / 2 + pad) / (Math.abs(vx / l) || 1e-6), (size.h / 2 + pad) / (Math.abs(vy / l) || 1e-6));
    return { x: p.x + (vx / l) * Math.min(reach, l * 0.9), y: p.y + (vy / l) * Math.min(reach, l * 0.9) };
  };
  const a = exit(from, 5);
  const b = exit(to, 13);
  return {
    d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`,
    a,
    b,
    c,
    angle: (Math.atan2(b.y - c.y, b.x - c.x) * 180) / Math.PI,
  };
}

export const pointAt = (p: EdgePath, t: number): Point => {
  const m = 1 - t;
  return { x: m * m * p.a.x + 2 * m * t * p.c.x + t * t * p.b.x, y: m * m * p.a.y + 2 * m * t * p.c.y + t * t * p.b.y };
};

/** Signed bend per edge: parallel invoices fan out, opposing pairs separate. */
export function edgeBends(edges: NetworkEdge[], positions: Record<string, Point>): Record<string, number> {
  const pairs = new Set(edges.map((e) => `${e.debtor_id}>${e.creditor_id}`));
  const out: Record<string, number> = {};
  edges.forEach((e) => {
    const a = positions[e.debtor_id];
    const b = positions[e.creditor_id];
    const len = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 200;
    const spread = (e.parallel_index - (e.parallel_count - 1) / 2) * 64;
    const base = pairs.has(`${e.creditor_id}>${e.debtor_id}`) ? 46 : Math.min(48, len * 0.1);
    out[e.invoice_id] = base + spread;
  });
  return out;
}

/** Chooses a spot along each edge where its label avoids nodes and other labels. */
export function placeLabels(
  edges: NetworkEdge[],
  positions: Record<string, Point>,
  bends: Record<string, number>,
  size: Size,
  label: Size,
  round: boolean
): Record<string, number | null> {
  const placed: Point[] = [];
  const nodes = Object.values(positions);
  const out: Record<string, number | null> = {};
  const hit = (p: Point, q: Point, w: number, h: number) => Math.abs(p.x - q.x) < w && Math.abs(p.y - q.y) < h;
  [...edges]
    .sort((x, y) => y.outstanding_amount - x.outstanding_amount)
    .forEach((e) => {
      const from = positions[e.debtor_id];
      const to = positions[e.creditor_id];
      if (!from || !to) return;
      const path = edgePath(from, to, bends[e.invoice_id] ?? 0, size, round);
      const t = [0.5, 0.42, 0.58, 0.34, 0.66, 0.27, 0.73, 0.2, 0.8].find((k) => {
        const p = pointAt(path, k);
        return (
          !placed.some((q) => hit(p, q, label.w + 6, label.h + 5)) &&
          !nodes.some((q) => hit(p, q, (size.w + label.w) / 2 + 2, (size.h + label.h) / 2 + 2))
        );
      });
      if (t === undefined) {
        out[e.invoice_id] = null;
      } else {
        out[e.invoice_id] = t;
        placed.push(pointAt(path, t));
      }
    });
  return out;
}

export type EdgeKind = 'outstanding' | 'restricted' | 'disputed' | 'settled';

export function edgeKind(e: NetworkEdge): EdgeKind {
  if (e.outstanding_amount <= 0) return 'settled';
  if (e.dispute_status === 'open') return 'disputed';
  return e.eligible ? 'outstanding' : 'restricted';
}

/** Rebuilds a drawable network from a stored proposal, so past versions can be shown exactly. */
export function resultToGraph(result: OptimizationResult): { nodes: NetworkNode[]; edges: NetworkEdge[] } {
  const totals = new Map<string, number>();
  const seen = new Map<string, number>();
  result.invoice_level_offsets.forEach((r) => {
    const k = `${r.debtor_id}>${r.creditor_id}`;
    totals.set(k, (totals.get(k) ?? 0) + 1);
  });
  // A rejection leaves the business active in the ledger but out of this round.
  const out = new Set(
    result.invoice_level_offsets.flatMap((r) => r.exclusion_reasons.filter((x) => /_withdrawn:/.test(x)).map((x) => x.split(':')[1]))
  );
  return {
    nodes: result.company_level_offsets.map((c) => ({
      business_id: c.business_id,
      business_name: c.business_name,
      industry: '',
      currency: c.currency,
      approval_status: c.approval_status,
      settlement_limit: c.settlement_limit,
      active_status: c.active_status,
      total_payable: c.outgoing_before,
      total_receivable: c.incoming_before,
      net_position: c.net_position_before,
      outgoing_before: c.outgoing_before,
      incoming_before: c.incoming_before,
      outgoing_offset: c.outgoing_offset,
      incoming_offset: c.incoming_offset,
      outgoing_after: c.outgoing_after,
      incoming_after: c.incoming_after,
      net_position_before: c.net_position_before,
      net_position_after: c.net_position_after,
      is_withdrawn: out.has(c.business_id) || !c.active_status || c.approval_status === 'withdrawn',
    })),
    edges: result.invoice_level_offsets.map((r) => {
      const k = `${r.debtor_id}>${r.creditor_id}`;
      const index = seen.get(k) ?? 0;
      seen.set(k, index + 1);
      return {
        invoice_id: r.invoice_id,
        invoice_number: r.invoice_number,
        debtor_id: r.debtor_id,
        creditor_id: r.creditor_id,
        original_amount: r.original_amount,
        outstanding_amount: r.outstanding_before,
        invoice_date: '',
        due_date: '',
        currency: r.currency,
        verification_status: '',
        eligibility_status: '',
        dispute_status: r.exclusion_reasons.some((x) => x.startsWith('disputed')) ? 'open' : 'none',
        source_type: '',
        notes: '',
        parallel_index: index,
        parallel_count: totals.get(k) ?? 1,
        offset_amount: r.offset_amount,
        remaining_after: r.remaining_after,
        effective_capacity: r.effective_capacity,
        eligible: r.eligible,
        exclusion_reasons: r.exclusion_reasons,
        cycle_ids: result.selected_cycles.filter((c) => c.invoice_ids.includes(r.invoice_id)).map((c) => c.cycle_id),
      };
    }),
  };
}
