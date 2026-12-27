/** Business-friendly wording for technical identifiers returned by the API. */
import { formatPaise, formatPct } from './format';
import type { AgentRun, AgentStep, AiConnection, AuditEvent, ConstraintItem } from './types';

export type Tone = 'neutral' | 'blue' | 'green' | 'amber' | 'red';

/* ---------- Statuses ---------- */

const PROPOSAL_STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: 'Awaiting approvals', tone: 'amber' },
  ready_to_execute: { label: 'Approved', tone: 'blue' },
  executed: { label: 'Executed', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
  superseded: { label: 'Superseded', tone: 'neutral' },
  no_cycle: { label: 'No offset available', tone: 'neutral' },
};
export const proposalStatus = (s: string) => PROPOSAL_STATUS[s] ?? { label: titleCase(s), tone: 'neutral' as Tone };

const DECISIONS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Decision pending', tone: 'amber' },
  approved: { label: 'Approved', tone: 'green' },
  approved_partial: { label: 'Limited', tone: 'amber' },
  rejected: { label: 'Rejected', tone: 'red' },
  withdrawn: { label: 'Withdrawn', tone: 'red' },
};
export const decisionStatus = (s: string) => DECISIONS[s] ?? { label: titleCase(s), tone: 'neutral' as Tone };

const RUN_STATUS: Record<string, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'blue' },
  completed: { label: 'Completed', tone: 'green' },
  waiting_approval: { label: 'Awaiting approvals', tone: 'amber' },
  stopped: { label: 'Stopped', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'red' },
  needs_clarification: { label: 'Needs your answer', tone: 'amber' },
};
export const runStatus = (s: string) => RUN_STATUS[s] ?? { label: titleCase(s), tone: 'neutral' as Tone };

const STEP_STATUS: Record<string, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'blue' },
  completed: { label: 'Completed', tone: 'green' },
  waiting: { label: 'Waiting', tone: 'amber' },
  failed: { label: 'Failed', tone: 'red' },
};
export const stepStatus = (s: string) => STEP_STATUS[s] ?? { label: titleCase(s), tone: 'neutral' as Tone };

export function titleCase(s: string): string {
  const t = (s || '').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/* ---------- Verification checks ---------- */

const CHECKS: Record<string, string> = {
  non_negative_integer_offsets: 'Offsets are exact, positive amounts',
  capacity_and_no_new_obligations: 'No offset exceeds its invoice balance',
  ineligible_and_withdrawn_untouched: 'Restricted invoices left untouched',
  flow_conservation: 'Each business offsets as much as it receives',
  net_position_preservation: 'Net financial positions preserved',
  participant_settlement_caps: 'Participant limits respected',
  gross_accounting_identity: 'Totals reconcile exactly',
  cycle_decomposition_exact: 'Payment cycles account for every offset',
  all_participants_approved_same_version: 'All participants approved this version',
  post_exec_net_positions_preserved: 'Net positions preserved after execution',
  post_exec_gross_identity: 'Ledger totals reconcile after execution',
  atomic_journal_entries_written: 'All ledger entries recorded together',
};
export const checkLabel = (c: string) => CHECKS[c] ?? titleCase(c);

/* ---------- Eligibility ---------- */

export function reasonLabel(reason: string): string {
  const [key, rest] = reason.split(':');
  switch (key) {
    case 'already_settled_or_zero_balance': return 'Already settled';
    case 'currency_mismatch': return `Different currency (${(rest || '').split('!=')[0]})`;
    case 'unverified': return rest === 'pending' ? 'Pending verification' : 'Not verified';
    case 'ineligible': return rest === 'settled' ? 'Already settled' : 'Marked ineligible';
    case 'disputed': return 'Under dispute';
    case 'excluded_by_restriction': return 'Excluded by a participant';
    case 'debtor_inactive_or_withdrawn':
    case 'debtor_withdrawn':
    case 'creditor_inactive_or_withdrawn':
    case 'creditor_withdrawn': return `${rest} is not participating`;
    case 'invoice_cap_zero': return 'Limited to zero';
    default: return titleCase(key);
  }
}
export const reasonLabels = (rs: string[]) => Array.from(new Set(rs.map(reasonLabel)));

export function constraintLabel(c: ConstraintItem, nameOf: (id: string) => string, invoiceNo: (id: string) => string): string {
  switch (c.constraint_type) {
    case 'withdraw_business': return `${nameOf(c.target_id)} is not participating`;
    case 'exclude_invoice': return `Invoice ${invoiceNo(c.target_id)} is excluded`;
    case 'business_cap': return `${nameOf(c.target_id)} is limited to ${formatPaise(c.cap_amount ?? 0)}`;
    case 'invoice_cap': return `Invoice ${invoiceNo(c.target_id)} is limited to ${formatPaise(c.cap_amount ?? 0)}`;
    default: return titleCase(c.constraint_type);
  }
}

/* ---------- AI connection ---------- */

export function aiStatus(ai: AiConnection | undefined): { tone: Tone; title: string; detail: string } {
  if (!ai) return { tone: 'neutral', title: 'Checking AI', detail: 'Connecting' };
  switch (ai.state) {
    case 'verified': return { tone: 'green', title: `${ai.label} connection verified`, detail: ai.model ?? '' };
    case 'configured': return { tone: 'blue', title: `${ai.label} configured`, detail: 'Connection not verified yet' };
    case 'failed': return { tone: 'red', title: `${ai.label} request failed`, detail: ai.last_error?.message ?? '' };
    case 'not_configured': return { tone: 'red', title: `${ai.label} is not configured`, detail: 'API key missing on the server' };
    default: return { tone: 'amber', title: 'Offline deterministic mode', detail: 'Rule-based engine, no AI model' };
  }
}

/** The engine that produced a run, with the model that actually answered. */
export const runEngine = (r: AgentRun) =>
  r.provider === 'offline' ? 'rule-based engine' : `${r.provider === 'groq' ? 'Groq' : 'Gemini'}, ${r.model}`;

/* ---------- Agent tools ---------- */

export const TOOL_TITLES: Record<string, string> = {
  read_invoice: 'Reading invoices',
  validate_invoice: 'Validating financial records',
  build_network: 'Building obligation network',
  process_rejection: 'Applying participant restrictions',
  find_cycles: 'Discovering circular dependencies',
  optimize_settlement: 'Optimising settlement',
  replan_settlement: 'Replanning settlement',
  verify_balances: 'Verifying financial positions',
  request_approval: 'Awaiting approvals',
  execute_settlement: 'Executing approved settlement',
  generate_certificate: 'Generating settlement certificate',
  simulate_settlement: 'Testing temporary constraints',
  explain_settlement_change: 'Comparing proposals',
  ask_clarification: 'Asking for clarification',
};
export const toolTitle = (t: string) => TOOL_TITLES[t] ?? titleCase(t);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function stepResult(step: AgentStep): string {
  if (step.error_message) return step.error_message;
  const r = step.result_summary as Record<string, any>;
  const count = (key: string): number =>
    typeof r[`${key}_total_count`] === 'number' ? r[`${key}_total_count`] : Array.isArray(r[key]) ? r[key].length : 0;
  switch (step.tool_name) {
    case 'read_invoice':
      if (r.count === undefined) return r.found === false ? 'Invoice not found' : 'Invoice read';
      return `${plural(r.count, 'invoice')} read, ${formatPaise(r.total_outstanding_paise ?? 0)} outstanding`;
    case 'validate_invoice':
      return `${r.eligible_count ?? 0} of ${r.checked_count ?? 0} invoices eligible${r.ineligible_count ? `, ${r.ineligible_count} set aside` : ''}`;
    case 'build_network':
      return `${r.active_businesses ?? 0} active businesses connected by ${plural(r.total_invoices ?? 0, 'invoice')}`;
    case 'process_rejection':
      return r.active_constraints_count
        ? `${plural(r.active_constraints_count, 'restriction')} carried into the new plan`
        : 'No participant restrictions in force';
    case 'find_cycles':
      return `${plural(r.cycle_count ?? 0, 'circular payment path')} found`;
    case 'optimize_settlement':
    case 'replan_settlement':
      if (r.total_offset_paise === undefined) return 'Optimisation returned no result';
      if (!r.total_offset_paise) return 'No offset is possible under the current restrictions';
      return `${formatPaise(r.total_offset_paise)} can be offset, a ${formatPct(r.reduction_percentage)} reduction`;
    case 'verify_balances':
      return `${r.passed_count ?? 0} of ${r.total_checks ?? 0} checks passed`;
    case 'request_approval': {
      if (r.error) return String(r.error);
      const pending = count('pending_or_blocked');
      return pending ? `${pending} of ${r.total_required} approvals outstanding` : 'All participants have approved';
    }
    case 'execute_settlement':
      return r.executed ? `Settlement ${r.execution_id} recorded` : String(r.reason ?? 'Not executed');
    case 'generate_certificate':
      return r.available ? 'Certificate ready to download' : String(r.reason ?? 'Not available');
    case 'simulate_settlement': {
      if (r.needs_clarification) return String(r.question);
      const base = r.baseline_without_temporary_constraints?.total_offset_paise;
      const was = base !== undefined && base !== r.total_offset_paise ? `, compared with ${formatPaise(base)} without these constraints` : '';
      return `${formatPaise(r.total_offset_paise ?? 0)} can be offset${was}. No proposal was saved`;
    }
    case 'explain_settlement_change':
      if (!r.available) return String(r.reason ?? 'Nothing to compare');
      return r.offset_direction === 'unchanged' ? 'The offset did not change' : `Offset is ${formatPaise(r.offset_difference_paise)} ${r.offset_direction} than in proposal ${r.previous?.version}`;
    case 'ask_clarification':
      return String(r.question ?? '');
    default:
      return stepStatus(step.status).label;
  }
}

/* ---------- Audit events ---------- */

export type AuditCategory = 'invoice' | 'agent' | 'approval' | 'rejection' | 'settlement' | 'error' | 'workspace';

const EVENTS: Record<string, { label: string; category: AuditCategory }> = {
  SESSION_CREATED: { label: 'Workspace created', category: 'workspace' },
  SCENARIO_RESET: { label: 'Scenario loaded', category: 'workspace' },
  BUSINESS_CREATED: { label: 'Business added', category: 'workspace' },
  BUSINESS_UPDATED: { label: 'Business updated', category: 'workspace' },
  INVOICE_CREATED: { label: 'Invoice added', category: 'invoice' },
  INVOICE_UPDATED: { label: 'Invoice updated', category: 'invoice' },
  DOCUMENT_UPLOADED: { label: 'Document uploaded', category: 'invoice' },
  PROPOSAL_CREATED: { label: 'Proposal created', category: 'settlement' },
  SIMULATION_STALE: { label: 'Outdated simulation refused', category: 'settlement' },
  PROPOSAL_READY: { label: 'Proposal fully approved', category: 'approval' },
  APPROVAL_RECORDED: { label: 'Decision recorded', category: 'approval' },
  SETTLEMENT_EXECUTED: { label: 'Settlement executed', category: 'settlement' },
  SETTLEMENT_ROLLED_BACK: { label: 'Settlement rolled back', category: 'error' },
  AGENT_REQUESTED_APPROVALS: { label: 'Approvals requested', category: 'agent' },
  AGENT_RUN_COMPLETED: { label: 'Agent run finished', category: 'agent' },
  SIMULATOR_WITHDRAW: { label: 'Business withdrawn', category: 'rejection' },
  SIMULATOR_REACTIVATE: { label: 'Business reinstated', category: 'workspace' },
  SIMULATOR_EXCLUDE: { label: 'Invoice excluded', category: 'invoice' },
  SIMULATOR_DISPUTE: { label: 'Invoice disputed', category: 'invoice' },
  SIMULATOR_CLEAR_DISPUTE: { label: 'Dispute cleared', category: 'invoice' },
  SIMULATOR_LIMIT: { label: 'Settlement limit changed', category: 'workspace' },
};

export function auditMeta(ev: AuditEvent): { label: string; category: AuditCategory; tone: Tone; status: string } {
  const base = EVENTS[ev.event_type] ?? { label: titleCase(ev.event_type), category: 'workspace' as AuditCategory };
  const decision = String(ev.payload?.decision ?? '');
  if (ev.event_type === 'APPROVAL_RECORDED') {
    const d = decisionStatus(decision);
    const restrictive = decision !== 'approved';
    return {
      label: decision === 'approved' ? 'Participant approved' : decision === 'withdrawn' ? 'Participant withdrew' : decision === 'rejected' ? 'Participant rejected' : 'Participant set a limit',
      category: restrictive ? 'rejection' : 'approval',
      tone: d.tone,
      status: d.label,
    };
  }
  if (ev.event_type === 'AGENT_RUN_COMPLETED') {
    const m = ev.summary.match(/status '(\w+)'/);
    const s = runStatus(m?.[1] ?? 'completed');
    return { ...base, category: m?.[1] === 'failed' ? 'error' : 'agent', tone: s.tone, status: s.label };
  }
  if (ev.event_type === 'SETTLEMENT_ROLLED_BACK') return { ...base, tone: 'red', status: 'Rolled back' };
  if (ev.event_type === 'SETTLEMENT_EXECUTED') return { ...base, tone: 'green', status: 'Executed' };
  if (ev.event_type === 'PROPOSAL_CREATED') {
    const none = ev.payload?.status === 'no_cycle';
    return { ...base, tone: none ? 'neutral' : 'blue', status: none ? 'No offset available' : 'Proposed' };
  }
  if (ev.event_type === 'PROPOSAL_READY') return { ...base, tone: 'green', status: 'Approved' };
  if (ev.event_type === 'AGENT_REQUESTED_APPROVALS') return { ...base, tone: 'amber', status: 'Waiting' };
  if (ev.event_type === 'DOCUMENT_UPLOADED') return { ...base, tone: 'amber', status: 'Needs review' };
  return { ...base, tone: 'neutral', status: 'Recorded' };
}

export function actorLabel(actor: string, nameOf: (id: string) => string): string {
  if (actor.startsWith('sandbox_participant:')) return nameOf(actor.split(':')[1]);
  if (actor === 'ai_agent' || actor.startsWith('ai_agent:')) {
    const p = actor.split(':')[1];
    return p === 'groq' ? 'AI agent (Groq)' : p === 'gemini' ? 'AI agent (Gemini)' : p === 'offline' ? 'Agent (offline mode)' : 'Settlement agent';
  }
  const map: Record<string, string> = {
    system: 'System',
    sandbox_operator: 'Workspace operator',
    settlement_engine: 'Settlement engine',
    replan_engine: 'Replanning engine',
    simulator: 'Workspace operator',
    manual_optimizer: 'Workspace operator',
  };
  return map[actor] ?? titleCase(actor);
}

/** Rewrites raw paise and solver wording in API summaries into readable text. */
export function humanise(text: string): string {
  return (text || '')
    .replace(/^\[Offline Deterministic Mode\]\s*/, '')
    .replace(/(\d+) paise(?: ([A-Z]{3}))?/g, (_, n, ccy) => formatPaise(Number(n), ccy || 'INR'))
    .replace(/outstanding=(\d+)/g, (_, n) => `outstanding ${formatPaise(Number(n))}`)
    .replace(/limit=(\d+)/g, (_, n) => `limit ${formatPaise(Number(n))}`)
    .replace(/limit=None/g, 'no limit')
    .replace(/to None paise/g, 'to no limit')
    .replace(/(\d+\.\d{3,})%/g, (_, n) => formatPct(n))
    .replace(/active=True/g, 'active')
    .replace(/active=False/g, 'inactive')
    .replace(/(status|dispute|eligibility)=(\w+)/g, '$1 $2')
    .replace(/'approved_partial'/g, "'limited'")
    .replace(/ via NetworkX max-cost circulation/g, '')
    .replace(/invariants passed/g, 'checks passed')
    .replace(/sandbox session '([^']+)'/g, 'workspace');
}
