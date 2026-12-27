import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Network as NetworkIcon, PanelRightClose, PanelRightOpen, Play, ShieldCheck, Square, Workflow } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { NetworkGraph, type NetworkGraphHandle } from '../components/NetworkGraph';
import { CycleList, GraphControls, GraphLegend, usePresentation, useSettlementPlayback } from '../components/graphParts';
import { Badge, Button, CheckList, Disclosure, EmptyState, IconButton, Rows, Segmented, buttonClass, toCheckItems } from '../components/ui';
import { SCENARIOS, useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { formatDate, formatPaise, formatPct, formatSigned } from '../lib/format';
import { constraintLabel, reasonLabels } from '../lib/labels';
import { DEFAULT_OBJECTIVE } from '../lib/objectives';
import type { NetworkEdge, NetworkNode } from '../lib/types';

const NetworkPage: React.FC = () => {
  const { network, sessionId, activeScenario, activeParticipant, refreshAll, notify, runAgent, agentBusy, nameOf, openProposal } = useNetZero();
  const navigate = useNavigate();
  const graph = useRef<NetworkGraphHandle | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'before' | 'after'>('before');
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [panel, setPanel] = useState(true);
  const [minimap, setMinimap] = useState(true);
  const [busy, setBusy] = useState(false);
  const present = usePresentation(stage);

  const net = network!;
  const opt = net.optimization;
  const ccy = opt.target_currency;
  const { playback, play, stop, full } = useSettlementPlayback(net.edges, opt.selected_cycles, () => setView('after'));
  const large = net.nodes.length > 7;
  const canOffset = opt.total_offset > 0;

  useEffect(() => {
    stop();
    setView('before');
    setCycleId(null);
    setNodeId(null);
    setEdgeId(null);
  }, [sessionId, stop]);

  useEffect(() => {
    if (activeParticipant === 'ALL') return;
    setEdgeId(null);
    setNodeId(activeParticipant);
    setPanel(true);
  }, [activeParticipant]);

  const highlight = useMemo(() => {
    if (playback) return playback.highlight;
    const c = opt.selected_cycles.find((x) => x.cycle_id === cycleId);
    return c ? new Set(c.invoice_ids) : null;
  }, [playback, cycleId, opt]);
  const applied = playback ? playback.applied : view === 'after' ? full : {};
  const shownOffset = playback ? Object.values(playback.applied).reduce((s, v) => s + v, 0) : opt.total_offset;

  const node = net.nodes.find((n) => n.business_id === nodeId) ?? null;
  const edge = net.edges.find((e) => e.invoice_id === edgeId) ?? null;

  const pickNode = (id: string | null) => {
    setNodeId(id);
    setEdgeId(null);
    if (id) setPanel(true);
  };
  const pickEdge = (id: string | null) => {
    setEdgeId(id);
    setNodeId(null);
    if (id) setPanel(true);
  };

  const mutate = async (payload: Parameters<typeof api.simulatorMutate>[1], message: string) => {
    setBusy(true);
    try {
      await api.simulatorMutate(sessionId, payload);
      await refreshAll();
      notify(message);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The change could not be saved.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const approvalsAtRisk = openProposal?.approvals.some((a) => a.decision === 'approved') ?? false;
  const launchAgent = () => {
    // Running replaces the open proposal. The agent page asks first when approvals would be lost.
    if (approvalsAtRisk) {
      navigate('/agent', { state: { confirmObjective: DEFAULT_OBJECTIVE } });
      return;
    }
    void runAgent(DEFAULT_OBJECTIVE);
    navigate('/agent');
  };

  const exportImage = async () => {
    const name = SCENARIOS.find((s) => s.id === activeScenario)!.name;
    try {
      await graph.current?.exportPng(`netzero-${activeScenario}-${view}.png`, `${name}, ${view === 'after' ? 'after proposed settlement' : 'current obligations'}`);
      notify('Graph image downloaded');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The image could not be created.', 'error');
    }
  };

  if (net.nodes.length === 0) {
    return (
      <EmptyState icon={NetworkIcon} title="This network has no businesses yet" className="py-28">
        Open a scenario from the menu above to load businesses and invoices.
      </EmptyState>
    );
  }

  const metrics = [
    { label: 'Gross obligations', node: <AnimatedNumber value={opt.original_gross_obligations} currency={ccy} />, tone: 'text-ink' },
    { label: 'Eligible obligations', node: <AnimatedNumber value={opt.eligible_gross_obligations} currency={ccy} />, tone: 'text-ink' },
    { label: 'Optimal offset', node: <AnimatedNumber value={shownOffset} currency={ccy} />, tone: 'text-positive-ink' },
    { label: 'Remaining obligations', node: <AnimatedNumber value={opt.original_gross_obligations - shownOffset} currency={ccy} />, tone: 'text-ink' },
    { label: 'Reduction', node: <AnimatedNumber value={opt.original_gross_obligations ? (shownOffset / opt.original_gross_obligations) * 100 : 0} format="percent" />, tone: 'text-brand' },
  ];

  return (
    <div
      ref={stage}
      className={`flex min-h-0 min-w-0 flex-col bg-white ${present.on ? 'fixed inset-0 z-[65] h-dvh' : 'lg:h-[calc(100dvh-64px)] lg:flex-none'}`}
    >
      <h1 className="sr-only">Obligation network</h1>

      <dl className="grid shrink-0 grid-cols-2 border-b border-line sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map((m, i) => (
          <div key={m.label} className={`min-w-0 border-line px-4 py-3 sm:px-6 lg:border-l lg:first:border-l-0 ${i === 0 ? 'max-sm:col-span-2' : ''}`}>
            <dt className="truncate text-[13px] text-muted">{m.label}</dt>
            <dd className={`mt-0.5 font-semibold leading-tight ${present.on ? 'text-[clamp(22px,2.4vw,38px)]' : 'text-[19px] xl:text-[22px]'} ${m.tone}`}>{m.node}</dd>
          </div>
        ))}
      </dl>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 sm:px-6">
        <Segmented
          label="Network view"
          value={view}
          onChange={(v) => {
            stop();
            setView(v);
          }}
          options={[
            { value: 'before', label: 'Before' },
            { value: 'after', label: 'After' },
          ]}
        />
        <Button
          variant="secondary"
          icon={playback ? Square : Play}
          disabled={!canOffset}
          onClick={() => {
            if (playback) stop();
            else {
              setCycleId(null);
              setView('before');
              void play();
            }
          }}
        >
          {playback ? 'Stop' : 'Animate settlement'}
        </Button>
        <span className="min-w-0 truncate text-[13px] text-muted" aria-live="polite">
          {playback ? `Preview, ${playback.label.toLowerCase()}` : view === 'after' ? 'Preview of the proposed settlement. Nothing has been executed.' : ''}
        </span>
        <div className="ml-auto flex items-center gap-2">
          {!present.on && (
            <Button icon={Workflow} onClick={launchAgent} loading={agentBusy}>
              Run Settlement Agent
            </Button>
          )}
          <IconButton
            icon={panel ? PanelRightClose : PanelRightOpen}
            label={panel ? 'Hide details' : 'Show details'}
            aria-expanded={panel}
            onClick={() => setPanel((p) => !p)}
            className="border border-line !size-10 !rounded-control max-lg:!hidden"
          />
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        <div className={`relative min-w-0 lg:h-auto lg:flex-1 ${present.on ? 'min-h-0 flex-1' : 'h-[68svh] min-h-[420px] lg:min-h-0'}`}>
          <NetworkGraph
            key={sessionId}
            handleRef={graph}
            nodes={net.nodes}
            edges={net.edges}
            applied={applied}
            highlight={highlight}
            selectedNodeId={nodeId}
            selectedEdgeId={edgeId}
            onSelectNode={pickNode}
            onSelectEdge={pickEdge}
            minimap={large && minimap}
            overlays
          />
          <GraphControls
            graph={graph}
            className="absolute right-3 top-3 z-10 sm:right-4 sm:top-4 lg:flex-col"
            onExport={() => void exportImage()}
            fullscreen={present.on}
            onFullscreen={present.toggle}
            minimap={minimap}
            onMinimap={large ? () => setMinimap((m) => !m) : undefined}
          />
          <GraphLegend edges={net.edges} className="absolute bottom-3 left-3 z-10 max-w-[calc(100%-24px)] sm:bottom-4 sm:left-4" />
        </div>

        <AnimatePresence initial={false}>
          {panel && (
            <motion.aside
              key="panel"
              aria-label="Details"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="shrink-0 border-t border-line bg-white lg:w-[320px] lg:overflow-y-auto lg:border-l lg:border-t-0 xl:w-[352px]"
            >
              <div className="p-5">
                {node ? (
                  <BusinessDetails
                    node={node}
                    edges={net.edges}
                    busy={busy}
                    nameOf={nameOf}
                    onBack={() => pickNode(null)}
                    onPickInvoice={pickEdge}
                    onWithdraw={() => void mutate({ action: 'withdraw_business', target_id: node.business_id, reason: 'Withdrawn from the network page' }, `${node.business_name} is no longer participating`)}
                    onReinstate={() => void mutate({ action: 'reactivate_business', target_id: node.business_id }, `${node.business_name} is participating again`)}
                  />
                ) : edge ? (
                  <InvoiceDetails
                    edge={edge}
                    busy={busy}
                    nameOf={nameOf}
                    onBack={() => pickEdge(null)}
                    onDispute={() => void mutate({ action: 'dispute_invoice', target_id: edge.invoice_id, reason: 'Disputed from the network page' }, `Invoice ${edge.invoice_number} is now under dispute`)}
                    onClear={() => void mutate({ action: 'clear_dispute', target_id: edge.invoice_id }, `Invoice ${edge.invoice_number} is available again`)}
                  />
                ) : (
                  <>
                    <h2 className="text-[15px] font-semibold">Settlement opportunity</h2>
                    {canOffset ? (
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        <span className="num font-semibold text-positive-ink">{formatPaise(opt.total_offset, ccy)}</span> can be offset across {opt.affected_business_ids.length} businesses,
                        leaving <span className="num font-semibold text-ink">{formatPaise(opt.remaining_gross_obligations, ccy)}</span> to pay.
                      </p>
                    ) : (
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        {opt.original_gross_obligations > 0
                          ? 'The remaining obligations do not form a circle, so there is nothing left to offset.'
                          : 'There are no outstanding obligations in this network.'}
                      </p>
                    )}

                    {openProposal && (
                      <Link to={openProposal.status === 'ready_to_execute' ? '/settlements' : '/approvals'} className={buttonClass('secondary', 'sm', 'mt-3 w-full')}>
                        {openProposal.status === 'ready_to_execute' ? `Proposal ${openProposal.version} is ready to execute` : `Review proposal ${openProposal.version}`}
                        <ArrowRight className="size-3.5" />
                      </Link>
                    )}

                    {opt.selected_cycles.length > 0 && (
                      <section className="mt-6">
                        <h3 className="mb-1.5 text-[13px] font-medium text-muted">
                          {opt.selected_cycles.length} payment {opt.selected_cycles.length === 1 ? 'cycle' : 'cycles'}
                        </h3>
                        <CycleList
                          cycles={opt.selected_cycles}
                          currency={ccy}
                          selected={cycleId}
                          onSelect={(id) => {
                            stop();
                            setView('before');
                            setCycleId(id);
                          }}
                          limit={large ? 5 : 6}
                        />
                      </section>
                    )}

                    {net.active_constraints.length > 0 && (
                      <section className="mt-6">
                        <h3 className="mb-2 text-[13px] font-medium text-muted">Restrictions in force</h3>
                        <ul className="space-y-1.5 text-sm">
                          {net.active_constraints.map((c) => (
                            <li key={c.id} className="flex gap-2">
                              <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-warn" />
                              {constraintLabel(c, nameOf, (id) => net.edges.find((e) => e.invoice_id === id)?.invoice_number ?? id)}
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}

                    {opt.excluded_invoices.some((x) => x.outstanding_amount > 0) && (
                      <section className="mt-6">
                        <h3 className="mb-1.5 text-[13px] font-medium text-muted">Invoices set aside</h3>
                        <ul className="-mx-2">
                          {opt.excluded_invoices
                            .filter((x) => x.outstanding_amount > 0)
                            .slice(0, 6)
                            .map((x) => (
                              <li key={x.invoice_id}>
                                <button type="button" onClick={() => pickEdge(x.invoice_id)} className="flex w-full items-baseline justify-between gap-3 rounded-[10px] px-2 py-2 text-left text-sm transition-colors hover:bg-wash">
                                  <span className="num truncate text-[13px]">{x.invoice_number}</span>
                                  <span className="shrink-0 text-[13px] text-muted">{reasonLabels(x.reasons)[0]}</span>
                                </button>
                              </li>
                            ))}
                        </ul>
                      </section>
                    )}

                    <section className="mt-6 border-t border-line pt-4">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <ShieldCheck className={`size-4 ${opt.verification_results.all_passed ? 'text-positive' : 'text-risk'}`} strokeWidth={1.75} />
                        {opt.verification_results.passed_count} of {opt.verification_results.total_checks} financial checks passed
                      </div>
                      <Disclosure summary="View checks and method" className="mt-1.5">
                        <CheckList checks={toCheckItems(opt.verification_results.checks)} />
                        <Rows
                          className="mt-4 text-[13px]"
                          rows={[
                            ['Solver', <span className="num text-xs">{opt.solver}</span>],
                            ['Reduction, exact', <span className="num">{opt.reduction_percentage}%</span>],
                            ['Usable capacity', <span className="num">{formatPaise(opt.effective_eligible_capacity, ccy)}</span>],
                          ]}
                        />
                      </Disclosure>
                    </section>
                  </>
                )}
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

const Back: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" onClick={onClick} className="mb-3 inline-flex items-center gap-1.5 rounded-md text-[13px] font-medium text-muted hover:text-ink">
    <ArrowLeft className="size-3.5" /> Overview
  </button>
);

const BusinessDetails: React.FC<{
  node: NetworkNode;
  edges: NetworkEdge[];
  busy: boolean;
  nameOf: (id: string) => string;
  onBack: () => void;
  onPickInvoice: (id: string) => void;
  onWithdraw: () => void;
  onReinstate: () => void;
}> = ({ node: n, edges, busy, nameOf, onBack, onPickInvoice, onWithdraw, onReinstate }) => {
  const c = n.currency;
  const mine = edges.filter((e) => (e.debtor_id === n.business_id || e.creditor_id === n.business_id) && e.outstanding_amount > 0);
  return (
    <>
      <Back onClick={onBack} />
      <h2 className="text-[17px] font-semibold tracking-[-0.015em]">{n.business_name}</h2>
      <p className="mt-0.5 text-sm text-muted">{n.industry}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Badge tone={n.is_withdrawn ? 'red' : 'green'} dot>
          {n.is_withdrawn ? 'Not participating' : 'Participating'}
        </Badge>
        {n.settlement_limit !== null && <Badge tone="amber">Limit {formatPaise(n.settlement_limit, c)}</Badge>}
      </div>
      <table className="mt-5 w-full text-sm">
        <thead>
          <tr className="text-[13px] text-muted">
            <th className="pb-2 text-left font-normal"><span className="sr-only">Measure</span></th>
            <th scope="col" className="pb-2 text-right font-normal">Now</th>
            <th scope="col" className="pb-2 text-right font-normal">If settled</th>
          </tr>
        </thead>
        <tbody>
          {(
            [
              ['Payables', formatPaise(n.outgoing_before, c), formatPaise(n.outgoing_after, c)],
              ['Receivables', formatPaise(n.incoming_before, c), formatPaise(n.incoming_after, c)],
              ['Net position', formatSigned(n.net_position_before, c), formatSigned(n.net_position_after, c)],
            ] as const
          ).map(([k, a, b]) => (
            <tr key={k} className="border-t border-line">
              <th scope="row" className="py-2.5 text-left font-normal text-muted">{k}</th>
              <td className="num py-2.5 text-right text-[13px] font-medium">{a}</td>
              <td className="num py-2.5 text-right text-[13px] font-medium">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {mine.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1 text-[13px] font-medium text-muted">Outstanding invoices</h3>
          <ul className="-mx-2">
            {mine.map((e) => {
              const owes = e.debtor_id === n.business_id;
              return (
                <li key={e.invoice_id}>
                  <button type="button" onClick={() => onPickInvoice(e.invoice_id)} className="flex w-full items-baseline justify-between gap-3 rounded-[10px] px-2 py-2 text-left text-sm transition-colors hover:bg-wash">
                    <span className="min-w-0 truncate">
                      {owes ? 'Owes' : 'Owed by'} {nameOf(owes ? e.creditor_id : e.debtor_id)}
                    </span>
                    <span className="num shrink-0 text-[13px] font-medium">{formatPaise(e.outstanding_amount, e.currency)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <div className="mt-5 border-t border-line pt-4">
        {n.is_withdrawn ? (
          <Button variant="secondary" className="w-full" loading={busy} onClick={onReinstate}>
            Reinstate business
          </Button>
        ) : (
          <Button variant="quietDanger" className="w-full" loading={busy} onClick={onWithdraw}>
            Withdraw from settlement
          </Button>
        )}
        <p className="mt-2 text-[13px] leading-relaxed text-muted">Changing participation recalculates the offset and closes any open proposal.</p>
      </div>
    </>
  );
};

const InvoiceDetails: React.FC<{
  edge: NetworkEdge;
  busy: boolean;
  nameOf: (id: string) => string;
  onBack: () => void;
  onDispute: () => void;
  onClear: () => void;
}> = ({ edge: e, busy, nameOf, onBack, onDispute, onClear }) => {
  const excluded = e.exclusion_reasons.includes('excluded_by_restriction');
  return (
    <>
      <Back onClick={onBack} />
      <h2 className="num text-[16px] font-semibold">{e.invoice_number}</h2>
      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
        {nameOf(e.debtor_id)} <ArrowRight className="size-3.5 text-muted" aria-label="owes" /> {nameOf(e.creditor_id)}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {e.eligible ? (
          <Badge tone="green" dot>Eligible</Badge>
        ) : (
          reasonLabels(e.exclusion_reasons).map((r) => (
            <Badge key={r} tone={r === 'Under dispute' ? 'red' : 'amber'} dot>
              {r}
            </Badge>
          ))
        )}
      </div>
      <Rows
        className="mt-4"
        rows={[
          ['Outstanding', <span className="num">{formatPaise(e.outstanding_amount, e.currency)}</span>],
          ['Can be offset', <span className="num text-positive-ink">{formatPaise(e.offset_amount, e.currency)}</span>],
          ['Would remain', <span className="num">{formatPaise(e.remaining_after, e.currency)}</span>],
          ['Issued', formatDate(e.invoice_date)],
          ['Due', formatDate(e.due_date)],
          e.cycle_ids.length > 0 && ['Payment cycles', String(e.cycle_ids.length)],
          e.offset_amount > 0 && ['Share offset', formatPct(String((e.offset_amount / e.outstanding_amount) * 100))],
        ]}
      />
      {e.notes && <p className="mt-3 text-sm leading-relaxed text-muted">{e.notes}</p>}
      <div className="mt-5 border-t border-line pt-4">
        {e.dispute_status === 'open' || excluded ? (
          <Button variant="secondary" className="w-full" loading={busy} onClick={onClear}>
            {e.dispute_status === 'open' ? 'Clear dispute' : 'Include invoice again'}
          </Button>
        ) : (
          <Button variant="quietDanger" className="w-full" loading={busy} onClick={onDispute} disabled={e.outstanding_amount <= 0}>
            Mark as disputed
          </Button>
        )}
        <p className="mt-2 text-[13px] leading-relaxed text-muted">Disputed invoices are left out of every settlement until resolved.</p>
      </div>
    </>
  );
};

export default NetworkPage;
