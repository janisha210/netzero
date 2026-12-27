import type {
  AgentRun,
  AiConnection,
  AuditEvent,
  Business,
  HealthStatus,
  Invoice,
  NetworkPayload,
  OptimizationResult,
  SessionInfo,
  SettlementExecution,
  SettlementProposal,
  UploadResponse,
  UploadedDraft,
} from './types';

/** Empty when the API shares the site's origin. Set VITE_API_BASE_URL at build time otherwise. */
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

/** A random token that keeps this browser's workspaces private when the API runs as a public demo. */
const VISITOR = (() => {
  const key = 'netzero.visitor';
  const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    const saved = window.localStorage.getItem(key);
    if (saved && /^[\w-]{32,128}$/.test(saved)) return saved;
    window.localStorage.setItem(key, fresh);
  } catch {
    // Private browsing: the token lasts until the page is closed.
  }
  return fresh;
})();
const VISITOR_HEADER = { 'X-Netzero-Visitor': VISITOR };

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: HeadersInit = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...VISITOR_HEADER, ...options.headers };

  let res: Response;
  try {
    res = await fetch(API_BASE + path, { ...options, headers });
  } catch {
    throw new ApiUnreachableError();
  }
  if (!res.ok) throw toError(res.status, await res.text());
  return res.json() as Promise<T>;
}

export class ApiUnreachableError extends Error {
  constructor() {
    super('NETZERO cannot reach its ledger service. Check that the backend is running, then retry.');
    this.name = 'ApiUnreachableError';
  }
}

function toError(status: number, body: string): Error {
  try {
    const detail = JSON.parse(body)?.detail;
    if (typeof detail === 'string') return new Error(detail);
    if (Array.isArray(detail)) {
      // FastAPI validation errors: turn field paths into a readable sentence.
      return new Error(
        detail
          .map((d: { loc?: unknown[]; msg?: string }) => {
            const field = String(d.loc?.[d.loc.length - 1] ?? 'Value').replace(/_/g, ' ');
            return `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${d.msg ?? 'invalid'}`;
          })
          .join('. ')
      );
    }
  } catch {
    // The dev proxy answers 5xx with no JSON body when the backend is down.
    if (status >= 500) return new ApiUnreachableError();
  }
  return new Error(`The request could not be completed (error ${status}).`);
}

const sq = (sessionId: string) => `session_id=${encodeURIComponent(sessionId)}`;

export const api = {
  health: () => request<HealthStatus>('/api/health'),
  sessions: () => request<{ sessions: SessionInfo[]; default_session_id: string }>('/api/sessions'),
  createSession: (label: string, scenario: 'scenario_a' | 'scenario_b' | 'scenario_c' | 'empty') =>
    request<SessionInfo>('/api/sessions', { method: 'POST', body: JSON.stringify({ label, scenario }) }),
  /** Runs the solver on current records without saving a proposal or changing the ledger. */
  optimizePreview: (sessionId: string) =>
    request<{ optimization: OptimizationResult }>(`/api/optimize?${sq(sessionId)}`, { method: 'POST' }),
  resetScenario: (sessionId: string, scenario: 'scenario_a' | 'scenario_b' | 'scenario_c' | 'random', numBusinesses = 8, seed?: number) =>
    request<{ session: SessionInfo; network: NetworkPayload }>(`/api/scenarios/reset?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify({ scenario, num_businesses: numBusinesses, seed }),
    }),
  getNetwork: (sessionId: string, currency = 'INR') =>
    request<NetworkPayload>(`/api/network?${sq(sessionId)}&currency=${encodeURIComponent(currency)}`),
  getBusinesses: (sessionId: string) =>
    request<{ businesses: Business[] }>(`/api/businesses?${sq(sessionId)}`),
  createBusiness: (sessionId: string, payload: Record<string, unknown>) =>
    request<{ business: Business }>(`/api/businesses?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateBusiness: (sessionId: string, businessId: string, payload: Record<string, unknown>) =>
    request<{ business: Business }>(`/api/businesses/${encodeURIComponent(businessId)}?${sq(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getInvoices: (sessionId: string) =>
    request<{ invoices: Invoice[] }>(`/api/invoices?${sq(sessionId)}`),
  createInvoice: (sessionId: string, payload: Record<string, unknown>) =>
    request<{ invoice: Invoice }>(`/api/invoices?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateInvoice: (sessionId: string, invoiceId: string, payload: Record<string, unknown>) =>
    request<{ invoice: Invoice }>(`/api/invoices/${encodeURIComponent(invoiceId)}?${sq(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  /** Uses XHR so the interface can show genuine byte-level upload progress. */
  uploadInvoice: (sessionId: string, file: File, onProgress?: (fraction: number) => void) =>
    new Promise<UploadResponse>((resolve, reject) => {
      const fd = new FormData();
      fd.append('file', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/invoices/upload?${sq(sessionId)}`);
      xhr.setRequestHeader('X-Netzero-Visitor', VISITOR);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(e.loaded / e.total);
      };
      xhr.upload.onload = () => onProgress?.(1);
      xhr.onerror = () => reject(new ApiUnreachableError());
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText) as UploadResponse);
        else reject(toError(xhr.status, xhr.responseText));
      };
      xhr.send(fd);
    }),
  confirmUpload: (sessionId: string, docId: string, drafts: UploadedDraft[]) =>
    request<{ doc_id: string; created: Invoice[]; errors: Array<{ index: number; invoice_number: string; error: string }> }>(
      `/api/invoices/uploads/${encodeURIComponent(docId)}/confirm?${sq(sessionId)}`,
      { method: 'POST', body: JSON.stringify({ drafts }) }
    ),
  getProposals: (sessionId: string) =>
    request<{ proposals: SettlementProposal[]; active_constraints: NetworkPayload['active_constraints'] }>(
      `/api/proposals?${sq(sessionId)}`
    ),
  /** Pass replanOf to keep the constraints of an earlier proposal. */
  createProposal: (sessionId: string, replanOf?: number) =>
    request<{ proposal: SettlementProposal }>(`/api/proposals?${sq(sessionId)}${replanOf ? `&replan_of=${replanOf}` : ''}`, { method: 'POST' }),
  /** Only the id is sent. The server recalculates from the constraints it stored. */
  createProposalFromSimulation: (sessionId: string, simulationId: string) =>
    request<{ proposal: SettlementProposal; created: boolean }>(`/api/simulations/${encodeURIComponent(simulationId)}/proposal?${sq(sessionId)}`, { method: 'POST' }),
  submitApproval: (
    sessionId: string,
    version: number,
    payload: {
      business_id: string;
      decision: 'approved' | 'approved_partial' | 'rejected' | 'withdrawn';
      approved_cap_major?: string;
      excluded_invoice_ids?: string[];
      comment?: string;
    }
  ) =>
    request<{ action_proposal: SettlementProposal; replanned: boolean; new_proposal: SettlementProposal | null }>(
      `/api/proposals/${version}/approvals?${sq(sessionId)}`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  executeSettlement: (sessionId: string, proposalVersion: number, idempotencyKey?: string) =>
    request<{ execution: SettlementExecution }>(`/api/settlements/execute?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify({ proposal_version: proposalVersion, idempotency_key: idempotencyKey }),
    }),
  getExecutions: (sessionId: string) =>
    request<{ executions: SettlementExecution[] }>(`/api/executions?${sq(sessionId)}`),
  getAgentRuns: (sessionId: string) =>
    request<{
      effective_llm_mode: string;
      gemini_model: string;
      gemini_key_configured: boolean;
      runs: AgentRun[];
    }>(`/api/agent/runs?${sq(sessionId)}`),
  checkAiConnection: () =>
    request<{ ai_connection: AiConnection }>('/api/agent/connection/check', { method: 'POST', body: '{}' }),
  runAgent: (sessionId: string, objective: string, provider?: 'offline') =>
    request<{ run: AgentRun; proposals: SettlementProposal[] }>(`/api/agent/run?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify({ objective, provider, max_steps: 12 }),
    }),
  simulatorMutate: (
    sessionId: string,
    payload: {
      action:
        | 'withdraw_business'
        | 'reactivate_business'
        | 'exclude_invoice'
        | 'dispute_invoice'
        | 'clear_dispute'
        | 'set_business_limit';
      target_id: string;
      reason?: string;
      limit_major?: string;
    }
  ) =>
    request<NetworkPayload>(`/api/simulator/mutate?${sq(sessionId)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getAudit: (sessionId: string) =>
    request<{ events: AuditEvent[] }>(`/api/audit?${sq(sessionId)}&limit=500`),
};

/** Downloads a server-generated certificate, surfacing any failure to the caller. */
export async function downloadCertificate(executionId: string, format: 'pdf' | 'json'): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/executions/${encodeURIComponent(executionId)}/certificate.${format}`, { headers: VISITOR_HEADER });
  } catch {
    throw new ApiUnreachableError();
  }
  if (!res.ok) throw toError(res.status, await res.text());
  saveBlob(await res.blob(), `${executionId}-certificate.${format}`);
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
