/** What the server knows about its AI provider. A key alone is 'configured', never 'verified'. */
export interface AiConnection {
  provider: string;
  label: string;
  model: string | null;
  state: 'offline' | 'not_configured' | 'configured' | 'verified' | 'failed';
  checked_at: string | null;
  last_error: { code: string; message: string } | null;
}

export interface HealthStatus {
  status: string;
  app: string;
  tagline: string;
  sandbox: boolean;
  llm_mode: string;
  ai_connection: AiConnection;
  llm_provider_config: string;
  gemini_model: string;
  gemini_key_configured: boolean;
  disclaimer: string;
}

export interface SessionInfo {
  session_id: string;
  label: string;
  scenario_name: string;
  currency: string;
  created_at?: string;
}

export interface Business {
  business_id: string;
  business_name: string;
  industry: string;
  currency: string;
  approval_status: string;
  settlement_limit: number | null;
  active_status: boolean;
  total_payable: number;
  total_receivable: number;
  net_position: number;
}

export interface NetworkNode extends Business {
  outgoing_before: number;
  incoming_before: number;
  outgoing_offset: number;
  incoming_offset: number;
  outgoing_after: number;
  incoming_after: number;
  net_position_before: number;
  net_position_after: number;
  is_withdrawn: boolean;
}

export interface Invoice {
  invoice_id: string;
  invoice_number: string;
  debtor_id: string;
  creditor_id: string;
  original_amount: number;
  outstanding_amount: number;
  invoice_date: string;
  due_date: string;
  currency: string;
  verification_status: string;
  eligibility_status: string;
  dispute_status: string;
  source_type: string;
  notes: string;
  created_at?: string;
  updated_at?: string;
}

export interface NetworkEdge extends Invoice {
  parallel_index: number;
  parallel_count: number;
  offset_amount: number;
  remaining_after: number;
  effective_capacity: number;
  eligible: boolean;
  exclusion_reasons: string[];
  cycle_ids: string[];
}

export interface SelectedCycle {
  cycle_id: string;
  nodes: string[];
  invoice_ids: string[];
  length: number;
  flow_amount: number;
  total_offset_contribution: number;
  invoices: Array<{
    invoice_id: string;
    invoice_number: string;
    debtor_id: string;
    creditor_id: string;
    amount: number;
  }>;
}

export interface VerificationCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export interface VerificationResults {
  all_passed: boolean;
  passed_count: number;
  total_checks: number;
  checks: VerificationCheck[];
}

export interface InvoiceOffsetRow {
  invoice_id: string;
  invoice_number: string;
  debtor_id: string;
  creditor_id: string;
  currency: string;
  original_amount: number;
  outstanding_before: number;
  effective_capacity: number;
  offset_amount: number;
  remaining_after: number;
  eligible: boolean;
  exclusion_reasons: string[];
}

export interface CompanyOffsetRow {
  business_id: string;
  business_name: string;
  currency: string;
  settlement_limit: number | null;
  active_status: boolean;
  approval_status: string;
  outgoing_before: number;
  incoming_before: number;
  outgoing_offset: number;
  incoming_offset: number;
  outgoing_after: number;
  incoming_after: number;
  net_position_before: number;
  net_position_after: number;
  net_position_delta: number;
  affected: boolean;
}

export interface OptimizationResult {
  target_currency: string;
  original_gross_obligations: number;
  eligible_gross_obligations: number;
  effective_eligible_capacity: number;
  total_offset: number;
  remaining_gross_obligations: number;
  reduction_percentage: string;
  eligible_reduction_percentage: string;
  invoice_level_offsets: InvoiceOffsetRow[];
  company_level_offsets: CompanyOffsetRow[];
  selected_cycles: SelectedCycle[];
  excluded_invoices: Array<{
    invoice_id: string;
    invoice_number: string;
    debtor_id: string;
    creditor_id: string;
    outstanding_amount: number;
    reasons: string[];
  }>;
  affected_business_ids: string[];
  verification_results: VerificationResults;
  solver: string;
}

export interface ConstraintItem {
  id: number;
  constraint_type: string;
  target_id: string;
  cap_amount: number | null;
  reason: string;
  source_business_id: string;
  source_proposal_version: number | null;
  created_at?: string;
}

export interface NetworkPayload {
  session_id: string;
  graph_stats: {
    node_count: number;
    edge_count: number;
    parallel_pair_count: number;
  };
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  optimization: OptimizationResult;
  candidate_cycles: Array<{
    nodes: string[];
    length: number;
    max_bottleneck_amount: number;
    max_gross_offset: number;
  }>;
  active_constraints: ConstraintItem[];
}

export interface ProposalApproval {
  business_id: string;
  decision: string;
  approved_cap: number | null;
  excluded_invoice_ids: string[];
  comment: string;
  actor_type: string;
  updated_at?: string;
}

export interface SettlementProposal {
  proposal_id: string;
  session_id: string;
  version: number;
  status: string;
  is_stale: boolean;
  state_hash: string;
  target_currency: string;
  original_gross_obligations: number;
  eligible_gross_obligations: number;
  total_offset: number;
  remaining_gross_obligations: number;
  reduction_percentage: string;
  affected_business_ids: string[];
  invalidation_reason: string;
  /** Set when the proposal came from a simulation. Its constraints apply to this proposal only. */
  origin: { simulation_id: string; objective: string; first_version: number; constraints: ConstraintItem[] } | null;
  created_by: string;
  created_at?: string;
  approvals: ProposalApproval[];
  result: OptimizationResult;
}

export interface JournalEntry {
  entry_id: string;
  invoice_id: string;
  invoice_number: string;
  debtor_id: string;
  creditor_id: string;
  offset_amount: number;
  outstanding_before: number;
  outstanding_after: number;
  currency: string;
  entry_type: string;
  created_at?: string;
}

export interface SettlementExecution {
  execution_id: string;
  session_id: string;
  proposal_id: string;
  proposal_version: number;
  idempotency_key: string;
  status: string;
  target_currency: string;
  total_offset: number;
  remaining_gross_obligations: number;
  reduction_percentage: string;
  approval_snapshot: ProposalApproval[];
  before_snapshot?: { gross: number; net_positions: Record<string, number> };
  after_snapshot?: { gross: number; net_positions: Record<string, number> };
  verification: VerificationResults;
  executed_at?: string;
  journal_entries: JournalEntry[];
}

export interface AgentStep {
  step_index: number;
  tool_name: string;
  status: 'running' | 'completed' | 'waiting' | 'failed';
  arguments_summary: Record<string, unknown>;
  result_summary: Record<string, unknown>;
  duration_ms: number;
  error_message: string;
  timestamp?: string;
}

/** A saved what-if result. Every figure comes from the backend solver. */
export interface Simulation {
  simulation_id: string;
  objective: string;
  created_at?: string;
  is_current: boolean;
  proposal_version: number | null;
  constraints: ConstraintItem[];
  comparison: {
    original_gross: number;
    unconstrained_offset: number;
    unconstrained_remaining: number;
    unconstrained_reduction_percentage: string;
    constrained_offset: number;
    remaining: number;
    reduction_percentage: string;
    difference: number;
    affected_companies: Array<{
      business_id: string;
      business_name: string;
      role: 'excluded' | 'limited' | 'indirect';
      limit: number | null;
      offset_without: number;
      offset_with: number;
      change: number;
    }>;
    net_positions_preserved: boolean;
    verification: VerificationResults;
    explanation: string;
  };
}

export interface AgentRun {
  run_id: string;
  session_id: string;
  provider: 'groq' | 'gemini' | 'offline';
  model: string;
  objective: string;
  status: string;
  stop_reason: string;
  final_summary: string;
  proposal_version: number | null;
  created_at?: string;
  completed_at?: string;
  steps: AgentStep[];
  simulations: Simulation[];
}

export interface AuditEvent {
  event_id: string;
  event_type: string;
  actor: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  payload: Record<string, unknown>;
  created_at?: string;
}

export interface UploadedDraft {
  invoice_number: string;
  debtor_id: string;
  creditor_id: string;
  original_amount_major: string;
  outstanding_amount_major: string;
  invoice_date: string;
  due_date: string;
  currency: string;
  verification_status: string;
  eligibility_status: string;
  dispute_status: string;
  notes: string;
}

export interface UploadResponse {
  doc_id: string;
  status: string;
  filename: string;
  file_type: string;
  file_size: number;
  sha256: string;
  raw_preview: string;
  drafts: UploadedDraft[];
  warnings: string[];
}
