/**
 * The verified four-business scenario (Scenario A in the backend), used only for the
 * illustrative preview on the landing page. Totals are derived here, never typed in.
 */

export interface DemoBusiness {
  id: string;
  name: string;
}
export interface DemoObligation {
  id: string;
  from: number;
  to: number;
  amount: number;
}

export const BUSINESSES: DemoBusiness[] = [
  { id: 'A', name: 'Aarav Textiles' },
  { id: 'B', name: 'Bharat Freight' },
  { id: 'C', name: 'Crest Packaging' },
  { id: 'D', name: 'Deccan Precision' },
];

export const OBLIGATIONS: DemoObligation[] = [
  { id: 'AB', from: 0, to: 1, amount: 80_000 },
  { id: 'BC', from: 1, to: 2, amount: 60_000 },
  { id: 'CA', from: 2, to: 0, amount: 50_000 },
  { id: 'CD', from: 2, to: 3, amount: 10_000 },
  { id: 'DA', from: 3, to: 0, amount: 10_000 },
];

export const CYCLES = [
  { label: 'A → B → C → A', edges: ['AB', 'BC', 'CA'], flow: 50_000 },
  { label: 'A → B → C → D → A', edges: ['AB', 'BC', 'CD', 'DA'], flow: 10_000 },
];

export const offsetOf = (edgeId: string, cycles = CYCLES) =>
  cycles.reduce((s, c) => s + (c.edges.includes(edgeId) ? c.flow : 0), 0);

export const GROSS = OBLIGATIONS.reduce((s, o) => s + o.amount, 0);
export const OFFSET = OBLIGATIONS.reduce((s, o) => s + offsetOf(o.id), 0);
export const REMAINING = GROSS - OFFSET;
export const REDUCTION = (OFFSET / GROSS) * 100;

/** Net position = receivables minus payables. `settled` applies every offset first. */
export const netPosition = (business: number, settled = false) =>
  OBLIGATIONS.reduce((s, o) => {
    const v = o.amount - (settled ? offsetOf(o.id) : 0);
    return s + (o.to === business ? v : 0) - (o.from === business ? v : 0);
  }, 0);

export function inr(rupees: number): string {
  return `₹${Math.max(0, Math.round(rupees)).toLocaleString('en-IN')}`;
}
