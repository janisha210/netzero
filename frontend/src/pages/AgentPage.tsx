import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check, Clock, Download, FastForward, Loader2, Play, RotateCcw, TriangleAlert, Workflow, X } from 'lucide-react';
import { NetworkGraph, fullOffsets } from '../components/NetworkGraph';
import { SimulationComparison } from '../components/SimulationComparison';
import { CycleList } from '../components/graphParts';
import { Badge, Button, CheckList, Disclosure, EmptyState, IconButton, Notice, Overlay, PageHeader, PanelHeader, Rows, Segmented, StatusDot, buttonClass, toCheckItems } from '../components/ui';
import { useNetZero } from '../context/NetZeroContext';
import { api, saveBlob } from '../lib/api';
import { formatClock, formatPaise, formatPct, formatTimestamp } from '../lib/format';
import { resultToGraph } from '../lib/graph';
import { aiStatus, constraintLabel, humanise, proposalStatus, runEngine, runStatus, stepResult, stepStatus, toolTitle } from '../lib/labels';
import { DEFAULT_OBJECTIVE, EXCLUDE_DISPUTED_OBJECTIVE, REPLAN_OBJECTIVE } from '../lib/objectives';
import type { AgentRun, AgentStep, OptimizationResult, SettlementProposal, Simulation } from '../lib/types';

type AnalysisKind = 'dependencies' | 'positions' | 'proposal';
interface Analysis {
  kind: AnalysisKind;
  result: OptimizationResult;
  version?: number;
  at: string;
}

const REVEAL_MS = 520;
const duration = (ms: number) => (ms < 1 ? 'under 1 ms' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const AgentPage: React.FC = () => {
  const ctx = useNetZero();
  const { network, proposals, constraints, agentRuns, health, openProposal, agentBusy, agentStartedAt, agentError, nameOf, sessionId, notify } = ctx;
  const reduce = useReducedMotion();
  const location = useLocation();
  const navigate = useNavigate();

  const [objective, setObjective] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<number | null>(null);
  const [stepIndex, setStepIndex] = useState<number | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analysing, setAnalysing] = useState<AnalysisKind | null>(null);
  const [cycleId, setCycleId] = useState<string | null>(null);
  const [allRuns, setAllRuns] = useState(false);
  const [converting, setConverting] = useState<Simulation | null>(null);
  const [creating, setCreating] = useState(false);

  const run = agentRuns.find((r) => r.run_id === runId) ?? agentRuns[0] ?? null;
  const ai = health?.ai_connection;
  const [engine, setEngine] = useState<'ai' | 'offline'>('ai');
  const [checking, setChecking] = useState(false);
  const live = !!ai && ai.state !== 'offline';
  const offline = !live || engine === 'offline';
  const status = aiStatus(ai);

  const checkConnection = async () => {
    setChecking(true);
    try {
      ctx.setAiConnection((await api.checkAiConnection()).ai_connection);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The connection could not be checked.', 'error');
    } finally {
      setChecking(false);
    }
  };

  /* The API returns the whole run once it finishes, so newly finished runs are replayed from the record. */
  const wasBusy = useRef(agentBusy);
  useEffect(() => {
    if (wasBusy.current && !agentBusy && agentRuns[0] && !agentError) {
      setRunId(agentRuns[0].run_id);
      setStepIndex(null);
      setRevealed(reduce ? null : 1);
    }
    wasBusy.current = agentBusy;
  }, [agentBusy, agentRuns, agentError, reduce]);
  useEffect(() => {
    if (revealed === null || !run) return;
    if (revealed >= run.steps.length) {
      const t = window.setTimeout(() => setRevealed(null), REVEAL_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(() => setRevealed((n) => (n === null ? null : n + 1)), REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [revealed, run]);

  useEffect(() => {
    setRunId(null);
    setRevealed(null);
    setStepIndex(null);
    setAnalysis(null);
  }, [sessionId]);

  useEffect(() => {
    const pending = (location.state as { confirmObjective?: string } | null)?.confirmObjective;
    if (!pending) return;
    setConfirming(pending);
    navigate('/agent', { replace: true, state: null });
  }, [location.state, navigate]);

  const approved = openProposal?.approvals.filter((a) => a.decision === 'approved' || a.decision === 'approved_partial').length ?? 0;
  const start = (text: string, forceOffline = offline) => {
    setAnalysis(null);
    setConfirming(null);
    setObjective(text);
    void ctx.runAgent(text, live && forceOffline);
  };
  const request = (text: string) => (approved > 0 ? setConfirming(text) : start(text));

  const createFrom = async (s: Simulation) => {
    setCreating(true);
    try {
      const { proposal: made } = await api.createProposalFromSimulation(sessionId, s.simulation_id);
      await ctx.refreshAll();
      notify(`Proposal ${made.version} is ready for approval`);
      navigate('/approvals');
    } catch (err) {
      setConverting(null);
      setCreating(false);
      await ctx.refreshAll();
      notify(err instanceof Error ? err.message : 'The proposal could not be created.', 'error');
    }
  };

  const analyse = async (kind: AnalysisKind) => {
    setAnalysing(kind);
    setCycleId(null);
    try {
      if (kind === 'proposal') {
        if (openProposal) setAnalysis({ kind, result: openProposal.result, version: openProposal.version, at: new Date().toISOString() });
      } else {
        const { optimization } = await api.optimizePreview(sessionId);
        setAnalysis({ kind, result: optimization, at: new Date().toISOString() });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The analysis could not be completed.', 'error');
    } finally {
      setAnalysing(null);
    }
  };

  const suggestions: Array<{ label: string; act: () => void; disabled?: string | false; kind?: AnalysisKind }> = [
    { label: 'Find maximum settlement', act: () => request(DEFAULT_OBJECTIVE) },
    { label: 'Analyse payment dependencies', act: () => void analyse('dependencies'), kind: 'dependencies' },
    { label: 'Replan after rejection', act: () => request(REPLAN_OBJECTIVE), disabled: constraints.length === 0 && 'There are no rejections or limits to replan around' },
    { label: 'Exclude disputed invoices', act: () => request(EXCLUDE_DISPUTED_OBJECTIVE) },
    { label: 'Verify financial positions', act: () => void analyse('positions'), kind: 'positions' },
    { label: 'Explain the current proposal', act: () => void analyse('proposal'), kind: 'proposal', disabled: !openProposal && 'There is no open proposal' },
  ];

  const steps = run ? run.steps.slice(0, revealed ?? run.steps.length) : [];
  const focusStep = stepIndex !== null ? steps.find((s) => s.step_index === stepIndex) : revealed !== null ? steps[steps.length - 1] : null;
  const runProposal = proposals.find((p) => p.version === run?.proposal_version) ?? null;
  const simulated = revealed === null ? run?.steps.filter((s) => s.tool_name === 'simulate_settlement' && s.status === 'completed').pop() : undefined;
  const saved = revealed === null && !agentBusy ? run?.simulations ?? [] : [];
  // Runs recorded before simulations were stored only have the tool's summary.
  const simulation = saved.length ? null : (simulated?.result_summary as unknown as SimulationResult | undefined) ?? null;
  const proposal = analysis ? openProposal : agentBusy ? null : runProposal;

  return (
    <>
      <PageHeader title="AI Settlement Agent" subtitle="Coordinate, optimise and verify multi-business settlements.">
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" title={ai?.checked_at ? `Last response ${formatTimestamp(ai.checked_at)}` : undefined} className="flex items-center gap-2 rounded-full border border-line px-3.5 py-2 text-[13px]">
            <StatusDot tone={status.tone} />
            {status.title}
            {ai?.state === 'verified' && <span className="num text-xs text-muted">{ai.model}</span>}
          </span>
          {live && ai.state !== 'verified' && ai.state !== 'not_configured' && (
            <Button size="sm" variant="secondary" loading={checking} disabled={agentBusy} onClick={() => void checkConnection()}>Check connection</Button>
          )}
        </div>
      </PageHeader>

      <section className="nz-panel p-4 sm:p-5" aria-label="Instructions">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            request(objective.trim() || DEFAULT_OBJECTIVE);
          }}
        >
          <label htmlFor="objective" className="sr-only">Objective</label>
          <textarea
            id="objective"
            rows={2}
            maxLength={1000}
            value={objective}
            disabled={agentBusy}
            onChange={(e) => setObjective(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
            placeholder={offline ? 'What would you like NETZERO to optimise?' : 'Try: Exclude Deccan Precision, or limit Aarav Textiles to ₹40,000'}
            className="block w-full resize-none bg-transparent text-[17px] leading-relaxed tracking-[-0.01em] outline-none placeholder:text-[#7a879b] disabled:text-muted sm:text-lg"
          />
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-80 flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={s.act}
                  disabled={agentBusy || !!s.disabled || analysing !== null}
                  title={s.disabled || undefined}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-white px-3.5 text-[13px] font-medium transition-colors duration-150 hover:border-brand hover:bg-brand-soft hover:text-brand-strong disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:border-line disabled:hover:bg-white disabled:hover:text-ink"
                >
                  {s.kind && analysing === s.kind && <Loader2 className="size-3.5 animate-spin" />}
                  {s.label}
                </button>
              ))}
            </div>
            <Button type="submit" size="lg" icon={Play} loading={agentBusy}>
              {agentBusy ? 'Running' : 'Run Agent'}
            </Button>
          </div>
        </form>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
          {live && (
            <Segmented size="sm" label="Engine" value={engine} onChange={setEngine} options={[{ value: 'ai', label: ai.label }, { value: 'offline', label: 'Offline rules' }]} />
          )}
          <p className="min-w-0 flex-1 basis-72 text-[13px] leading-relaxed text-muted">
            {offline
              ? 'Without an AI model, runs follow a fixed sequence of the same tools. Calculations are identical, but free-text instructions are not interpreted.'
              : 'The model chooses the tools. All amounts come from the deterministic solver. Constraints you type here are temporary until you choose to create a proposal from the result.'}
          </p>
        </div>
      </section>

      {agentError && !agentBusy && (
        <Notice className="mt-4">
          <p className="font-medium">The run did not complete.</p>
          <p>{agentError}</p>
        </Notice>
      )}

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)] xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-5">
          <AnimatePresence mode="wait" initial={false}>
            {analysis && (
              <motion.section key={analysis.kind + analysis.at} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} className="nz-panel overflow-hidden">
                <AnalysisView analysis={analysis} cycleId={cycleId} onCycle={setCycleId} onClose={() => setAnalysis(null)} nameOf={nameOf} />
              </motion.section>
            )}
          </AnimatePresence>

          <section className="nz-panel overflow-hidden" aria-label="Execution timeline">
            {agentBusy ? (
              <RunningView startedAt={agentStartedAt!} offline={offline} objective={objective} />
            ) : run ? (
              <>
                <PanelHeader
                  title={run.run_id === agentRuns[0].run_id ? 'Latest run' : 'Earlier run'}
                  hint={
                    <>
                      {formatTimestamp(run.created_at)}, {runEngine(run)}
                    </>
                  }
                >
                  {revealed !== null ? (
                    <Button size="sm" variant="ghost" icon={FastForward} onClick={() => setRevealed(null)}>
                      Show all steps
                    </Button>
                  ) : (
                    <>
                      <Badge tone={runStatus(run.status).tone} dot>{runStatus(run.status).label}</Badge>
                      {!reduce && run.steps.length > 1 && (
                        <IconButton icon={RotateCcw} label="Replay recorded steps" onClick={() => { setStepIndex(null); setRevealed(1); }} />
                      )}
                      <IconButton icon={Download} label="Download execution report" onClick={() => downloadReport(run, runProposal)} />
                    </>
                  )}
                </PanelHeader>
                <div className="px-5 pt-4">
                  <p className="text-sm leading-relaxed [overflow-wrap:anywhere]"><span className="text-muted">Objective: </span>{run.objective}</p>
                </div>
                <ol className="px-5 pb-2 pt-4">
                  <AnimatePresence initial={false}>
                    {steps.map((s, i) => (
                      <TimelineStep
                        key={`${run.run_id}-${s.step_index}`}
                        step={s}
                        last={i === steps.length - 1 && revealed === null}
                        active={focusStep?.step_index === s.step_index}
                        onSelect={() => setStepIndex((c) => (c === s.step_index ? null : s.step_index))}
                      />
                    ))}
                  </AnimatePresence>
                </ol>
                {run.steps.length === 0 && run.status !== 'failed' && <Notice tone="blue" className="mx-5 mb-5">{humanise(run.final_summary)}</Notice>}
                {run.status === 'failed' && revealed === null && (
                  <Notice className="mx-5 mb-5">
                    <p>{humanise(run.final_summary)}</p>
                    {live && run.provider !== 'offline' && (
                      <Button size="sm" variant="secondary" className="mt-3" onClick={() => { setEngine('offline'); setObjective(run.objective); }}>
                        Switch to offline rules
                      </Button>
                    )}
                  </Notice>
                )}
                {revealed === null && run.steps.length > 0 && run.status !== 'failed' && (
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="border-t border-line bg-wash px-5 py-4">
                    <h3 className="text-sm font-semibold">{run.status === 'needs_clarification' ? 'The agent needs an answer' : 'Outcome'}</h3>
                    <p className="mt-1 max-w-[72ch] text-sm leading-relaxed text-[#46546a]">{humanise(run.final_summary)}</p>
                    {run.status === 'needs_clarification' && <p className="mt-1 text-[13px] text-muted">Add the missing detail to your request and run it again. The agent does not remember earlier runs.</p>}
                  </motion.div>
                )}
              </>
            ) : (
              <EmptyState icon={Workflow} title="The agent has not run yet" action={<Button icon={Play} onClick={() => request(DEFAULT_OBJECTIVE)}>Find maximum settlement</Button>}>
                Each tool the agent uses will appear here with its result, timing and full input and output.
              </EmptyState>
            )}
          </section>
          {saved.length > 0 && !analysis && (
            <SimulationComparison
              key={run!.run_id}
              simulations={saved}
              creating={creating}
              onCreate={(s) => (approved > 0 ? setConverting(s) : void createFrom(s))}
              onRerun={request}
            />
          )}
        </div>

        <aside className="min-w-0 space-y-5 lg:sticky lg:top-20" aria-label="Network and proposal">
          <section className="nz-panel overflow-hidden">
            <PanelHeader title="Network" hint={focusStep ? toolTitle(focusStep.tool_name) : undefined}>
              <Link to="/network" className="text-[13px] font-medium text-brand hover:underline">Open</Link>
            </PanelHeader>
            <MiniNetwork proposal={agentBusy ? null : runProposal} step={focusStep ?? null} cycle={analysis?.result.selected_cycles.find((c) => c.cycle_id === cycleId)?.invoice_ids ?? null} />
          </section>
          {simulation && !agentBusy && !analysis && <SimulationPanel result={simulation} />}
          {!((simulation || saved.length > 0) && !proposal && !agentBusy && !analysis) && <ProposalPanel proposal={proposal} busy={agentBusy} />}
        </aside>
      </div>

      {agentRuns.length > 0 && (
        <section className="nz-panel mt-5 overflow-hidden" aria-label="Recent runs">
          <PanelHeader title="Recent runs" />
          <ul className="divide-y divide-line">
            {(allRuns ? agentRuns : agentRuns.slice(0, 4)).map((r) => {
              const st = runStatus(r.status);
              const on = run?.run_id === r.run_id;
              return (
                <li key={r.run_id} className={`flex items-center gap-2 pr-3 ${on ? 'bg-wash' : ''}`}>
                  <button
                    type="button"
                    aria-current={on || undefined}
                    onClick={() => {
                      setRunId(r.run_id);
                      setRevealed(null);
                      setStepIndex(null);
                    }}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1.5 px-5 py-3 text-left text-sm transition-colors hover:bg-wash"
                  >
                    <span className="w-32 shrink-0 text-[13px] text-muted">{formatTimestamp(r.created_at)}</span>
                    <span className="min-w-0 flex-1 basis-52 truncate">{r.objective}</span>
                    <span className="text-[13px] text-muted">{r.steps.length} steps{r.proposal_version ? `, proposal ${r.proposal_version}` : ''}</span>
                    <Badge tone={st.tone} dot>{st.label}</Badge>
                  </button>
                  <IconButton icon={Download} label={`Download report for run from ${formatTimestamp(r.created_at)}`} onClick={() => downloadReport(r, proposals.find((p) => p.version === r.proposal_version) ?? null)} />
                </li>
              );
            })}
          </ul>
          {agentRuns.length > 4 && (
            <button type="button" onClick={() => setAllRuns((v) => !v)} className="w-full border-t border-line py-3 text-[13px] font-medium text-brand hover:bg-wash">
              {allRuns ? 'Show recent only' : `View full history (${agentRuns.length})`}
            </button>
          )}
        </section>
      )}

      <Overlay
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        title="Replace the current proposal?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(null)}>Keep current proposal</Button>
            <Button data-autofocus onClick={() => start(confirming!)}>Run and replace</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed">
          {offline ? 'Running the agent creates a new proposal.' : 'If the agent creates a new proposal,'} {offline ? 'Proposal' : 'proposal'} {openProposal?.version} will close and its {approved} recorded {approved === 1 ? 'approval' : 'approvals'} will not carry over. Every participant will need to approve again.
        </p>
      </Overlay>
      <Overlay
        open={converting !== null}
        onClose={() => setConverting(null)}
        title="Replace the current proposal?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConverting(null)}>Keep current proposal</Button>
            <Button data-autofocus loading={creating} onClick={() => void createFrom(converting!)}>Create and replace</Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed">
          Proposal {openProposal?.version} will close and its {approved} recorded {approved === 1 ? 'approval' : 'approvals'} will not carry over. Every affected company will need to approve the new proposal.
        </p>
      </Overlay>
    </>
  );
};

/* ---------- Timeline ---------- */

const NODE_STYLE: Record<string, string> = {
  completed: 'bg-positive-soft text-positive-ink',
  waiting: 'bg-warn-soft text-warn-ink',
  failed: 'bg-risk-soft text-risk-ink',
  running: 'bg-brand-soft text-brand',
};
const NODE_ICON = { completed: Check, waiting: Clock, failed: X, running: Loader2 };

const TimelineStep: React.FC<{ step: AgentStep; last: boolean; active: boolean; onSelect: () => void }> = ({ step: s, last, active, onSelect }) => {
  const Icon = NODE_ICON[s.status] ?? Check;
  const st = stepStatus(s.status);
  return (
    <motion.li initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.28 }} className="relative flex gap-4 pb-5">
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[13px] top-8 w-px bg-line" />}
      <span className={`relative grid size-7 shrink-0 place-items-center rounded-full ${NODE_STYLE[s.status] ?? NODE_STYLE.completed} ${active ? 'ring-4 ring-brand-soft' : ''}`}>
        <Icon className={`size-3.5 ${s.status === 'running' ? 'animate-spin' : ''}`} strokeWidth={2.5} />
      </span>
      <div className="min-w-0 flex-1">
        <button type="button" aria-pressed={active} onClick={onSelect} className="group w-full rounded-md text-left">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-[15px] font-medium leading-7 tracking-[-0.01em] group-hover:text-brand">{toolTitle(s.tool_name)}</span>
            {s.status !== 'completed' && <Badge tone={st.tone}>{st.label}</Badge>}
            <span className="ml-auto text-[13px] text-muted">
              <span className="num">{formatClock(s.timestamp)}</span>
              <span className="mx-1.5 text-line-strong">|</span>
              <span className="num">{duration(s.duration_ms)}</span>
            </span>
          </span>
          <span className={`block text-sm leading-relaxed ${s.status === 'failed' ? 'text-risk-ink' : 'text-[#46546a]'}`}>{stepResult(s)}</span>
        </button>
        <Disclosure summary={<>Input and output of <code className="num text-xs">{s.tool_name}</code></>} className="mt-1">
          <div className="grid gap-3 xl:grid-cols-2">
            <Json label="Input" value={s.arguments_summary} />
            <Json label="Output" value={s.error_message ? { error: s.error_message, ...s.result_summary } : s.result_summary} />
          </div>
        </Disclosure>
      </div>
    </motion.li>
  );
};

const Json: React.FC<{ label: string; value: Record<string, unknown> }> = ({ label, value }) => (
  <div className="min-w-0">
    <p className="mb-1 text-xs font-medium text-muted">{label}</p>
    <pre tabIndex={0} className="num max-h-56 overflow-auto rounded-[10px] bg-wash p-3 text-xs leading-relaxed">
      {Object.keys(value).length ? JSON.stringify(value, null, 2) : 'None'}
    </pre>
  </div>
);

const RunningView: React.FC<{ startedAt: number; offline: boolean; objective: string }> = ({ startedAt, offline, objective }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div role="status" className="px-6 py-12 text-center">
      <span className="nz-pulse mx-auto grid size-12 place-items-center rounded-full bg-brand-soft text-brand">
        <Workflow className="size-5" strokeWidth={1.75} />
      </span>
      <p className="mt-5 text-base font-semibold">{offline ? 'Running the settlement workflow' : 'The agent is working'}</p>
      <p className="num mt-1 text-sm text-muted">{((now - startedAt) / 1000).toFixed(1)} s</p>
      {objective && <p className="mx-auto mt-4 line-clamp-2 max-w-[56ch] text-sm leading-relaxed text-muted">{objective}</p>}
      <p className="mt-4 text-[13px] text-muted">The recorded steps appear as soon as the run finishes.</p>
    </div>
  );
};

/* ---------- Side panel ---------- */

interface SimulationResult {
  applied_constraints: {
    excluded_businesses: string[];
    excluded_invoices: string[];
    business_limits: Array<{ business: string; max_offset_paise: number }>;
  };
  total_offset_paise: number;
  remaining_gross_paise: number;
  reduction_percentage: string;
  baseline_without_temporary_constraints: { total_offset_paise: number; remaining_gross_paise: number; reduction_percentage: string };
  passed_count: number;
  total_checks: number;
  all_checks_passed: boolean;
}

/** Shows a temporary what-if result exactly as the solver returned it. */
const SimulationPanel: React.FC<{ result: SimulationResult }> = ({ result: r }) => {
  const base = r.baseline_without_temporary_constraints;
  const c = r.applied_constraints;
  const applied = [
    ...c.excluded_businesses.map((b) => `${b} left out`),
    ...c.excluded_invoices.map((i) => `Invoice ${i} left out`),
    ...c.business_limits.map((l) => `${l.business} limited to ${formatPaise(l.max_offset_paise)}`),
  ];
  return (
    <section className="nz-panel overflow-hidden" aria-label="Temporary analysis">
      <PanelHeader title="Temporary analysis" hint="Not saved to the ledger" />
      <div className="px-5 pb-5 pt-4">
        <p className="text-[13px] text-muted">Offset under these constraints</p>
        <p className="num mt-0.5 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-positive-ink">{formatPaise(r.total_offset_paise)}</p>
        <Rows
          className="mt-3"
          rows={[
            ['Balance left to pay', <span className="num">{formatPaise(r.remaining_gross_paise)}</span>],
            ['Reduction', <span className="num">{formatPct(r.reduction_percentage)}</span>],
            applied.length > 0 && ['Offset without them', <span className="num">{formatPaise(base.total_offset_paise)}</span>],
            ['Financial checks', <span className={r.all_checks_passed ? 'text-positive-ink' : 'text-risk-ink'}>{r.passed_count} of {r.total_checks} passed</span>],
          ]}
        />
        <p className="mb-1.5 mt-4 text-[13px] text-muted">Constraints applied by the solver</p>
        <ul className="space-y-1 text-sm">{(applied.length ? applied : ['None']).map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
    </section>
  );
};

const CYCLE_TOOLS = ['find_cycles', 'optimize_settlement', 'replan_settlement', 'verify_balances'];

const MiniNetwork: React.FC<{ proposal: SettlementProposal | null; step: AgentStep | null; cycle: string[] | null }> = ({ proposal, step, cycle }) => {
  const { network, sessionId } = useNetZero();
  const graph = useMemo(() => (proposal ? resultToGraph(proposal.result) : { nodes: network!.nodes, edges: network!.edges }), [proposal, network]);
  const result = proposal?.result ?? network!.optimization;
  const highlight = useMemo(() => {
    if (cycle) return new Set(cycle);
    return step && CYCLE_TOOLS.includes(step.tool_name) ? new Set(result.selected_cycles.flatMap((c) => c.invoice_ids)) : null;
  }, [cycle, step, result]);
  const focus = useMemo(() => {
    if (step?.tool_name !== 'request_approval') return null;
    const pending = step.result_summary.pending_or_blocked;
    const listed = Array.isArray(pending) ? pending.filter((x): x is string => typeof x === 'string') : [];
    // Long lists are shortened in the record, so fall back to everyone the proposal affects.
    const ids = typeof step.result_summary.pending_or_blocked_total_count === 'number' ? result.affected_business_ids : listed;
    return { ids: new Set(ids), tone: 'waiting' as const };
  }, [step, result]);
  const applied = step && ['verify_balances', 'execute_settlement', 'generate_certificate'].includes(step.tool_name) ? fullOffsets(graph.edges) : {};
  return (
    <div className="h-[280px] sm:h-[320px]">
      <NetworkGraph
        key={`${sessionId}-${proposal?.proposal_id ?? 'live'}`}
        nodes={graph.nodes}
        edges={graph.edges}
        density="dot"
        applied={applied}
        highlight={highlight}
        focusNodes={focus}
        interactive={false}
        padding={0.12}
      />
    </div>
  );
};

const ProposalPanel: React.FC<{ proposal: SettlementProposal | null; busy: boolean }> = ({ proposal: p, busy }) => {
  const { nameOf, constraints, network, openProposal } = useNetZero();
  if (!p) {
    return (
      <section className="nz-panel px-5 py-6 text-sm leading-relaxed text-muted">
        {busy ? 'The proposal will appear when the run finishes.' : 'No proposal for this run. Run the agent to calculate one.'}
      </section>
    );
  }
  const st = proposalStatus(p.status);
  const ok = p.approvals.filter((a) => a.decision === 'approved').length;
  const rejected = constraints.filter((c) => c.constraint_type !== 'invoice_cap');
  const current = openProposal?.proposal_id === p.proposal_id;
  const next =
    p.status === 'ready_to_execute'
      ? { text: 'Every participant has approved. The settlement can be executed after your confirmation.', to: '/settlements', label: 'Go to settlement' }
      : p.status === 'proposed'
        ? { text: 'Participants must review and approve. The agent cannot approve on their behalf.', to: '/approvals', label: 'Review approvals' }
        : p.status === 'executed'
          ? { text: 'This settlement has been executed and recorded in the ledger.', to: '/settlements', label: 'View settlement' }
          : p.status === 'no_cycle'
            ? { text: 'No circular payments remain under the current restrictions.', to: '/network', label: 'Inspect network' }
            : { text: 'This proposal has been replaced and can no longer be executed.', to: '/approvals', label: openProposal ? `Open proposal ${openProposal.version}` : 'View approvals' };
  const v = p.result.verification_results;
  return (
    <section className="nz-panel overflow-hidden">
      <PanelHeader title={`Proposal ${p.version}`} hint={current ? 'Current proposal' : undefined}>
        <Badge tone={st.tone} dot>{st.label}</Badge>
      </PanelHeader>
      <div className="px-5 pb-5 pt-4">
        <p className="text-[13px] text-muted">{p.status === 'executed' ? 'Offset' : 'Proposed offset'}</p>
        <p className="num mt-0.5 text-[28px] font-semibold leading-tight tracking-[-0.03em] text-positive-ink">{formatPaise(p.total_offset, p.target_currency)}</p>
        <Rows
          className="mt-3"
          rows={[
            ['Balance left to pay', <span className="num">{formatPaise(p.remaining_gross_obligations, p.target_currency)}</span>],
            ['Reduction', <span className="num">{formatPct(p.reduction_percentage)}</span>],
            p.approvals.length > 0 && ['Approvals', <span className="num">{ok} of {p.approvals.length}</span>],
            ['Financial checks', <span className={v.all_passed ? 'text-positive-ink' : 'text-risk-ink'}>{v.passed_count} of {v.total_checks} passed</span>],
          ]}
        />
        {current && rejected.length > 0 && (
          <div className="mt-3 border-t border-line pt-3">
            <p className="mb-1.5 text-[13px] text-muted">Restrictions applied</p>
            <ul className="space-y-1 text-sm">
              {rejected.map((c) => (
                <li key={c.id} className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn-ink" />
                  {constraintLabel(c, nameOf, (id) => network!.edges.find((e) => e.invoice_id === id)?.invoice_number ?? id)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 rounded-control bg-wash p-4">
          <p className="text-[13px] font-semibold">Next step</p>
          <p className="mt-0.5 text-sm leading-relaxed text-[#46546a]">{next.text}</p>
          <Link to={next.to} className={buttonClass('primary', 'sm', 'mt-3')}>
            {next.label} <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
};

/* ---------- Direct analysis ---------- */

const AnalysisView: React.FC<{ analysis: Analysis; cycleId: string | null; onCycle: (id: string | null) => void; onClose: () => void; nameOf: (id: string) => string }> = ({ analysis: a, cycleId, onCycle, onClose, nameOf }) => {
  const r = a.result;
  const c = r.target_currency;
  const title = { dependencies: 'Payment dependencies', positions: 'Financial positions', proposal: `Proposal ${a.version} explained` }[a.kind];
  const affected = r.company_level_offsets.filter((x) => x.affected);
  return (
    <>
      <PanelHeader title={title} hint={a.kind === 'proposal' ? 'From the saved proposal. No AI model was used.' : `Calculated from the ledger at ${formatClock(a.at)}. No AI model was used.`}>
        <IconButton icon={X} label="Close analysis" onClick={onClose} />
      </PanelHeader>
      <div className="p-5">
        {a.kind === 'dependencies' && (
          r.selected_cycles.length === 0 ? (
            <p className="text-sm text-muted">No circular payments exist under the current restrictions.</p>
          ) : (
            <>
              <p className="mb-3 max-w-[64ch] text-sm leading-relaxed">
                Money moves in {r.selected_cycles.length === 1 ? 'one circle' : `${r.selected_cycles.length} circles`} among {r.affected_business_ids.length} businesses. Each circle can be offset without anyone transferring funds. Select one to see it on the network.
              </p>
              <CycleList cycles={r.selected_cycles} currency={c} selected={cycleId} onSelect={onCycle} />
            </>
          )
        )}
        {a.kind === 'positions' && (
          <div className="space-y-6">
            <CheckList checks={toCheckItems(r.verification_results.checks)} />
            <PositionTable rows={r.company_level_offsets} currency={c} />
          </div>
        )}
        {a.kind === 'proposal' && (
          <div className="space-y-4 text-sm leading-relaxed">
            <p className="max-w-[68ch]">
              {affected.length} businesses owe each other in {r.selected_cycles.length === 1 ? 'a circle' : `${r.selected_cycles.length} circles`}. The proposal cancels{' '}
              <strong className="num font-semibold text-positive-ink">{formatPaise(r.total_offset, c)}</strong> of the{' '}
              <span className="num">{formatPaise(r.original_gross_obligations, c)}</span> they owe in total, a {formatPct(r.reduction_percentage)} reduction. The remaining{' '}
              <span className="num">{formatPaise(r.remaining_gross_obligations, c)}</span> is still paid as normal.
            </p>
            <p className="max-w-[68ch]">Every business gives up exactly as much in receivables as it no longer owes in payables, so nobody’s net position changes. This is an offset, not income or a saving.</p>
            <CycleList cycles={r.selected_cycles} currency={c} selected={cycleId} onSelect={onCycle} limit={4} />
            {r.excluded_invoices.filter((x) => x.outstanding_amount > 0).length > 0 && (
              <p>{r.excluded_invoices.filter((x) => x.outstanding_amount > 0).length} outstanding invoices were left out because they are restricted, disputed, unverified or in another currency.</p>
            )}
            <p className="text-muted">Participants: {affected.map((x) => nameOf(x.business_id)).join(', ')}</p>
          </div>
        )}
      </div>
    </>
  );
};

const PositionTable: React.FC<{ rows: OptimizationResult['company_level_offsets']; currency: string }> = ({ rows, currency }) => (
  <div className="max-h-80 overflow-auto">
    <table className="w-full min-w-[420px] text-sm">
      <thead className="sticky top-0 bg-white text-[13px] text-muted">
        <tr>
          <th scope="col" className="pb-2 text-left font-normal">Business</th>
          <th scope="col" className="pb-2 text-right font-normal">Net before</th>
          <th scope="col" className="pb-2 text-right font-normal">Net after</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.business_id} className="border-t border-line">
            <td className="py-2 pr-3">{r.business_name}</td>
            <td className="num py-2 text-right">{formatPaise(r.net_position_before, currency)}</td>
            <td className="num py-2 text-right">{formatPaise(r.net_position_after, currency)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

function downloadReport(run: AgentRun, proposal: SettlementProposal | null) {
  const report = {
    report: 'NETZERO agent execution report',
    environment: 'sandbox',
    generated_at: new Date().toISOString(),
    amounts: 'Integer minor units (paise)',
    execution_mode: run.provider !== 'offline' ? `Live AI model (${runEngine(run)}), run status: ${run.status}` : 'Offline deterministic workflow, no AI model used',
    run,
    proposal: proposal && {
      proposal_id: proposal.proposal_id,
      version: proposal.version,
      status: proposal.status,
      original_gross_obligations: proposal.original_gross_obligations,
      total_offset: proposal.total_offset,
      remaining_gross_obligations: proposal.remaining_gross_obligations,
      reduction_percentage: proposal.reduction_percentage,
      approvals: proposal.approvals,
      verification: proposal.result.verification_results,
    },
  };
  saveBlob(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `netzero-agent-${run.run_id}.json`);
}

export default AgentPage;
