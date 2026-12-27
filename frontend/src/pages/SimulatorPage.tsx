import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Building2, CircleSlash, ChevronDown, FilePlus2, Gauge, LogOut, Maximize, Minimize, PencilLine, RotateCcw, ShieldAlert, Undo2, type LucideIcon } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { NetworkGraph, fullOffsets, type NetworkGraphHandle } from '../components/NetworkGraph';
import { GraphControls, GraphLegend, usePresentation } from '../components/graphParts';
import { Button, Field, IconButton, Notice, PageHeader, PageSkeleton, Segmented } from '../components/ui';
import { useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { formatPaise } from '../lib/format';
import type { NetworkEdge, NetworkPayload } from '../lib/types';

/** A dedicated session that never executes settlements, so resetting it cannot touch ledger history. */
const LAB = 'simulator-lab';
type Scenario = 'scenario_a' | 'scenario_b' | 'scenario_c';
type Tool = 'business' | 'invoice' | 'amount' | 'exclude' | 'dispute' | 'withdraw' | 'limit';

interface Change {
  id: number;
  text: string;
  undo?: () => Promise<unknown>;
}
interface Lab {
  scenario: Scenario;
  baseline: NetworkPayload;
  current: NetworkPayload;
  changes: Change[];
}
// Survives moving between pages, so an experiment is still there on return.
let saved: Lab | null = null;
let changeSeq = 0;

const TOOLS: Array<{ id: Tool; label: string; icon: LucideIcon }> = [
  { id: 'withdraw', label: 'Withdraw participant', icon: LogOut },
  { id: 'dispute', label: 'Dispute invoice', icon: ShieldAlert },
  { id: 'exclude', label: 'Exclude invoice', icon: CircleSlash },
  { id: 'amount', label: 'Change invoice amount', icon: PencilLine },
  { id: 'limit', label: 'Set settlement limit', icon: Gauge },
  { id: 'invoice', label: 'Add invoice', icon: FilePlus2 },
  { id: 'business', label: 'Add business', icon: Building2 },
];

const major = (minor: number) => (minor % 100 ? (minor / 100).toFixed(2) : String(minor / 100));
const validAmount = (v: string) => /^\d+(\.\d{1,2})?$/.test(v);

const SimulatorPage: React.FC = () => {
  const { notify } = useNetZero();
  const [lab, setLabState] = useState<Lab | null>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool | null>('withdraw');
  const [businessId, setBusinessId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [view, setView] = useState<'now' | 'settled'>('now');
  const [flash, setFlash] = useState<Set<string> | null>(null);
  const graph = useRef<NetworkGraphHandle | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const present = usePresentation(stage);
  const flashTimer = useRef(0);

  const setLab = useCallback((l: Lab) => {
    saved = l;
    setLabState(l);
  }, []);

  const pulse = useCallback((n: NetworkPayload) => {
    window.clearTimeout(flashTimer.current);
    const ids = new Set(n.optimization.selected_cycles.flatMap((c) => c.invoice_ids));
    if (!ids.size) return setFlash(null);
    setFlash(ids);
    flashTimer.current = window.setTimeout(() => setFlash(null), 2200);
  }, []);
  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  const load = useCallback(
    async (scenario: Scenario) => {
      setBusy(true);
      setError(null);
      try {
        const { network } = await api.resetScenario(LAB, scenario);
        setLab({ scenario, baseline: network, current: network, changes: [] });
        setBusinessId('');
        setInvoiceId('');
        setView('now');
        setFlash(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The simulation could not be loaded.');
      } finally {
        setBusy(false);
      }
    },
    [setLab]
  );
  const started = useRef(false);
  useEffect(() => {
    if (started.current || saved) return;
    started.current = true;
    void load('scenario_a');
  }, [load]);

  /** Applies one change through the API, then reads back the recalculated network. */
  const apply = async (text: string, change: () => Promise<unknown>, undo?: () => Promise<unknown>) => {
    if (!lab) return false;
    setBusy(true);
    setError(null);
    try {
      await change();
      const current = await api.getNetwork(LAB);
      changeSeq += 1;
      setLab({ ...lab, current, changes: [{ id: changeSeq, text, undo }, ...lab.changes] });
      pulse(current);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The change could not be applied.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const undo = async (c: Change) => {
    if (!lab || !c.undo) return;
    setBusy(true);
    setError(null);
    try {
      await c.undo();
      const current = await api.getNetwork(LAB);
      setLab({ ...lab, current, changes: lab.changes.filter((x) => x.id !== c.id) });
      pulse(current);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The change could not be undone.');
    } finally {
      setBusy(false);
    }
  };

  const applied = useMemo(() => (lab && view === 'settled' ? fullOffsets(lab.current.edges) : {}), [lab, view]);

  if (!lab) return error ? <Notice>{error} <button type="button" className="font-medium underline" onClick={() => void load('scenario_a')}>Try again</button></Notice> : <PageSkeleton />;

  const { current, baseline } = lab;
  const reset = () => void load(lab.scenario).then(() => notify('Original network restored'));

  return (
    <>
      <PageHeader title="What happens if?" subtitle="Experiment with financial disruptions and watch the network adapt.">
        <Button variant="secondary" icon={RotateCcw} disabled={busy || !lab.changes.length} onClick={reset}>Reset simulation</Button>
        <Button variant="secondary" icon={Maximize} onClick={present.enter}>Present</Button>
      </PageHeader>

      <div ref={stage} className={present.on ? 'fixed inset-0 z-[65] overflow-y-auto bg-white p-4 sm:p-6' : ''}>
        {present.on && (
          <div className="mb-4 flex items-center justify-between gap-4">
            <p className="text-2xl font-semibold tracking-[-0.025em]">What happens if?</p>
            <span className="flex gap-2">
              <Button variant="secondary" icon={RotateCcw} disabled={busy || !lab.changes.length} onClick={reset}>Restore demo</Button>
              <IconButton icon={Minimize} label="Exit presentation" onClick={present.exit} className="border border-line !size-10 !rounded-control" />
            </span>
          </div>
        )}
        <div className={`nz-panel grid overflow-hidden lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[268px_minmax(0,1fr)_300px] ${present.on ? 'xl:min-h-[calc(100dvh-112px)]' : ''}`}>
          {/* Controls */}
          <div className="order-2 min-w-0 border-t border-line p-4 lg:order-1 lg:border-r lg:border-t-0">
            <p className="mb-2 text-[13px] text-muted">Starting network</p>
            <Segmented
              label="Simulation scenario"
              value={lab.scenario}
              onChange={(s) => !busy && s !== lab.scenario && void load(s)}
              options={[{ value: 'scenario_a', label: 'A' }, { value: 'scenario_b', label: 'B' }, { value: 'scenario_c', label: 'C' }]}
            />
            <p className="mt-1.5 text-[13px] text-muted">{baseline.nodes.length} businesses, {baseline.edges.length} invoices</p>

            <p className="mb-1.5 mt-5 text-[13px] text-muted">Change something</p>
            <ul className="-mx-1.5">
              {TOOLS.map((t) => {
                const on = tool === t.id;
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      aria-expanded={on}
                      onClick={() => setTool(on ? null : t.id)}
                      className={`flex h-10 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-sm font-medium transition-colors ${on ? 'text-brand' : 'hover:bg-wash'}`}
                    >
                      <t.icon className="size-4 shrink-0" strokeWidth={1.75} />
                      <span className="flex-1">{t.label}</span>
                      <ChevronDown className={`size-3.5 text-muted transition-transform duration-200 ${on ? 'rotate-180' : ''}`} />
                    </button>
                    <AnimatePresence initial={false}>
                      {on && (
                        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                          <div className="px-2 pb-4 pt-1">
                            <ToolForm tool={t.id} network={current} baseline={baseline} busy={busy} businessId={businessId} setBusinessId={setBusinessId} invoiceId={invoiceId} setInvoiceId={setInvoiceId} apply={apply} />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Network */}
          <div className="relative order-1 flex min-w-0 flex-col lg:order-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <Segmented size="sm" label="Simulated view" value={view} onChange={setView} options={[{ value: 'now', label: 'Obligations' }, { value: 'settled', label: 'If settled' }]} />
              <GraphControls graph={graph} />
            </div>
            <div className={`relative min-h-0 ${present.on ? 'h-[56svh] xl:h-auto xl:flex-1' : 'h-[420px] sm:h-[500px] lg:h-auto lg:min-h-[560px] lg:flex-1'}`}>
              <NetworkGraph
                key={lab.scenario}
                handleRef={graph}
                nodes={current.nodes}
                edges={current.edges}
                density={current.nodes.length <= 9 ? 'medium' : 'dot'}
                applied={applied}
                highlight={flash}
                selectedNodeId={businessId || null}
                selectedEdgeId={invoiceId || null}
                onSelectNode={(id) => setBusinessId(id ?? '')}
                onSelectEdge={(id) => setInvoiceId(id ?? '')}
              />
              {busy && <p role="status" className="absolute right-3 top-3 rounded-full border border-line bg-white px-3 py-1.5 text-[13px] font-medium">Recalculating</p>}
            </div>
            <GraphLegend edges={current.edges} className="px-4 py-3" />
          </div>

          {/* Comparison */}
          <div className="order-3 min-w-0 border-t border-line p-5 lg:col-span-2 xl:col-span-1 xl:border-l xl:border-t-0">
            {error && <Notice className="mb-4">{error}</Notice>}
            <Comparison baseline={baseline} current={current} changes={lab.changes} busy={busy} onUndo={(c) => void undo(c)} />
          </div>
        </div>
      </div>
      <p className="mt-3 text-[13px] text-muted">Simulations run on separate copies of the data. Your workspace, proposals and executed settlements are never affected.</p>
    </>
  );
};

/* ---------- Comparison ---------- */

const Comparison: React.FC<{ baseline: NetworkPayload; current: NetworkPayload; changes: Change[]; busy: boolean; onUndo: (c: Change) => void }> = ({ baseline, current, changes, busy, onUndo }) => {
  const a = baseline.optimization;
  const b = current.optimization;
  const c = b.target_currency;
  const diff = b.total_offset - a.total_offset;
  const max = Math.max(a.total_offset, b.total_offset, 1);
  const latest = changes[0]?.id;
  return (
    <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2 xl:grid-cols-1" aria-live="polite">
      <div>
        <p className="text-[13px] text-muted">Revised optimal offset</p>
        <p className="mt-0.5 text-[30px] font-semibold leading-tight tracking-[-0.035em] text-positive-ink"><AnimatedNumber value={b.total_offset} currency={c} /></p>
        <p className={`num mt-0.5 text-sm font-medium ${diff < 0 ? 'text-risk-ink' : diff > 0 ? 'text-positive-ink' : 'text-muted'}`}>
          {diff === 0 ? 'No difference' : `${diff > 0 ? '+' : '−'}${formatPaise(Math.abs(diff), c)}`}
        </p>
        <div className="mt-4 space-y-2.5">
          {([['Original', a.total_offset, 'bg-[#a9b5c7]'], ['Revised', b.total_offset, 'bg-positive']] as const).map(([k, v, tone]) => (
            <div key={k}>
              <p className="flex justify-between text-[13px]"><span className="text-muted">{k}</span><span className="num font-medium">{formatPaise(v, c)}</span></p>
              <span className="mt-1 block h-2 overflow-hidden rounded-full bg-[#e8edf5]">
                <motion.span className={`block h-full rounded-full ${tone}`} initial={false} animate={{ width: `${(v / max) * 100}%` }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }} />
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-6">
        <table className="w-full text-[13px]">
          <thead className="text-muted">
            <tr>
              <th className="pb-1.5 text-left font-normal"><span className="sr-only">Measure</span></th>
              <th scope="col" className="pb-1.5 text-right font-normal">Original</th>
              <th scope="col" className="pb-1.5 text-right font-normal">Revised</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['Remaining', formatPaise(a.remaining_gross_obligations, c), formatPaise(b.remaining_gross_obligations, c)],
                ['Businesses', a.affected_business_ids.length, b.affected_business_ids.length],
                ['Cycles', a.selected_cycles.length, b.selected_cycles.length],
              ] as const
            ).map(([k, x, y]) => (
              <tr key={k} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-normal text-muted">{k}</th>
                <td className="num py-2 text-right">{x}</td>
                <td className={`num py-2 pl-3 text-right font-semibold ${x !== y ? 'text-brand' : ''}`}>{y}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div>
          <p className="mb-2 text-[13px] text-muted">Changes made</p>
          {changes.length === 0 ? (
            <p className="text-sm leading-relaxed text-muted">None yet. Try withdrawing a participant to see the network find a new settlement.</p>
          ) : (
            <ul className="max-h-60 space-y-1 overflow-y-auto">
              <AnimatePresence initial={false}>
                {changes.map((ch) => (
                  <motion.li key={ch.id} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-1 text-sm">
                    <span className={`min-w-0 flex-1 py-1 leading-snug ${ch.id === latest ? 'font-medium' : ''}`}>{ch.text}</span>
                    {ch.undo && <IconButton icon={Undo2} label={`Undo: ${ch.text}`} disabled={busy} onClick={() => onUndo(ch)} />}
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- Forms ---------- */

interface ToolProps {
  tool: Tool;
  network: NetworkPayload;
  baseline: NetworkPayload;
  busy: boolean;
  businessId: string;
  setBusinessId: (v: string) => void;
  invoiceId: string;
  setInvoiceId: (v: string) => void;
  apply: (text: string, change: () => Promise<unknown>, undo?: () => Promise<unknown>) => Promise<boolean>;
}

const ToolForm: React.FC<ToolProps> = ({ tool, network, baseline, busy, businessId, setBusinessId, invoiceId, setInvoiceId, apply }) => {
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [debtor, setDebtor] = useState('');
  const [creditor, setCreditor] = useState('');
  const nameOf = (id: string) => network.nodes.find((n) => n.business_id === id)?.business_name ?? id;
  const active = network.nodes.filter((n) => !n.is_withdrawn);
  const open = network.edges.filter((e) => e.outstanding_amount > 0);
  const usable = open.filter((e) => e.dispute_status !== 'open' && !e.exclusion_reasons.includes('excluded_by_restriction'));
  const invoice = open.find((e) => e.invoice_id === invoiceId);
  const minor = validAmount(amount) ? Math.round(Number(amount) * 100) : 0;

  const clean = (e: React.ChangeEvent<HTMLInputElement>) => setAmount(e.target.value.replace(/[,\s₹]/g, ''));
  const submit = (label: string, disabled: boolean, danger = false) => (
    <Button type="submit" size="sm" variant={danger ? 'danger' : 'primary'} className="w-full" disabled={disabled || busy}>{label}</Button>
  );
  const businessSelect = (value: string, set: (v: string) => void, list = active) => (
    <select className="nz-input" value={list.some((n) => n.business_id === value) ? value : ''} onChange={(e) => set(e.target.value)}>
      <option value="">Choose</option>
      {list.map((n) => <option key={n.business_id} value={n.business_id}>{n.business_name}</option>)}
    </select>
  );
  const invoiceSelect = (list: NetworkEdge[]) => (
    <select className="nz-input" value={list.some((e) => e.invoice_id === invoiceId) ? invoiceId : ''} onChange={(e) => setInvoiceId(e.target.value)}>
      <option value="">Choose, or select on the graph</option>
      {list.map((e) => <option key={e.invoice_id} value={e.invoice_id}>{e.invoice_number}, {e.debtor_id} to {e.creditor_id}, {formatPaise(e.outstanding_amount, e.currency)}</option>)}
    </select>
  );

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    let ok = false;
    if (tool === 'withdraw') {
      ok = await apply(`${nameOf(businessId)} withdrew`, () => api.simulatorMutate(LAB, { action: 'withdraw_business', target_id: businessId }), () => api.simulatorMutate(LAB, { action: 'reactivate_business', target_id: businessId }));
      if (ok) setBusinessId('');
    } else if ((tool === 'dispute' || tool === 'exclude') && invoice) {
      const id = invoice.invoice_id;
      ok = await apply(`${invoice.invoice_number} ${tool === 'dispute' ? 'disputed' : 'excluded'}`, () => api.simulatorMutate(LAB, { action: tool === 'dispute' ? 'dispute_invoice' : 'exclude_invoice', target_id: id }), () => api.simulatorMutate(LAB, { action: 'clear_dispute', target_id: id }));
      if (ok) setInvoiceId('');
    } else if (tool === 'amount' && invoice) {
      const { invoice_id: id, outstanding_amount: before, eligibility_status: status } = invoice;
      ok = await apply(
        `${invoice.invoice_number} changed to ${formatPaise(minor, invoice.currency)}`,
        () => api.updateInvoice(LAB, id, { outstanding_amount_major: amount }),
        () => api.updateInvoice(LAB, id, { outstanding_amount_major: major(before), eligibility_status: status })
      );
    } else if (tool === 'limit') {
      const before = network.nodes.find((n) => n.business_id === businessId)?.settlement_limit ?? null;
      ok = await apply(
        `${nameOf(businessId)} limited to ${formatPaise(minor)}`,
        () => api.simulatorMutate(LAB, { action: 'set_business_limit', target_id: businessId, limit_major: amount }),
        () => api.simulatorMutate(LAB, { action: 'set_business_limit', target_id: businessId, limit_major: before === null ? undefined : major(before) })
      );
    } else if (tool === 'business') {
      const ids = new Set(network.nodes.map((n) => n.business_id));
      let i = 1;
      while (ids.has(`N${i}`)) i += 1;
      ok = await apply(`${name.trim()} joined`, () => api.createBusiness(LAB, { business_id: `N${i}`, business_name: name.trim(), industry: 'Simulated business' }));
    } else if (tool === 'invoice') {
      const numbers = new Set(network.edges.map((x) => x.invoice_number));
      let i = 1;
      while (numbers.has(`SIM-${String(i).padStart(3, '0')}`)) i += 1;
      ok = await apply(`${nameOf(debtor)} now owes ${nameOf(creditor)} ${formatPaise(minor)}`, () =>
        api.createInvoice(LAB, { invoice_number: `SIM-${String(i).padStart(3, '0')}`, debtor_id: debtor, creditor_id: creditor, original_amount_major: amount, notes: 'Added in the simulator' })
      );
    }
    if (ok) {
      setAmount('');
      setName('');
    }
  };

  const amountTooHigh = !!invoice && minor > invoice.original_amount;
  return (
    <form onSubmit={(e) => void run(e)} className="space-y-3">
      {tool === 'withdraw' && (<><Field label="Business">{businessSelect(businessId, setBusinessId)}</Field>{submit('Withdraw', !active.some((n) => n.business_id === businessId), true)}</>)}
      {tool === 'dispute' && (<><Field label="Invoice">{invoiceSelect(usable)}</Field>{submit('Dispute invoice', !usable.some((e) => e.invoice_id === invoiceId))}</>)}
      {tool === 'exclude' && (<><Field label="Invoice">{invoiceSelect(usable)}</Field>{submit('Exclude invoice', !usable.some((e) => e.invoice_id === invoiceId))}</>)}
      {tool === 'amount' && (
        <>
          <Field label="Invoice">{invoiceSelect(open)}</Field>
          <Field label="New outstanding amount" flag={amountTooHigh ? 'missing' : undefined} flagText="Cannot exceed the original invoice amount" hint={invoice ? `Original amount ${formatPaise(invoice.original_amount, invoice.currency)}` : undefined}>
            <input className="nz-input num" inputMode="decimal" value={amount} onChange={clean} />
          </Field>
          {submit('Change amount', !invoice || !minor || amountTooHigh)}
        </>
      )}
      {tool === 'limit' && (
        <>
          <Field label="Business">{businessSelect(businessId, setBusinessId)}</Field>
          <Field label="Most it will offset (₹)" hint={baseline.nodes.length > 0 && businessId ? `Now offsetting ${formatPaise(network.nodes.find((n) => n.business_id === businessId)?.outgoing_offset ?? 0)}` : undefined}>
            <input className="nz-input num" inputMode="decimal" value={amount} onChange={clean} />
          </Field>
          {submit('Set limit', !active.some((n) => n.business_id === businessId) || !minor)}
        </>
      )}
      {tool === 'invoice' && (
        <>
          <Field label="Debtor (owes)">{businessSelect(debtor, setDebtor)}</Field>
          <Field label="Creditor (is owed)" flag={debtor && debtor === creditor ? 'missing' : undefined} flagText="Must be a different business">{businessSelect(creditor, setCreditor)}</Field>
          <Field label="Amount (₹)"><input className="nz-input num" inputMode="decimal" value={amount} onChange={clean} /></Field>
          {submit('Add invoice', !debtor || !creditor || debtor === creditor || !minor)}
        </>
      )}
      {tool === 'business' && (
        <>
          <Field label="Business name" hint="Add an invoice next to connect it."><input className="nz-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          {submit('Add business', !name.trim())}
        </>
      )}
    </form>
  );
};

export default SimulatorPage;
