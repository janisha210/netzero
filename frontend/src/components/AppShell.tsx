import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  FlaskConical,
  Landmark,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  RefreshCw,
  ScrollText,
  Stamp,
  Waypoints,
  Workflow,
  X,
} from 'lucide-react';
import { SCENARIOS, useNetZero } from '../context/NetZeroContext';
import { NetZeroLogo } from './NetZeroLogo';
import { Button, IconButton, PageSkeleton, StatusDot, EmptyState } from './ui';
import { aiStatus, type Tone } from '../lib/labels';

const NAV = [
  {
    label: 'Workspace',
    items: [
      { to: '/network', label: 'Network', icon: Waypoints },
      { to: '/invoices', label: 'Invoices', icon: ReceiptText },
      { to: '/agent', label: 'AI Agent', icon: Workflow },
    ],
  },
  {
    label: 'Operations',
    items: [
      { to: '/approvals', label: 'Approvals', icon: Stamp },
      { to: '/settlements', label: 'Settlements', icon: Landmark },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { to: '/simulator', label: 'Simulator', icon: FlaskConical },
      { to: '/audit', label: 'Audit Log', icon: ScrollText },
    ],
  },
];

const findRoute = (path: string) => {
  for (const g of NAV) for (const i of g.items) if (i.to === path) return { group: g.label, title: i.label };
  return { group: 'Workspace', title: 'NETZERO' };
};

/** Keeps navigation usable if a single page fails to render. */
class PageBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState icon={CircleAlert} title="This page could not be displayed" className="py-28" action={<Button onClick={() => window.location.reload()}>Reload page</Button>}>
        Your records are unaffected. Reload the page, or choose another section from the menu.
      </EmptyState>
    );
  }
}

/* ---------- Sidebar ---------- */

const Sidebar: React.FC<{ compact?: boolean; onNavigate?: () => void; footerAction?: React.ReactNode }> = ({ compact, onNavigate, footerAction }) => {
  const { health, connection, openProposal } = useNetZero();
  const pending = openProposal ? openProposal.approvals.filter((a) => a.decision !== 'approved').length : 0;

  const ai: { tone: Tone; title: string; detail: string } =
    connection === 'offline'
      ? { tone: 'red', title: 'AI unavailable', detail: 'Service not reachable' }
      : aiStatus(health?.ai_connection);

  return (
    <div className="flex h-full flex-col bg-white">
      <div className={`flex h-16 shrink-0 items-center ${compact ? 'justify-center' : 'px-5'}`}>
        <Link to="/" onClick={onNavigate} aria-label="NETZERO homepage" className="rounded-lg">
          <NetZeroLogo showWordmark={!compact} subtitle="Liquidity Engine" />
        </Link>
      </div>

      <nav aria-label="Workspace" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-3">
        {NAV.map((g) => (
          <div key={g.label} className="mb-5">
            {compact ? (
              <div className="mx-auto mb-2 h-px w-6 bg-line first:hidden" />
            ) : (
              <div className="mb-1.5 px-2.5 text-xs font-medium text-[#6b7a90]">{g.label}</div>
            )}
            <ul className="space-y-0.5">
              {g.items.map(({ to, label, icon: Icon }) => {
                const badge = to === '/approvals' && pending > 0 ? pending : 0;
                return (
                  <li key={to}>
                    <NavLink
                      to={to}
                      onClick={onNavigate}
                      title={compact ? label : undefined}
                      aria-label={badge ? `${label}, ${badge} pending` : label}
                      className={({ isActive }) =>
                        `group relative flex h-10 items-center rounded-[10px] text-sm font-medium transition-colors duration-150 ${compact ? 'justify-center' : 'gap-3 px-2.5'} ${
                          isActive ? 'text-brand' : 'text-[#46546a] hover:bg-wash hover:text-ink'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <motion.span
                              layoutId={onNavigate ? 'nav-active-mobile' : 'nav-active'}
                              transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                              className="absolute inset-0 rounded-[10px] bg-brand-soft"
                            />
                          )}
                          <Icon className="relative size-[18px] shrink-0" strokeWidth={1.75} />
                          {!compact && <span className="relative truncate">{label}</span>}
                          {badge > 0 &&
                            (compact ? (
                              <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-warn ring-2 ring-white" />
                            ) : (
                              <span className="num relative ml-auto rounded-full bg-warn-soft px-1.5 text-xs font-medium leading-5 text-warn-ink">{badge}</span>
                            ))}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-line p-3">
        {compact ? (
          <div className="flex h-9 items-center justify-center" title={`${ai.title}: ${ai.detail}. Sandbox, no real funds.`}>
            <StatusDot tone={ai.tone} />
          </div>
        ) : (
          <div className="px-2.5 pb-3 pt-1.5">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <StatusDot tone={ai.tone} />
              {ai.title}
            </div>
            <div className="mt-0.5 truncate pl-4 text-xs text-muted" title={ai.detail}>{ai.detail}</div>
            <div className="mt-2.5 flex items-center gap-2 text-[13px] font-medium">
              <span className="size-2 rounded-full border-2 border-[#94a3b8]" />
              Sandbox
            </div>
            <div className="mt-0.5 pl-4 text-xs text-muted">Synthetic data, no real funds</div>
          </div>
        )}
        <div className={`flex items-center ${compact ? 'flex-col gap-1' : 'justify-between'}`}>
          <Link
            to="/"
            onClick={onNavigate}
            title="Return to homepage"
            aria-label="Return to homepage"
            className={`flex h-9 items-center gap-2 rounded-[10px] text-[13px] font-medium text-muted transition-colors hover:bg-wash hover:text-ink ${compact ? 'w-9 justify-center' : 'px-2.5'}`}
          >
            <ArrowLeft className="size-4" strokeWidth={1.75} />
            {!compact && 'Homepage'}
          </Link>
          {footerAction}
        </div>
      </div>
    </div>
  );
};

/* ---------- Scenario menu ---------- */

const ScenarioMenu: React.FC = () => {
  const { activeScenario, switchScenario, startFresh, refreshing, workspace } = useNetZero();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(12);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const current = SCENARIOS.find((s) => s.id === activeScenario)!;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const act = (fn: () => Promise<void>) => {
    setOpen(false);
    void fn();
  };

  return (
    <div ref={ref} className="relative">
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        disabled={refreshing && !workspace}
        className="flex h-10 items-center gap-2 rounded-control border border-line bg-white pl-2 pr-2.5 text-sm font-medium transition-colors hover:border-line-strong"
      >
        <span className="num grid size-6 place-items-center rounded-md bg-ink text-xs font-semibold text-white">{current.short}</span>
        <span className="hidden md:inline">{current.name}</span>
        <ChevronDown className={`size-4 text-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`} strokeWidth={1.75} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 top-12 z-50 w-[300px] max-w-[calc(100vw-32px)] rounded-panel border border-line bg-white p-1.5 shadow-float"
          >
            <div className="px-2.5 pb-1 pt-2 text-xs font-medium text-muted">Open scenario</div>
            {SCENARIOS.filter((s) => s.id !== 'random' || activeScenario === 'random').map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => act(() => (s.id === activeScenario ? Promise.resolve() : switchScenario(s.id)))}
                className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-wash"
              >
                <span className={`num grid size-7 shrink-0 place-items-center rounded-lg text-xs font-semibold ${s.id === activeScenario ? 'bg-ink text-white' : 'bg-[#eef1f6] text-ink'}`}>{s.short}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{s.name}</span>
                  <span className="block text-xs text-muted">{s.detail}</span>
                </span>
                {s.id === activeScenario && <Check className="size-4 text-brand" />}
              </button>
            ))}
            <div className="my-1.5 h-px bg-line" />
            <button
              type="button"
              onClick={() => act(() => startFresh(activeScenario, workspace?.network.nodes.length))}
              className="flex w-full items-start gap-3 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-wash"
            >
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                <Plus className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-medium">Start a fresh copy</span>
                <span className="block text-xs leading-relaxed text-muted">Restores the original invoices in a new workspace. Past records are kept.</span>
              </span>
            </button>
            <div className="flex items-center gap-2 px-2.5 pb-2 pt-1.5">
              <label className="flex-1 text-xs text-muted" htmlFor="gen-count">
                Generate a synthetic network
              </label>
              <input
                id="gen-count"
                type="number"
                min={3}
                max={50}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="nz-input num !h-8 !w-16 !px-2 !text-[13px]"
                aria-label="Number of businesses to generate"
              />
              <Button size="sm" variant="secondary" disabled={!(count >= 3 && count <= 50)} onClick={() => act(() => startFresh('random', count))}>
                Create
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/* ---------- Shell ---------- */

const CONNECTION = {
  online: { tone: 'green' as Tone, label: 'Ledger connected' },
  connecting: { tone: 'neutral' as Tone, label: 'Connecting' },
  offline: { tone: 'red' as Tone, label: 'Disconnected' },
};

export const AppShell: React.FC = () => {
  const {
    workspace, network, error, connection, refreshing, refreshAll, activeParticipant, setActiveParticipant,
    sidebarCollapsed, setSidebarCollapsed, toast, dismissToast, loading,
  } = useNetZero();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();
  const route = findRoute(pathname);
  const isNetwork = pathname === '/network';
  const isSimulator = pathname === '/simulator';
  const conn = CONNECTION[connection];

  useEffect(() => {
    document.title = `${route.title} · NETZERO`;
    window.scrollTo(0, 0);
  }, [route.title]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const perspective = (
    <select
      value={activeParticipant}
      onChange={(e) => setActiveParticipant(e.target.value)}
      aria-label="Business perspective"
      title="Business perspective"
      className="nz-input !w-full truncate font-medium lg:!w-[190px]"
    >
      <option value="ALL">All businesses</option>
      {(network?.nodes ?? []).map((n) => (
        <option key={n.business_id} value={n.business_id}>
          {n.business_name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="flex min-h-dvh w-full bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-white">
        Skip to content
      </a>

      <aside
        style={{ width: sidebarCollapsed ? 68 : 220 }}
        className="sticky top-0 hidden h-dvh shrink-0 border-r border-line transition-[width] duration-[240ms] ease-[var(--ease-out-soft)] lg:block"
      >
        <Sidebar
          compact={sidebarCollapsed}
          footerAction={
            <IconButton
              icon={sidebarCollapsed ? PanelLeftOpen : PanelLeftClose}
              label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            />
          }
        />
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-[60] lg:hidden">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-ink/30" onClick={() => setMobileOpen(false)} />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Navigation"
              initial={{ x: -270 }}
              animate={{ x: 0 }}
              exit={{ x: -270 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="relative flex h-full w-[264px] flex-col bg-white shadow-float"
            >
              <div className="min-h-0 flex-1">
                <Sidebar onNavigate={() => setMobileOpen(false)} footerAction={<IconButton icon={X} label="Close navigation" onClick={() => setMobileOpen(false)} />} />
              </div>
              <div className="border-t border-line p-4">
                <div className="mb-1.5 text-xs font-medium text-muted">Business perspective</div>
                {perspective}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <IconButton icon={Menu} label="Open navigation" onClick={() => setMobileOpen(true)} className="-ml-2 lg:hidden" />
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
              <span className="hidden text-muted sm:inline">{route.group}</span>
              <ChevronRight className="hidden size-3.5 text-[#94a3b8] sm:inline" />
              <span className="truncate font-semibold" aria-current="page">
                {route.title}
              </span>
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden items-center gap-2 pr-2 text-[13px] text-muted xl:inline-flex" role="status">
              <StatusDot tone={conn.tone} />
              {conn.label}
            </span>
            {!isSimulator && <div className="hidden lg:block">{perspective}</div>}
            {!isSimulator && <ScenarioMenu />}
            <IconButton icon={RefreshCw} label="Refresh data" spin={refreshing} onClick={() => void refreshAll()} className="border border-line !size-10 !rounded-control" />
          </div>
        </header>
        <div className="relative z-40 h-0">
          {refreshing && workspace && (
            <div className="absolute inset-x-0 -top-px h-0.5 overflow-hidden" aria-hidden="true">
              <div className="h-full w-1/3 bg-brand" style={{ animation: 'nz-indeterminate 1.1s ease-in-out infinite' }} />
            </div>
          )}
        </div>

        {error && workspace && (
          <div role="alert" className="flex items-center gap-3 border-b border-[#f6d2d4] bg-risk-soft px-4 py-2.5 text-sm text-risk-ink sm:px-6">
            <CircleAlert className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{error} The figures shown may be out of date.</span>
            <Button size="sm" variant="secondary" onClick={() => void refreshAll()}>
              Retry
            </Button>
          </div>
        )}

        <main id="main" className={isNetwork ? 'flex min-w-0 flex-1 flex-col' : 'mx-auto w-full min-w-0 max-w-[1440px] flex-1 px-4 py-7 sm:px-6 lg:px-8'}>
          {loading ? (
            <div className={isNetwork ? 'p-6' : ''}>
              <PageSkeleton />
            </div>
          ) : !workspace ? (
            <EmptyState
              icon={CircleAlert}
              title="The workspace could not be loaded"
              className="py-28"
              action={
                <Button icon={RefreshCw} loading={refreshing} onClick={() => void refreshAll()}>
                  Try again
                </Button>
              }
            >
              {error}
            </EmptyState>
          ) : (
            <Suspense fallback={<div className={isNetwork ? 'p-6' : ''}><PageSkeleton /></div>}>
              <motion.div
                key={pathname}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.22 }}
                className={isNetwork ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'min-w-0'}
              >
                <PageBoundary>
                  <Outlet />
                </PageBoundary>
              </motion.div>
            </Suspense>
          )}
        </main>
      </div>

      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[80] flex justify-end sm:inset-x-6 sm:bottom-6">
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-auto flex max-w-[420px] items-start gap-3 rounded-[14px] border border-line bg-white py-3 pl-4 pr-2 text-sm shadow-float"
            >
              {toast.tone === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-positive" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-risk" />}
              <span className="min-w-0 leading-relaxed">{toast.text}</span>
              <button type="button" onClick={dismissToast} aria-label="Dismiss" className="rounded-md p-1 text-muted hover:text-ink">
                <X className="size-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
