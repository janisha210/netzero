import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileJson, ScrollText, Search, SearchX } from 'lucide-react';
import { Badge, Button, Disclosure, EmptyState, IconButton, Overlay, PageHeader, Rows } from '../components/ui';
import { useNetZero } from '../context/NetZeroContext';
import { saveBlob } from '../lib/api';
import { formatPaise, formatTimestamp } from '../lib/format';
import { actorLabel, auditMeta, humanise, type AuditCategory } from '../lib/labels';
import type { AuditEvent, SettlementProposal } from '../lib/types';

const FILTERS: Array<{ value: 'all' | AuditCategory; label: string }> = [
  { value: 'all', label: 'All events' },
  { value: 'invoice', label: 'Invoice activity' },
  { value: 'agent', label: 'Agent activity' },
  { value: 'approval', label: 'Approvals' },
  { value: 'rejection', label: 'Rejections' },
  { value: 'settlement', label: 'Settlements' },
  { value: 'error', label: 'Errors' },
];
const PAGE = 20;

interface Row {
  ev: AuditEvent;
  meta: ReturnType<typeof auditMeta>;
  summary: string;
  actor: string;
  business: string | null;
  version: number | null;
  amount: { value: number; currency: string } | null;
  verification: string | null;
}

const AuditPage: React.FC = () => {
  const { auditEvents, proposals, executions, network, agentRuns, nameOf, activeParticipant, sessionId, notify } = useNetZero();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'all' | AuditCategory>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Row | null>(null);

  const rows = useMemo<Row[]>(() => {
    const byVersion = new Map(proposals.map((p) => [p.version, p]));
    const byId = new Map(proposals.map((p) => [p.proposal_id, p]));
    return auditEvents.map((ev) => {
      const pl = ev.payload ?? {};
      const exec = executions.find((e) => e.execution_id === ev.entity_id);
      const inv = network!.edges.find((e) => e.invoice_id === ev.entity_id);
      const mention = ev.summary.match(/\bv(\d+)\b/);
      const version =
        exec?.proposal_version ??
        (typeof pl.version === 'number' ? pl.version : typeof pl.proposal_version === 'number' ? pl.proposal_version : null) ??
        byId.get(ev.entity_id)?.version ??
        agentRuns.find((r) => r.run_id === ev.entity_id)?.proposal_version ??
        (mention ? Number(mention[1]) : null);
      const p: SettlementProposal | undefined = version ? byVersion.get(version) : undefined;
      const participant = ev.actor.startsWith('sandbox_participant:') ? ev.actor.split(':')[1] : ev.entity_type === 'business' ? ev.entity_id : null;
      const amount = exec
        ? { value: exec.total_offset, currency: exec.target_currency }
        : typeof pl.outstanding_amount === 'number'
          ? { value: pl.outstanding_amount, currency: inv?.currency ?? 'INR' }
          : ev.event_type.startsWith('PROPOSAL') && p
            ? { value: p.total_offset, currency: p.target_currency }
            : null;
      const v = exec?.verification ?? (/PROPOSAL|APPROVAL|AGENT/.test(ev.event_type) ? p?.result.verification_results : undefined);
      return {
        ev,
        meta: auditMeta(ev),
        summary: humanise(ev.summary).replace(/^Participant ([A-Z0-9]+)\b/, (_, id) => nameOf(id)).replace(/\bproposal v(\d+)/gi, 'proposal $1'),
        actor: actorLabel(ev.actor, nameOf),
        business: participant ? nameOf(participant) : inv ? `${nameOf(inv.debtor_id)} to ${nameOf(inv.creditor_id)}` : null,
        version,
        amount,
        verification: v ? `${v.passed_count} of ${v.total_checks} checks passed` : null,
      };
    });
  }, [auditEvents, proposals, executions, network, agentRuns, nameOf]);

  const scoped = useMemo(() => {
    if (activeParticipant === 'ALL') return rows;
    const name = nameOf(activeParticipant);
    return rows.filter((r) => r.business === null || r.business.includes(name));
  }, [rows, activeParticipant, nameOf]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return scoped
      .filter((r) => filter === 'all' || r.meta.category === filter)
      .filter((r) => !q || [r.ev.event_id, r.ev.entity_id, r.meta.label, r.meta.status, r.summary, r.actor, r.business ?? ''].some((v) => v.toLowerCase().includes(q)));
  }, [scoped, filter, query]);

  useEffect(() => setPage(0), [filter, query, activeParticipant, sessionId]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);

  // Deep links from a settlement open its audit record directly.
  const wanted = params.get('event');
  useEffect(() => {
    if (!wanted) return;
    const row = rows.find((r) => r.ev.entity_id === wanted || r.ev.event_id === wanted);
    if (row) setOpen(row);
    else if (rows.length) notify('That audit record is not in this workspace.', 'error');
    setParams({}, { replace: true });
  }, [wanted, rows, setParams, notify]);

  const exportCsv = () => {
    // A leading = + - @ would run as a formula in spreadsheet software.
    const cell = (v: unknown) => {
      const s = String(v ?? '');
      return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const head = ['Timestamp', 'Event ID', 'Action', 'Status', 'Business', 'Proposal version', 'Amount', 'Currency', 'Actor', 'Verification', 'Summary'];
    const lines = list.map((r) =>
      [r.ev.created_at, r.ev.event_id, r.meta.label, r.meta.status, r.business, r.version, r.amount ? (r.amount.value / 100).toFixed(2) : '', r.amount?.currency, r.actor, r.verification, r.summary].map(cell).join(',')
    );
    saveBlob(new Blob(['\ufeff', [head.map(cell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' }), `netzero-audit-${sessionId}.csv`);
    notify(`${list.length} events exported`);
  };
  const exportJson = () => {
    saveBlob(new Blob([JSON.stringify({ exported_at: new Date().toISOString(), workspace: sessionId, events: list.map((r) => r.ev) }, null, 2)], { type: 'application/json' }), `netzero-audit-${sessionId}.json`);
    notify(`${list.length} events exported`);
  };

  return (
    <>
      <PageHeader title="Audit Log" subtitle="A complete record of who did what, and what was verified.">
        <Button variant="secondary" icon={FileSpreadsheet} disabled={!list.length} onClick={exportCsv}>Export CSV</Button>
        <Button variant="secondary" icon={FileJson} disabled={!list.length} onClick={exportJson}>Export JSON</Button>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} />
          <input type="search" aria-label="Search audit log" placeholder="Search events, IDs or businesses" className="nz-input !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div role="group" aria-label="Filter by type" className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const on = filter === f.value;
            const n = f.value === 'all' ? scoped.length : scoped.filter((r) => r.meta.category === f.value).length;
            return (
              <button
                key={f.value}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(f.value)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors duration-150 ${on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line hover:bg-wash'}`}
              >
                {f.label} <span className={`num text-xs ${on ? '' : 'text-muted'}`}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="nz-panel overflow-hidden" aria-label="Events">
        {list.length === 0 ? (
          rows.length === 0 ? (
            <EmptyState icon={ScrollText} title="No events recorded yet">Activity in this workspace will appear here as it happens.</EmptyState>
          ) : (
            <EmptyState icon={SearchX} title="No events match" action={<Button size="sm" variant="secondary" onClick={() => { setFilter('all'); setQuery(''); }}>Clear filters</Button>}>
              {filter === 'error' ? 'No errors have been recorded in this workspace.' : 'Try another search or event type.'}
            </EmptyState>
          )
        ) : (
          <>
            <table className="hidden w-full table-fixed text-sm lg:table">
              <thead className="border-b border-line bg-wash text-left text-[13px] text-muted">
                <tr>
                  <th scope="col" className="w-[178px] px-5 py-2.5 font-medium">Time</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Event</th>
                  <th scope="col" className="w-[17%] px-3 py-2.5 font-medium">Business or actor</th>
                  <th scope="col" className="w-[82px] px-3 py-2.5 font-medium">Proposal</th>
                  <th scope="col" className="w-[116px] px-3 py-2.5 text-right font-medium">Amount</th>
                  <th scope="col" className="w-[164px] px-5 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(at * PAGE, at * PAGE + PAGE).map((r) => (
                  <tr key={r.ev.event_id} onClick={() => setOpen(r)} className="cursor-pointer border-b border-line align-top transition-colors last:border-0 hover:bg-wash">
                    <td className="num px-5 py-3 text-[13px] text-muted">{formatTimestamp(r.ev.created_at)}</td>
                    <td className="px-3 py-3">
                      <button type="button" className="rounded text-left font-medium hover:text-brand" onClick={(e) => { e.stopPropagation(); setOpen(r); }}>{r.meta.label}</button>
                      <span className="mt-0.5 line-clamp-1 text-[13px] text-muted">{r.summary}</span>
                    </td>
                    <td className="px-3 py-3"><span className="line-clamp-2">{r.business ?? r.actor}</span></td>
                    <td className="num px-3 py-3 text-[13px]">{r.version}</td>
                    <td className="num px-3 py-3 text-right text-[13px] font-medium">{r.amount && formatPaise(r.amount.value, r.amount.currency)}</td>
                    <td className="px-5 py-3"><Badge tone={r.meta.tone} dot>{r.meta.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-line lg:hidden">
              {list.slice(at * PAGE, at * PAGE + PAGE).map((r) => (
                <li key={r.ev.event_id}>
                  <button type="button" onClick={() => setOpen(r)} className="w-full px-4 py-3.5 text-left hover:bg-wash">
                    <span className="flex items-start justify-between gap-3">
                      <span className="text-[15px] font-medium">{r.meta.label}</span>
                      <Badge tone={r.meta.tone} dot>{r.meta.status}</Badge>
                    </span>
                    <span className="mt-1 line-clamp-2 text-sm text-[#46546a]">{r.summary}</span>
                    <span className="num mt-1.5 block text-[13px] text-muted">{formatTimestamp(r.ev.created_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-2.5 text-[13px] text-muted">
              <span><span className="num">{at * PAGE + 1}–{Math.min(list.length, (at + 1) * PAGE)}</span> of <span className="num">{list.length}</span></span>
              {pages > 1 && (
                <span className="flex items-center gap-1">
                  <IconButton icon={ChevronLeft} label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)} />
                  <span className="num px-1">{at + 1} / {pages}</span>
                  <IconButton icon={ChevronRight} label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} />
                </span>
              )}
            </div>
          </>
        )}
      </section>

      <Overlay variant="drawer" open={!!open} onClose={() => setOpen(null)} title={open?.meta.label ?? 'Event'} description={open && formatTimestamp(open.ev.created_at)}>
        {open && (
          <>
            <Badge tone={open.meta.tone} dot>{open.meta.status}</Badge>
            <p className="mt-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">{open.summary}</p>
            <Rows
              className="mt-5"
              rows={[
                ['Actor', open.actor],
                open.business !== null && ['Business', open.business],
                open.version !== null && ['Proposal version', <span className="num">{open.version}</span>],
                open.amount !== null && ['Amount', <span className="num">{formatPaise(open.amount.value, open.amount.currency)}</span>],
                open.verification !== null && ['Verification', open.verification],
              ]}
            />
            <Disclosure className="mt-5 border-t border-line pt-4" summary="Technical details">
              <Rows
                className="text-[13px]"
                rows={[
                  ['Event ID', <span className="num">{open.ev.event_id}</span>],
                  ['Event type', <span className="num">{open.ev.event_type}</span>],
                  ['Record', <span className="num">{open.ev.entity_type} {open.ev.entity_id}</span>],
                  ['Actor ID', <span className="num">{open.ev.actor}</span>],
                  ['Recorded text', open.ev.summary],
                ]}
              />
              {Object.keys(open.ev.payload ?? {}).length > 0 && (
                <pre tabIndex={0} className="num mt-3 max-h-72 overflow-auto rounded-[10px] bg-wash p-3 text-xs leading-relaxed">{JSON.stringify(open.ev.payload, null, 2)}</pre>
              )}
            </Disclosure>
          </>
        )}
      </Overlay>
    </>
  );
};

export default AuditPage;
