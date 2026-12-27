import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check, CircleCheck, FileJson, FileText, History, Landmark, ListTree, ScrollText } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { NetworkGraph, fullOffsets, type Applied } from '../components/NetworkGraph';
import { Badge, Button, CheckList, Disclosure, EmptyState, Notice, Overlay, PageHeader, Rows, Tabs, buttonClass, toCheckItems } from '../components/ui';
import { OriginPanel } from './ApprovalsPage';
import { useNetZero } from '../context/NetZeroContext';
import { api, downloadCertificate } from '../lib/api';
import { formatPaise, formatPct, formatTimestamp } from '../lib/format';
import { resultToGraph } from '../lib/graph';
import { humanise, proposalStatus } from '../lib/labels';
import type { SettlementExecution, SettlementProposal } from '../lib/types';

type Tab = 'pending' | 'ready' | 'completed' | 'invalidated';

const SettlementsPage: React.FC = () => {
  const { proposals, executions, sessionId } = useNetZero();
  const groups = useMemo(() => {
    const live = (p: SettlementProposal) => !p.is_stale;
    return {
      pending: proposals.filter((p) => p.status === 'proposed' && live(p)),
      ready: proposals.filter((p) => p.status === 'ready_to_execute' && live(p)),
      invalidated: proposals.filter((p) => ['superseded', 'rejected'].includes(p.status) || (['proposed', 'ready_to_execute'].includes(p.status) && p.is_stale)),
    };
  }, [proposals]);
  const first = (): Tab => (groups.ready.length ? 'ready' : groups.pending.length ? 'pending' : executions.length ? 'completed' : 'pending');
  const [tab, setTab] = useState<Tab>(first);
  const [picked, setPicked] = useState<string | null>(null);
  const [justExecuted, setJustExecuted] = useState<string | null>(null);
  // Re-open the most relevant tab only when the workspace itself changes.
  useEffect(() => {
    setTab(first());
    setPicked(null);
    setJustExecuted(null);
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const items: Array<{ id: string; title: string; note: string; amount: number; currency: string }> =
    tab === 'completed'
      ? executions.map((e) => ({ id: e.execution_id, title: `Proposal ${e.proposal_version}`, note: formatTimestamp(e.executed_at), amount: e.total_offset, currency: e.target_currency }))
      : groups[tab].map((p) => ({ id: p.proposal_id, title: `Proposal ${p.version}`, note: formatTimestamp(p.created_at), amount: p.total_offset, currency: p.target_currency }));
  const id = items.some((i) => i.id === picked) ? picked : items[0]?.id ?? null;
  const execution = tab === 'completed' ? executions.find((e) => e.execution_id === id) : undefined;
  const proposal = tab !== 'completed' ? groups[tab].find((p) => p.proposal_id === id) : undefined;

  return (
    <>
      <PageHeader title="Settlements" subtitle="Execute approved offsets and keep a verifiable record of each one." />
      <Tabs
        label="Settlement status"
        value={tab}
        onChange={(t) => { setTab(t); setPicked(null); setJustExecuted(null); }}
        tabs={[
          { value: 'pending', label: 'Pending', count: groups.pending.length },
          { value: 'ready', label: 'Ready for Execution', count: groups.ready.length },
          { value: 'completed', label: 'Completed', count: executions.length },
          { value: 'invalidated', label: 'Invalidated', count: groups.invalidated.length },
        ]}
      />
      <div role="tabpanel" className="mt-6">
        {!id ? (
          <Empty tab={tab} />
        ) : (
          <div className={items.length > 1 ? 'grid items-start gap-5 lg:grid-cols-[232px_minmax(0,1fr)]' : ''}>
            {items.length > 1 && (
              <ul className="flex gap-2 overflow-x-auto pb-1 lg:max-h-[640px] lg:flex-col lg:gap-1 lg:overflow-y-auto" aria-label="Settlements">
                {items.map((i) => (
                  <li key={i.id} className="shrink-0">
                    <button
                      type="button"
                      aria-current={i.id === id || undefined}
                      onClick={() => { setPicked(i.id); setJustExecuted(null); }}
                      className={`w-full rounded-control px-3.5 py-3 text-left transition-colors ${i.id === id ? 'bg-brand-soft' : 'hover:bg-wash'}`}
                    >
                      <span className="flex items-baseline justify-between gap-4 text-sm font-medium">
                        {i.title}
                        <span className="num text-[13px]">{formatPaise(i.amount, i.currency)}</span>
                      </span>
                      <span className="mt-0.5 block text-[13px] text-muted">{i.note}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {proposal && (
              <ProposalDetail
                key={proposal.proposal_id}
                proposal={proposal}
                tab={tab as Exclude<Tab, 'completed'>}
                onExecuted={(e) => {
                  setJustExecuted(e.execution_id);
                  setPicked(e.execution_id);
                  setTab('completed');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            )}
            {execution && <ExecutionDetail key={execution.execution_id} execution={execution} celebrate={justExecuted === execution.execution_id} />}
          </div>
        )}
      </div>
    </>
  );
};

const Empty: React.FC<{ tab: Tab }> = ({ tab }) => {
  const copy = {
    pending: ['No settlement is waiting for approvals', 'New proposals appear here while participants decide.', '/agent', 'Run the agent'],
    ready: ['Nothing is ready to execute', 'A settlement moves here once every participant has approved the same version.', '/approvals', 'Review approvals'],
    completed: ['No settlements yet', 'Executed settlements appear here with their certificate and ledger entries.', '/network', 'Open network'],
    invalidated: ['No invalidated proposals', 'Proposals replaced after a rejection or a balance change are kept here for reference.', null, ''],
  }[tab] as [string, string, string | null, string];
  return (
    <div className="nz-panel">
      <EmptyState icon={tab === 'invalidated' ? History : Landmark} title={copy[0]} action={copy[2] && <Link to={copy[2]} className={buttonClass('secondary')}>{copy[3]}</Link>}>
        {copy[1]}
      </EmptyState>
    </div>
  );
};

const Figures: React.FC<{ items: Array<[string, React.ReactNode, string?]> }> = ({ items }) => (
  <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3 xl:grid-cols-5">
    {items.map(([k, v, tone]) => (
      <div key={k} className="min-w-0">
        <dt className="text-[13px] text-muted">{k}</dt>
        <dd className={`mt-0.5 text-xl font-semibold tracking-[-0.02em] ${tone ?? ''}`}>{v}</dd>
      </div>
    ))}
  </dl>
);

/* ---------- Before execution ---------- */

const ProposalDetail: React.FC<{ proposal: SettlementProposal; tab: 'pending' | 'ready' | 'invalidated'; onExecuted: (e: SettlementExecution) => void }> = ({ proposal: p, tab, onExecuted }) => {
  const { sessionId, executions, openProposal, refreshAll, network, nameOf } = useNetZero();
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ccy = p.target_currency;
  const g = useMemo(() => resultToGraph(p.result), [p]);
  const st = proposalStatus(p.status);
  const affected = p.result.invoice_level_offsets.filter((i) => i.offset_amount > 0);
  const approved = p.approvals.filter((a) => a.decision === 'approved').length;
  const check = (name: string) => p.result.verification_results.checks.find((c) => c.check === name)?.passed ?? false;
  const current = openProposal?.proposal_id === p.proposal_id;
  const waiting = p.approvals.length - approved;

  const checks = [
    { label: 'All participants approved', passed: waiting === 0 && p.approvals.length > 0, pending: true, detail: `${approved} of ${p.approvals.length} received` },
    { label: 'Current proposal version', passed: current, detail: current ? undefined : 'A newer version has replaced this one' },
    { label: 'Balances unchanged', passed: !p.is_stale, detail: p.is_stale ? 'Ledger balances changed since this was calculated' : undefined },
    { label: 'Offsets within capacity', passed: check('capacity_and_no_new_obligations') },
    { label: 'Net positions preserved', passed: check('net_position_preservation') },
    { label: 'Eligible invoices confirmed', passed: check('ineligible_and_withdrawn_untouched') },
    { label: 'Duplicate execution prevented', passed: !executions.some((e) => e.proposal_id === p.proposal_id), detail: 'A second attempt returns the original record' },
  ];
  const ready = tab === 'ready' && p.status === 'ready_to_execute' && checks.every((c) => c.passed);

  const execute = async () => {
    setSaving(true);
    setError(null);
    try {
      const { execution } = await api.executeSettlement(sessionId, p.version, `settle-${p.proposal_id}`);
      await refreshAll();
      onExecuted(execution);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The settlement could not be executed. No balances were changed.');
      await refreshAll();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0 space-y-5">
      {tab === 'invalidated' && (
        <Notice tone="neutral" icon={History}>
          {humanise(p.invalidation_reason) || 'This proposal is no longer valid and cannot be executed.'}
        </Notice>
      )}
      {p.origin && <OriginPanel origin={p.origin} nameOf={nameOf} invoiceNo={(id) => network!.edges.find((e) => e.invoice_id === id)?.invoice_number ?? id} />}
      <section className="nz-panel overflow-hidden">
        <div className="p-5 sm:p-7">
          <div className="mb-6 flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-[-0.015em]">Proposal {p.version}</h2>
            <Badge tone={tab === 'invalidated' ? 'neutral' : st.tone} dot>{tab === 'invalidated' ? 'No longer valid' : st.label}</Badge>
          </div>
          <Figures
            items={[
              ['Original obligations', <span className="num">{formatPaise(p.original_gross_obligations, ccy)}</span>],
              [tab === 'ready' ? 'Approved offset' : 'Proposed offset', <span className="num">{formatPaise(p.total_offset, ccy)}</span>, 'text-positive-ink'],
              ['Would remain', <span className="num">{formatPaise(p.remaining_gross_obligations, ccy)}</span>],
              ['Businesses', <span className="num">{p.affected_business_ids.length}</span>],
              ['Invoices affected', <span className="num">{affected.length}</span>],
            ]}
          />
        </div>
        {tab !== 'invalidated' && (
          <div className="grid border-t border-line lg:grid-cols-[minmax(0,1.3fr)_minmax(300px,1fr)]">
            <div className="h-[300px] min-w-0 bg-wash lg:h-auto lg:min-h-[420px]">
              <NetworkGraph nodes={g.nodes} edges={g.edges} interactive={false} density={g.nodes.length <= 7 ? 'medium' : 'dot'} />
            </div>
            <div className="min-w-0 border-t border-line p-5 sm:p-6 lg:border-l lg:border-t-0">
              <h3 className="mb-4 text-[15px] font-semibold">Before execution</h3>
              <CheckList checks={checks} />
              <Button size="lg" className="mt-6 w-full" disabled={!ready} onClick={() => { setError(null); setConfirm(true); }}>
                Execute Sandbox Settlement
              </Button>
              {!ready && waiting > 0 && (
                <Link to="/approvals" className="mt-3 flex items-center justify-center gap-1.5 text-sm font-medium text-brand hover:underline">
                  {waiting} {waiting === 1 ? 'approval' : 'approvals'} outstanding <ArrowRight className="size-3.5" />
                </Link>
              )}
            </div>
          </div>
        )}
      </section>
      <InvoiceTable proposal={p} />

      <Overlay
        open={confirm}
        onClose={() => !saving && setConfirm(false)}
        title="Execute this settlement?"
        footer={
          <>
            <Button variant="secondary" disabled={saving} onClick={() => setConfirm(false)}>Cancel</Button>
            <Button loading={saving} onClick={() => void execute()}>Execute settlement</Button>
          </>
        }
      >
        {error && <Notice className="mb-4">{error}</Notice>}
        <p className="text-sm leading-relaxed text-[#46546a]">
          The approved offsets will be written to the sandbox ledger in one step. Invoice balances change permanently in this workspace. No real funds move.
        </p>
        <Rows
          className="mt-4"
          rows={[
            ['Proposal', `Version ${p.version}`],
            ['Offset', <span className="num text-positive-ink">{formatPaise(p.total_offset, ccy)}</span>],
            ['Left to pay', <span className="num">{formatPaise(p.remaining_gross_obligations, ccy)}</span>],
            ['Invoices updated', <span className="num">{affected.length}</span>],
          ]}
        />
      </Overlay>
    </div>
  );
};

const InvoiceTable: React.FC<{ proposal: SettlementProposal }> = ({ proposal: p }) => {
  const { nameOf } = useNetZero();
  const rows = p.result.invoice_level_offsets.filter((i) => i.offset_amount > 0);
  return (
    <section className="nz-panel overflow-hidden" aria-label="Affected invoices">
      <h3 className="border-b border-line px-5 py-3.5 text-[15px] font-semibold">Affected invoices</h3>
      <div className="max-h-[420px] overflow-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead className="sticky top-0 bg-wash text-[13px] text-muted">
            <tr>
              <th scope="col" className="px-5 py-2.5 text-left font-medium">Invoice</th>
              <th scope="col" className="px-3 py-2.5 text-left font-medium">Owed by and to</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Before</th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">Offset</th>
              <th scope="col" className="px-5 py-2.5 text-right font-medium">Remaining</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.invoice_id} className="border-t border-line">
                <td className="num whitespace-nowrap px-5 py-2.5 text-[13px]">{i.invoice_number}</td>
                <td className="px-3 py-2.5">{nameOf(i.debtor_id)} to {nameOf(i.creditor_id)}</td>
                <td className="num px-3 py-2.5 text-right">{formatPaise(i.outstanding_before, i.currency)}</td>
                <td className="num px-3 py-2.5 text-right text-positive-ink">{formatPaise(i.offset_amount, i.currency)}</td>
                <td className="num px-5 py-2.5 text-right font-medium">{formatPaise(i.remaining_after, i.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};

/* ---------- After execution ---------- */

const ExecutionDetail: React.FC<{ execution: SettlementExecution; celebrate: boolean }> = ({ execution: e, celebrate }) => {
  const { proposals, nameOf, notify } = useNetZero();
  const reduce = useReducedMotion();
  const animate = celebrate && !reduce;
  const [phase, setPhase] = useState<'before' | 'dissolving' | 'done'>(animate ? 'before' : 'done');
  const [ledger, setLedger] = useState(false);
  const [downloading, setDownloading] = useState<'pdf' | 'json' | null>(null);
  const ccy = e.target_currency;
  const p = proposals.find((x) => x.proposal_id === e.proposal_id);
  const g = useMemo(() => (p ? resultToGraph(p.result) : null), [p]);
  const applied: Applied = useMemo(() => (g && phase !== 'before' ? fullOffsets(g.edges) : {}), [g, phase]);
  const highlight = useMemo(() => (phase === 'before' ? new Set(e.journal_entries.map((j) => j.invoice_id)) : null), [phase, e]);
  const gross = e.before_snapshot?.gross ?? e.total_offset + e.remaining_gross_obligations;

  useEffect(() => {
    if (!animate) return;
    const a = window.setTimeout(() => setPhase('dissolving'), 1100);
    const b = window.setTimeout(() => setPhase('done'), 1900);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [animate]);

  const download = async (format: 'pdf' | 'json') => {
    setDownloading(format);
    try {
      await downloadCertificate(e.execution_id, format);
      notify(`Certificate downloaded as ${format.toUpperCase()}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The certificate could not be downloaded.', 'error');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="min-w-0 space-y-5">
      <section className="nz-panel overflow-hidden">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="flex min-w-0 flex-col p-5 sm:p-7" aria-live="polite">
            <motion.span
              initial={animate ? { scale: 0.4, opacity: 0 } : false}
              animate={phase === 'done' ? { scale: 1, opacity: 1 } : { scale: 0.4, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 260, damping: 20 }}
              className="grid size-12 place-items-center rounded-full bg-positive text-white"
            >
              <Check className="size-6" strokeWidth={2.5} />
            </motion.span>
            <h2 className="mt-5 text-[26px] font-semibold leading-tight tracking-[-0.03em]">{phase === 'done' ? 'Settlement completed' : 'Applying offsets'}</h2>
            <p className="mt-1 text-[13px] text-muted">{formatTimestamp(e.executed_at)}, proposal {e.proposal_version}</p>
            <p className="mt-6 text-[34px] font-semibold leading-tight tracking-[-0.04em] text-positive-ink sm:text-[40px]">
              <AnimatedNumber value={phase === 'before' ? 0 : e.total_offset} currency={ccy} duration={0.8} />
            </p>
            <p className="text-[15px] text-muted">obligations offset</p>
            <p className="mt-4 text-[22px] font-semibold tracking-[-0.02em]">
              <AnimatedNumber value={phase === 'before' ? gross : e.remaining_gross_obligations} currency={ccy} duration={0.8} />
            </p>
            <p className="text-[15px] text-muted">remaining</p>
            {e.verification.all_passed && (
              <p className="mt-6 flex items-center gap-2 text-sm font-medium text-positive-ink">
                <CircleCheck className="size-[18px]" strokeWidth={1.75} /> Net financial positions preserved
              </p>
            )}
          </div>
          <div className="h-[300px] min-w-0 border-t border-line bg-wash lg:h-auto lg:min-h-[430px] lg:border-l lg:border-t-0">
            {g ? (
              <NetworkGraph nodes={g.nodes} edges={g.edges} applied={applied} highlight={highlight} interactive={false} density={g.nodes.length <= 7 ? 'medium' : 'dot'} />
            ) : (
              <p className="grid h-full place-items-center px-6 text-center text-sm text-muted">The network for this settlement is not available.</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line px-5 py-4 sm:px-7">
          <Button icon={FileText} loading={downloading === 'pdf'} disabled={!!downloading} onClick={() => void download('pdf')}>Download PDF Certificate</Button>
          <Button variant="secondary" icon={FileJson} loading={downloading === 'json'} disabled={!!downloading} onClick={() => void download('json')}>Download JSON</Button>
          <Button variant="secondary" icon={ListTree} onClick={() => setLedger(true)}>View Ledger Entries</Button>
          <Link to={`/audit?event=${encodeURIComponent(e.execution_id)}`} className={buttonClass('secondary')}>
            <ScrollText className="size-4" strokeWidth={1.75} /> View Audit Record
          </Link>
        </div>
      </section>

      <section className="nz-panel p-5 sm:p-7">
        <Figures
          items={[
            ['Original obligations', <span className="num">{formatPaise(gross, ccy)}</span>],
            ['Offset', <span className="num">{formatPaise(e.total_offset, ccy)}</span>, 'text-positive-ink'],
            ['Remaining', <span className="num">{formatPaise(e.remaining_gross_obligations, ccy)}</span>],
            ['Reduction', <span className="num">{formatPct(e.reduction_percentage)}</span>],
            ['Businesses', <span className="num">{e.approval_snapshot.length}</span>],
          ]}
        />
        <Disclosure className="mt-6 border-t border-line pt-4" summary={`${e.verification.passed_count} of ${e.verification.total_checks} checks passed at execution`}>
          <CheckList checks={toCheckItems(e.verification.checks)} />
          <Rows
            className="mt-4 text-[13px]"
            rows={[
              ['Execution ID', <span className="num">{e.execution_id}</span>],
              ['Proposal ID', <span className="num">{e.proposal_id}</span>],
              ['Duplicate protection key', <span className="num">{e.idempotency_key}</span>],
            ]}
          />
        </Disclosure>
      </section>

      <Overlay variant="drawer" width="640px" open={ledger} onClose={() => setLedger(false)} title="Ledger entries" description={`${e.journal_entries.length} entries recorded together on ${formatTimestamp(e.executed_at)}`}>
        <ul className="divide-y divide-line">
          {e.journal_entries.map((j) => (
            <li key={j.entry_id} className="py-3.5 first:pt-0">
              <div className="flex items-baseline justify-between gap-4">
                <span className="num text-[13px] font-medium">{j.invoice_number}</span>
                <span className="num text-sm font-semibold text-positive-ink">{formatPaise(j.offset_amount, j.currency)} offset</span>
              </div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px] text-muted">
                <span>{nameOf(j.debtor_id)} to {nameOf(j.creditor_id)}</span>
                <span className="num">{formatPaise(j.outstanding_before, j.currency)} → {formatPaise(j.outstanding_after, j.currency)}</span>
              </div>
              <p className="num mt-1 text-xs text-muted">{j.entry_id}</p>
            </li>
          ))}
        </ul>
      </Overlay>
    </div>
  );
};

export default SettlementsPage;
