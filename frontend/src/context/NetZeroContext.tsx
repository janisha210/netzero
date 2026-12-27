import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import type {
  AiConnection,
  AgentRun,
  AuditEvent,
  ConstraintItem,
  HealthStatus,
  NetworkPayload,
  SessionInfo,
  SettlementExecution,
  SettlementProposal,
} from '../lib/types';

export type ScenarioId = 'scenario_a' | 'scenario_b' | 'scenario_c' | 'random';

export const SCENARIOS: Array<{ id: ScenarioId; short: string; name: string; detail: string }> = [
  { id: 'scenario_a', short: 'A', name: 'Four-company network', detail: '4 businesses, 5 invoices' },
  { id: 'scenario_b', short: 'B', name: 'MSME network', detail: '15 businesses, 32 invoices' },
  { id: 'scenario_c', short: 'C', name: 'Large network', detail: '50 businesses, 93 invoices' },
  { id: 'random', short: 'R', name: 'Generated network', detail: 'Random synthetic data' },
];

interface Workspace {
  sessionId: string;
  scenario: ScenarioId;
  network: NetworkPayload;
  proposals: SettlementProposal[];
  constraints: ConstraintItem[];
  executions: SettlementExecution[];
  agentRuns: AgentRun[];
  auditEvents: AuditEvent[];
}

export interface Toast {
  id: number;
  tone: 'ok' | 'error';
  text: string;
}

interface NetZeroContextValue {
  sessionId: string;
  activeScenario: ScenarioId;
  workspace: Workspace | null;
  network: NetworkPayload | null;
  proposals: SettlementProposal[];
  constraints: ConstraintItem[];
  executions: SettlementExecution[];
  agentRuns: AgentRun[];
  auditEvents: AuditEvent[];
  /** The one proposal still open for approval or execution, if any. */
  openProposal: SettlementProposal | null;
  health: HealthStatus | null;
  connection: 'connecting' | 'online' | 'offline';
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  activeParticipant: string;
  setActiveParticipant: (id: string) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  toast: Toast | null;
  notify: (text: string, tone?: 'ok' | 'error') => void;
  dismissToast: () => void;
  refreshAll: () => Promise<void>;
  /** Opens the workspace for a scenario. Existing records are kept, never reset. */
  switchScenario: (scenario: ScenarioId) => Promise<void>;
  /** Creates a new workspace beside the current one, leaving its ledger history intact. */
  startFresh: (scenario: ScenarioId, businesses?: number) => Promise<void>;
  agentBusy: boolean;
  agentStartedAt: number | null;
  agentError: string | null;
  setAiConnection: (ai: AiConnection) => void;
  runAgent: (objective: string, offline?: boolean) => Promise<AgentRun | null>;
  nameOf: (businessId: string) => string;
}

const NetZeroContext = createContext<NetZeroContextValue | null>(null);

const DEFAULT_SESSION = 'default-sandbox';
const ACTIVE_KEY = 'netzero.activeSession';
const MAP_KEY = 'netzero.scenarioSessions';
const SIDEBAR_KEY = 'netzero.sidebarCollapsed';
const WORKSPACE_PREFIX = 'Workspace: ';

const store = {
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Private browsing: the choice simply does not persist.
    }
  },
};

const readMap = (): Partial<Record<ScenarioId, string>> => {
  try {
    return JSON.parse(store.get(MAP_KEY) || '{}');
  } catch {
    return {};
  }
};

const asScenario = (s?: string): ScenarioId => (SCENARIOS.some((x) => x.id === s) ? (s as ScenarioId) : 'scenario_a');
const messageOf = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

async function fetchWorkspace(sessionId: string, sessions: SessionInfo[]): Promise<Workspace> {
  const [network, props, execs, runs, audit] = await Promise.all([
    api.getNetwork(sessionId),
    api.getProposals(sessionId),
    api.getExecutions(sessionId),
    api.getAgentRuns(sessionId),
    api.getAudit(sessionId),
  ]);
  return {
    sessionId,
    scenario: asScenario(sessions.find((s) => s.session_id === sessionId)?.scenario_name),
    network,
    proposals: props.proposals,
    constraints: props.active_constraints,
    executions: execs.executions,
    agentRuns: runs.runs,
    auditEvents: audit.events,
  };
}

export const NetZeroProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [connection, setConnection] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const [refreshing, setRefreshing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeParticipant, setActiveParticipant] = useState('ALL');
  const [sidebarCollapsed, setCollapsed] = useState(() => store.get(SIDEBAR_KEY) === '1');
  const [toast, setToast] = useState<Toast | null>(null);
  const [agentStartedAt, setAgentStartedAt] = useState<number | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);

  // The session that should be on screen. Responses for any other session are discarded.
  const target = useRef(store.get(ACTIVE_KEY) || DEFAULT_SESSION);
  // In a public demo every visitor has their own default workspace, named by the server.
  const defaultSession = useRef(DEFAULT_SESSION);
  const agentLock = useRef(false);

  const notify = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => setToast({ id: Date.now(), tone, text }), []);
  const dismissToast = useCallback(() => setToast(null), []);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast((c) => (c?.id === toast.id ? null : c)), toast.tone === 'error' ? 7000 : 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  const setSidebarCollapsed = useCallback((v: boolean) => {
    setCollapsed(v);
    store.set(SIDEBAR_KEY, v ? '1' : '0');
  }, []);

  const load = useCallback(async (requested: string) => {
    target.current = requested;
    setRefreshing(true);
    try {
      const [h, { sessions, default_session_id }] = await Promise.all([api.health(), api.sessions()]);
      defaultSession.current = default_session_id;
      // A remembered workspace may belong to a different database: fall back to the default one.
      const sid = sessions.some((s) => s.session_id === requested) ? requested : default_session_id;
      if (target.current === requested) target.current = sid;
      const next = await fetchWorkspace(sid, sessions);
      if (target.current !== sid) return;
      setHealth(h);
      setConnection('online');
      setWorkspace(next);
      setError(null);
      store.set(ACTIVE_KEY, sid);
      store.set(MAP_KEY, JSON.stringify({ ...readMap(), [next.scenario]: sid }));
    } catch (err) {
      setConnection((err as Error)?.name === 'ApiUnreachableError' ? 'offline' : 'online');
      setError(messageOf(err, 'The workspace could not be loaded.'));
      throw err;
    } finally {
      setRefreshing(false);
    }
  }, []);

  const refreshAll = useCallback(() => load(target.current).catch(() => undefined), [load]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const startFresh = useCallback(
    async (scenario: ScenarioId, businesses = 8) => {
      const def = SCENARIOS.find((s) => s.id === scenario)!;
      setRefreshing(true);
      try {
        const created = await api.createSession(`${WORKSPACE_PREFIX}${def.name}`, scenario === 'random' ? 'empty' : scenario);
        if (scenario === 'random') await api.resetScenario(created.session_id, 'random', businesses);
        setActiveParticipant('ALL');
        await load(created.session_id);
        notify(`New workspace ready: ${scenario === 'random' ? `${businesses}-business generated network` : def.name}`);
      } catch (err) {
        setRefreshing(false);
        notify(messageOf(err, 'The workspace could not be created.'), 'error');
      }
    },
    [load, notify]
  );

  const switchScenario = useCallback(
    async (scenario: ScenarioId) => {
      setRefreshing(true);
      try {
        const { sessions } = await api.sessions();
        const remembered = readMap()[scenario];
        const existing =
          sessions.find((s) => s.session_id === remembered && s.scenario_name === scenario) ??
          [...sessions].reverse().find((s) => s.scenario_name === scenario && (s.session_id === defaultSession.current || s.label.startsWith(WORKSPACE_PREFIX)));
        if (!existing) {
          await startFresh(scenario);
          return;
        }
        setActiveParticipant('ALL');
        await load(existing.session_id);
      } catch (err) {
        setRefreshing(false);
        notify(messageOf(err, 'The scenario could not be opened.'), 'error');
      }
    },
    [load, notify, startFresh]
  );

  const runAgent = useCallback(
    async (objective: string, offline = false) => {
      if (agentLock.current) return null;
      agentLock.current = true;
      setAgentError(null);
      setAgentStartedAt(Date.now());
      const sid = target.current;
      try {
        const { run } = await api.runAgent(sid, objective, offline ? 'offline' : undefined);
        if (target.current === sid) await load(sid).catch(() => undefined);
        return run;
      } catch (err) {
        setAgentError(messageOf(err, 'The agent could not complete this run.'));
        return null;
      } finally {
        agentLock.current = false;
        setAgentStartedAt(null);
      }
    },
    [load]
  );

  const setAiConnection = useCallback((ai: AiConnection) => setHealth((h) => (h ? { ...h, ai_connection: ai } : h)), []);

  const names = useMemo(() => new Map((workspace?.network.nodes ?? []).map((n) => [n.business_id, n.business_name])), [workspace]);
  const nameOf = useCallback((id: string) => names.get(id) ?? id, [names]);

  const proposals = workspace?.proposals ?? [];
  const value: NetZeroContextValue = {
    sessionId: workspace?.sessionId ?? target.current,
    activeScenario: workspace?.scenario ?? 'scenario_a',
    workspace,
    network: workspace?.network ?? null,
    proposals,
    constraints: workspace?.constraints ?? [],
    executions: workspace?.executions ?? [],
    agentRuns: workspace?.agentRuns ?? [],
    auditEvents: workspace?.auditEvents ?? [],
    openProposal: proposals.find((p) => ['proposed', 'ready_to_execute'].includes(p.status)) ?? null,
    health,
    connection,
    loading: !workspace && !error,
    refreshing,
    error,
    activeParticipant,
    setActiveParticipant,
    sidebarCollapsed,
    setSidebarCollapsed,
    toast,
    notify,
    dismissToast,
    refreshAll,
    switchScenario,
    startFresh,
    agentBusy: agentStartedAt !== null,
    agentStartedAt,
    agentError,
    setAiConnection,
    runAgent,
    nameOf,
  };

  return <NetZeroContext.Provider value={value}>{children}</NetZeroContext.Provider>;
};

export function useNetZero(): NetZeroContextValue {
  const ctx = useContext(NetZeroContext);
  if (!ctx) throw new Error('useNetZero must be used inside NetZeroProvider');
  return ctx;
}

