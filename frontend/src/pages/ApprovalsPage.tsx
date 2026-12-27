import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Ban, Check, CheckCheck, ClipboardCheck, Gauge, LogOut, RefreshCw, ReceiptText, X } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { DecisionDialog, type DecisionKind } from '../components/DecisionDialog';
import { NetworkGraph, fullOffsets } from '../components/NetworkGraph';
import { Badge, Button, EmptyState, Notice, Overlay, PageHeader, PanelHeader, Segmented, buttonClass } from '../components/ui';
import { useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { formatPaise, formatPct, formatSigned, initialsOf } from '../lib/format';
import { resultToGraph } from '../lib/graph';
import { constraintLabel, decisionStatus, humanise, proposalStatus } from '../lib/labels';
import type { CompanyOffsetRow, ConstraintItem, ProposalApproval, SettlementProposal } from '../lib/types';

const PAGE = 12;
/** Default text the API writes when no reason was given. It only repeats the constraint. */
const AUTO_REASON = /\b(rejected proposal|execution of|approval of|on) v\d+\.$/;

const ApprovalsPage: React.FC = () => {
  const { proposals, openProposal, constraints, network, sessionId, activeParticipant, setActiveParticipant, nameOf, notify, refreshAll } = useNetZero();
  const [decision, setDecision] = useState<{ kind: DecisionKind; company: CompanyOffsetRow } | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved'>('all');
  const [shown, setShown] = useState(PAGE);
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const story = useRef<HTMLDivElement>(null);

  const p = openProposal ?? proposals[0] ?? null;
  const previous = p ? proposals.find((x) => x.version < p.version) ?? null : null;
  const causes = previous ? constraints.filter((c) => c.source_proposal_version === previous.version) : [];
  const invoiceNo = (id: string) => network!.edges.find((e) => e.invoice_id === id)?.invoice_number ?? id;

  useEffect(() => {
    setFilter('all');
    setShown(PAGE);
  }, [p?.proposal_id]);

  const act = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key);
    try {
      await fn();
      await refreshAll();
      notify(message);
      return true;
    } catch (err) {
      await refreshAll();
      notify(err instanceof Error ? err.message : 'The change could not be saved.', 'error');
      return false;
    } finally {
      setBusy(null);
    }
  };
  // Recalculating keeps the proposal's own constraints until it has been executed.
  const kept = p?.origin && p.origin.constraints.length > 0 && p.status !== 'executed' ? p : null;
  const create = (replanOf?: number) => act(replanOf ? 'create' : 'plain', () => api.createProposal(sessionId, replanOf), 'Settlement recalculated');
  const createButton = (
    <div className="flex flex-wrap gap-2">
      {kept && (
        <Button icon={RefreshCw} loading={busy === 'create'} disabled={!!busy} onClick={() => void create(kept.version)}>
          Recalculate with the same constraints
        </Button>
      )}
      <Button variant={kept ? 'secondary' : 'primary'} icon={kept ? undefined : RefreshCw} loading={busy === 'plain'} disabled={!!busy} onClick={() => void create()}>
        {kept ? 'Calculate without them' : 'Calculate a proposal'}
      </Button>
    </div>
  );

  if (!p) {
    return (
      <>
        <PageHeader title="Approvals" subtitle="Every affected business decides for itself before anything is settled." />
        <div className="nz-panel">
          <EmptyState icon={ClipboardCheck} title="No proposal to approve yet" action={<>{createButton}<Link to="/agent" className={buttonClass('secondary')}>Open AI Agent</Link></>}>
            Calculate a settlement proposal to see what each business would offset and collect their decisions.
          </EmptyState>
        </div>
      </>
    );
  }

  const ccy = p.target_currency;
  const st = proposalStatus(p.status);
  const open = p === openProposal && !p.is_stale;
  const approved = p.approvals.filter((a) => a.decision === 'approved');
  const pending = p.approvals.filter((a) => a.decision === 'pending');
  const companies = new Map(p.result.company_level_offsets.map((c) => [c.business_id, c]));
  const list = p.approvals
    .filter((a) => filter === 'all' || (filter === 'approved' ? a.decision === 'approved' : a.decision === 'pending'))
    .sort((a, b) => Number(b.business_id === activeParticipant) - Number(a.business_id === activeParticipant));
  const out = network!.nodes.filter((n) => n.is_withdrawn);

  const approveAll = async () => {
    const ok = await act(
      'bulk',
      async () => {
        for (const a of pending) await api.submitApproval(sessionId, p.version, { business_id: a.business_id, decision: 'approved', comment: 'Approved in bulk for demonstration' });
      },
      `${pending.length} approvals recorded`
    );
    if (ok) setBulk(false);
  };

  return (
    <>
      <PageHeader title="Approvals" subtitle="Every affected business decides for itself before anything is settled.">
        {open && pending.length > 1 && activeParticipant === 'ALL' && (
          <Button variant="secondary" icon={CheckCheck} onClick={() => setBulk(true)}>
            Approve all for demo
          </Button>
        )}
        {p.status === 'ready_to_execute' && !p.is_stale && (
          <Link to="/settlements" className={buttonClass('primary')}>
            Continue to settlement <ArrowRight className="size-4" />
          </Link>
        )}
      </PageHeader>

      {openProposal && p.is_stale && (
        <Notice tone="amber" className="mb-5">
          Balances changed after this proposal was calculated, so it can no longer be approved.
          <div className="mt-2.5">{createButton}</div>
        </Notice>
      )}

      <div ref={story} className="scroll-mt-20">
        <AnimatePresence initial={false}>
          {previous && causes.length > 0 && (
            <motion.div key={p.proposal_id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
              <ReplanStory
                from={previous}
                to={p}
                causes={causes}
                nameOf={nameOf}
                invoiceNo={invoiceNo}
                busy={busy}
                onLift={(c) =>
                  void act(
                    `lift-${c.id}`,
                    () => api.simulatorMutate(sessionId, { action: c.constraint_type === 'withdraw_business' ? 'reactivate_business' : 'clear_dispute', target_id: c.target_id }),
                    'Restriction lifted. Calculate a new proposal to include it.'
                  )
                }
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <section className="nz-panel grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]" aria-label="Proposal summary">
        <div className="flex min-w-0 flex-col p-5 sm:p-7">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-[-0.015em]">Proposal {p.version}</h2>
            <Badge tone={st.tone} dot>{st.label}</Badge>
          </div>
          <p className="num mt-1 text-[13px] text-muted">{p.proposal_id}</p>

          <p className="mt-6 text-sm text-muted">Total proposed offset</p>
          <p className="mt-0.5 text-[38px] font-semibold leading-tight tracking-[-0.04em] text-positive-ink sm:text-[44px]">
            <AnimatedNumber value={p.total_offset} currency={ccy} />
          </p>
          <p className="mt-1 text-sm text-muted">
            <span className="num">{formatPaise(p.remaining_gross_obligations, ccy)}</span> of <span className="num">{formatPaise(p.original_gross_obligations, ccy)}</span> would remain, a {formatPct(p.reduction_percentage)} reduction.
          </p>

          {p.approvals.length > 0 && (
            <div className="mt-auto pt-8">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-medium">
                  <span className="num">{approved.length}</span> of <span className="num">{p.approvals.length}</span> approvals received
                </p>
                <p className="text-[13px] text-muted">{pending.length ? `${pending.length} pending` : 'None pending'}</p>
              </div>
              <div role="progressbar" aria-label="Approvals received" aria-valuemin={0} aria-valuemax={p.approvals.length} aria-valuenow={approved.length} className="mt-2.5 flex gap-[3px]">
                {[...p.approvals]
                  .sort((a, b) => Number(b.decision === 'approved') - Number(a.decision === 'approved'))
                  .map((a, i) => (
                    <span key={a.business_id} className="h-2.5 flex-1 overflow-hidden rounded-[3px] bg-[#e8edf5] first:rounded-l-full last:rounded-r-full">
                      <motion.span
                        className={`block h-full origin-left ${a.decision === 'approved' ? 'bg-positive' : 'bg-risk'}`}
                        initial={false}
                        animate={{ scaleX: a.decision === 'pending' ? 0 : 1 }}
                        transition={{ duration: 0.35, delay: Math.min(i * 0.03, 0.4) }}
                      />
                    </span>
                  ))}
              </div>
            </div>
          )}
        </div>
        <ComparisonGraph proposal={p} />
      </section>
      {p.origin && <OriginPanel origin={p.origin} nameOf={nameOf} invoiceNo={invoiceNo} />}

      {p.approvals.length === 0 ? (
        <div className="nz-panel mt-5">
          <EmptyState icon={Ban} title="Nothing left to offset">
            Under the current restrictions no circular payments remain, so there is nothing to approve. Reinstate a business or lift a restriction to continue.
          </EmptyState>
        </div>
      ) : (
        <section className="mt-8" aria-label="Participants">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.015em]">Participants</h2>
              <p className="mt-0.5 text-sm text-muted">
                {!open
                  ? 'This proposal is closed to new decisions.'
                  : activeParticipant === 'ALL'
                    ? 'In this sandbox you can decide for any business.'
                    : `Viewing as ${nameOf(activeParticipant)}. Other businesses make their own decisions.`}
              </p>
            </div>
            <Segmented
              label="Filter participants"
              value={filter}
              onChange={(v) => { setFilter(v); setShown(PAGE); }}
              options={[
                { value: 'all', label: 'All' },
                { value: 'pending', label: `Pending (${pending.length})` },
                { value: 'approved', label: `Approved (${approved.length})` },
              ]}
            />
          </div>
          {activeParticipant !== 'ALL' && !p.approvals.some((a) => a.business_id === activeParticipant) && (
            <Notice tone="neutral" className="mb-4">{nameOf(activeParticipant)} is not affected by this proposal, so no decision is needed.</Notice>
          )}
          {list.length === 0 && <p className="nz-panel px-5 py-8 text-center text-sm text-muted">No participants in this group.</p>}
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.slice(0, shown).map((a) => {
              const c = companies.get(a.business_id);
              return (
                c && (
                  <ParticipantCard
                    key={a.business_id}
                    approval={a}
                    company={c}
                    currency={ccy}
                    canDecide={open && (activeParticipant === 'ALL' || activeParticipant === a.business_id)}
                    highlighted={activeParticipant === a.business_id}
                    onDecide={(kind) => setDecision({ kind, company: c })}
                  />
                )
              );
            })}
          </ul>
          {list.length > shown && (
            <div className="mt-5 text-center">
              <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</Button>
            </div>
          )}
        </section>
      )}

      {out.length > 0 && (
        <section className="nz-panel mt-6 overflow-hidden" aria-label="Businesses not participating">
          <PanelHeader title="Not participating" hint="Their invoices stay outstanding and are paid as normal." />
          <ul className="divide-y divide-line">
            {out.map((n) => (
              <li key={n.business_id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{n.business_name}</span>
                {(activeParticipant === 'ALL' || activeParticipant === n.business_id) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busy === n.business_id}
                    onClick={() => void act(n.business_id, () => api.simulatorMutate(sessionId, { action: 'reactivate_business', target_id: n.business_id }), `${n.business_name} can take part again. Calculate a new proposal to include it.`)}
                  >
                    Reinstate
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!openProposal && <div className="mt-6 flex justify-center">{createButton}</div>}

      <DecisionDialog
        request={decision}
        proposal={p}
        onClose={() => setDecision(null)}
        onReplanned={() => {
          if (activeParticipant !== 'ALL') setActiveParticipant('ALL');
          window.setTimeout(() => story.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 260);
        }}
      />
      <Overlay
        open={bulk}
        onClose={() => setBulk(false)}
        title="Approve for every pending business?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulk(false)}>Cancel</Button>
            <Button variant="success" loading={busy === 'bulk'} onClick={() => void approveAll()}>Record {pending.length} approvals</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#46546a]">
          This is a sandbox shortcut. In practice each business approves for itself. An approval of {formatPaise(p.total_offset, ccy)} in total offsets will be recorded for:
        </p>
        <ul className="mt-4 max-h-60 divide-y divide-line overflow-y-auto rounded-control border border-line text-sm">
          {pending.map((a) => <li key={a.business_id} className="px-4 py-2.5">{nameOf(a.business_id)}</li>)}
        </ul>
      </Overlay>
    </>
  );
};

/** Where the proposal came from, and the constraints that apply to it alone. */
export const OriginPanel: React.FC<{ origin: NonNullable<SettlementProposal['origin']>; nameOf: (id: string) => string; invoiceNo: (id: string) => string }> = ({ origin, nameOf, invoiceNo }) => (
  <section className="nz-panel mt-5 grid gap-5 p-5 sm:grid-cols-2 sm:p-7" aria-label="Proposal constraints">
    <div className="min-w-0">
      <h2 className="text-sm font-semibold">Constraints for this proposal only</h2>
      <ul className="mt-2 space-y-1 text-sm">
        {origin.constraints.length ? origin.constraints.map((c) => <li key={c.id}>{constraintLabel(c, nameOf, invoiceNo)}</li>) : <li>None</li>}
      </ul>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">They stay in force if this proposal is recalculated. Company settings are unchanged.</p>
    </div>
    <div className="min-w-0">
      <h2 className="text-sm font-semibold">Original request</h2>
      <p className="mt-2 text-sm leading-relaxed [overflow-wrap:anywhere]">“{origin.objective}”</p>
    </div>
  </section>
);

/* ---------- Before and after ---------- */

const ComparisonGraph: React.FC<{ proposal: SettlementProposal }> = ({ proposal: p }) => {
  const [view, setView] = useState<'before' | 'after'>('before');
  const g = useMemo(() => resultToGraph(p.result), [p]);
  const after = view === 'after';
  const applied = useMemo(() => (after ? fullOffsets(g.edges) : {}), [after, g]);
  const open = g.edges.filter((e) => e.outstanding_amount - (after ? e.offset_amount : 0) > 0).length;
  return (
    <div className="flex min-w-0 flex-col border-t border-line bg-wash lg:border-l lg:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
        <Segmented size="sm" label="Compare proposal" value={view} onChange={setView} options={[{ value: 'before', label: 'Before' }, { value: 'after', label: 'After' }]} />
        <p className="text-[13px] text-muted">
          <span className="num font-semibold text-ink"><AnimatedNumber value={after ? p.remaining_gross_obligations : p.original_gross_obligations} currency={p.target_currency} /></span> across {open} {open === 1 ? 'invoice' : 'invoices'}
        </p>
      </div>
      <div className="h-[300px] shrink-0 lg:h-auto lg:min-h-[350px] lg:flex-1">
        <NetworkGraph key={p.proposal_id} nodes={g.nodes} edges={g.edges} applied={applied} interactive={false} density={g.nodes.length <= 7 ? 'medium' : 'dot'} padding={0.08} />
      </div>
    </div>
  );
};

/* ---------- Rejection and replanning ---------- */

const ReplanStory: React.FC<{
  from: SettlementProposal;
  to: SettlementProposal;
  causes: ConstraintItem[];
  nameOf: (id: string) => string;
  invoiceNo: (id: string) => string;
  busy: string | null;
  onLift: (c: ConstraintItem) => void;
}> = ({ from, to, causes, nameOf, invoiceNo, busy, onLift }) => {
  const ccy = to.target_currency;
  const who = nameOf(causes[0].source_business_id || causes[0].target_id);
  const verb = causes[0].constraint_type === 'business_cap' ? 'set a limit on' : causes[0].constraint_type === 'exclude_invoice' ? 'excluded invoices from' : 'declined';
  const rows = [
    ['Offset', from.total_offset, to.total_offset],
    ['Left to pay', from.remaining_gross_obligations, to.remaining_gross_obligations],
  ] as const;
  return (
    <section className="nz-panel mb-5 overflow-hidden" aria-label="Why the proposal changed">
      <div className="grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="min-w-0 p-5 sm:p-7">
          <h2 className="text-lg font-semibold tracking-[-0.015em]">{who} {verb} proposal {from.version}</h2>
          <p className="mt-1.5 max-w-[58ch] text-sm leading-relaxed text-[#46546a]">
            All participants must accept the same version, so proposal {from.version} is no longer valid. The settlement was recalculated as proposal {to.version} and earlier approvals do not carry over.
          </p>
          <h3 className="mt-5 text-[13px] text-muted">Updated constraints</h3>
          <ul className="mt-2 space-y-2">
            {causes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-control bg-warn-soft px-3.5 py-2.5 text-sm">
                <span className="min-w-0 flex-1 basis-48">
                  <span className="font-medium">{constraintLabel(c, nameOf, invoiceNo)}</span>
                  {c.reason && !AUTO_REASON.test(c.reason) && <span className="mt-0.5 block text-[13px] text-warn-ink [overflow-wrap:anywhere]">“{c.reason}”</span>}
                </span>
                {['withdraw_business', 'exclude_invoice'].includes(c.constraint_type) && (
                  <Button size="sm" variant="secondary" loading={busy === `lift-${c.id}`} disabled={!!busy} onClick={() => onLift(c)}>
                    Lift
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex min-w-0 flex-col justify-center gap-6 border-t border-line bg-wash p-5 sm:p-7 lg:border-l lg:border-t-0">
          {rows.map(([label, a, b]) => {
            const max = Math.max(from.original_gross_obligations, to.original_gross_obligations, 1);
            const tone = label === 'Offset' ? 'bg-positive' : 'bg-brand';
            return (
              <div key={label}>
                <p className="text-sm font-medium">{label}</p>
                {([[`Proposal ${from.version}`, a, true], [`Proposal ${to.version}`, b, false]] as const).map(([name, v, old]) => (
                  <div key={name} className="mt-2 grid grid-cols-[84px_1fr_auto] items-center gap-3 text-[13px]">
                    <span className="text-muted">{name}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-[#e3e9f3]">
                      <motion.span
                        className={`block h-full rounded-full ${old ? 'bg-[#a9b5c7]' : tone}`}
                        initial={{ width: old ? `${(a / max) * 100}%` : `${(a / max) * 100}%` }}
                        animate={{ width: `${(v / max) * 100}%` }}
                        transition={{ duration: 0.7, delay: 0.35, ease: [0.22, 1, 0.36, 1] }}
                      />
                    </span>
                    <span className={`num text-right font-semibold ${old ? 'text-muted' : ''}`}>{formatPaise(v, ccy)}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

/* ---------- Participant ---------- */

const ParticipantCard: React.FC<{
  approval: ProposalApproval;
  company: CompanyOffsetRow;
  currency: string;
  canDecide: boolean;
  highlighted: boolean;
  onDecide: (k: DecisionKind) => void;
}> = ({ approval: a, company: c, currency, canDecide, highlighted, onDecide }) => {
  const st = decisionStatus(a.decision);
  const done = a.decision === 'approved';
  const rows = [
    ['Payables', formatPaise(c.outgoing_before, currency), formatPaise(c.outgoing_after, currency)],
    ['Receivables', formatPaise(c.incoming_before, currency), formatPaise(c.incoming_after, currency)],
    ['Net position', formatSigned(c.net_position_before, currency), formatSigned(c.net_position_after, currency)],
  ];
  return (
    <li className={`nz-panel flex flex-col overflow-hidden transition-[border-color] duration-200 ${highlighted ? '!border-brand' : done ? '!border-[#a5dfcd]' : ''}`}>
      <div className="flex items-start gap-3 px-5 pt-5">
        <span className={`num grid size-10 shrink-0 place-items-center rounded-[11px] text-[13px] font-semibold text-white transition-colors duration-300 ${done ? 'bg-positive-ink' : 'bg-ink'}`}>
          {done ? <Check className="size-4" strokeWidth={2.75} /> : initialsOf(c.business_name)}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold tracking-[-0.01em]" title={c.business_name}>{c.business_name}</h3>
          <p className="num text-[13px] text-muted">{c.business_id}</p>
        </div>
        <Badge tone={st.tone}>{st.label === 'Decision pending' ? 'Pending' : st.label}</Badge>
      </div>
      <div className="flex-1 px-5 pb-4 pt-4">
        <p className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-muted">Eligible offset</span>
          <span className="num text-[17px] font-semibold text-positive-ink">{formatPaise(Math.max(c.outgoing_offset, c.incoming_offset), currency)}</span>
        </p>
        <table className="mt-3 w-full text-[13px]">
          <thead className="text-muted">
            <tr>
              <th className="pb-1.5 text-left font-normal"><span className="sr-only">Measure</span></th>
              <th scope="col" className="pb-1.5 text-right font-normal">Before</th>
              <th scope="col" className="pb-1.5 text-right font-normal">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, x, y]) => (
              <tr key={k} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-normal text-muted">{k}</th>
                <td className="num py-2 text-right">{x}</td>
                <td className="num py-2 text-right font-semibold">{y}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {a.comment && <p className="mt-3 text-[13px] leading-relaxed text-muted [overflow-wrap:anywhere]">“{a.comment}”</p>}
      </div>
      {canDecide && (
        <div className="border-t border-line px-5 py-4">
          {!done && (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="success" icon={Check} onClick={() => onDecide('approve')}>Approve</Button>
              <Button variant="quietDanger" icon={X} onClick={() => onDecide('reject')}>Reject</Button>
            </div>
          )}
          <div className={`flex flex-wrap justify-between gap-x-1 ${done ? '' : 'mt-2'}`}>
            <Button size="sm" variant="ghost" className="!px-2" icon={Gauge} onClick={() => onDecide('limit')}>Limit</Button>
            <Button size="sm" variant="ghost" className="!px-2" icon={ReceiptText} onClick={() => onDecide('exclude')}>Exclude invoice</Button>
            <Button size="sm" variant="ghost" className="!px-2" icon={LogOut} onClick={() => onDecide('withdraw')}>Withdraw</Button>
          </div>
        </div>
      )}
    </li>
  );
};

export default ApprovalsPage;
