import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, ArrowRight, ArrowUp, ChevronLeft, ChevronRight, Copy, FileSpreadsheet, FileText, Image as ImageIcon, Plus, ReceiptText, Search, SearchX, Upload, X } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { DocumentReview } from '../components/DocumentReview';
import { InvoiceFields, blankDraft } from '../components/InvoiceForm';
import { Badge, Button, EmptyState, IconButton, MetricStrip, Notice, Overlay, PageHeader, Rows } from '../components/ui';
import { useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { duplicateOf, extractionFailed, missingFields, possibleDuplicates } from '../lib/drafts';
import { formatDate, formatPaise, formatTimestamp } from '../lib/format';
import { reasonLabels, titleCase, type Tone } from '../lib/labels';
import type { NetworkEdge, UploadResponse } from '../lib/types';

type StatusKey = 'verified' | 'pending' | 'disputed' | 'restricted' | 'settled';
const STATUS: Record<StatusKey, { label: string; tone: Tone }> = {
  verified: { label: 'Verified', tone: 'green' },
  pending: { label: 'Pending verification', tone: 'amber' },
  disputed: { label: 'Disputed', tone: 'red' },
  restricted: { label: 'Restricted', tone: 'amber' },
  settled: { label: 'Settled', tone: 'neutral' },
};
const statusOf = (e: NetworkEdge): StatusKey =>
  e.outstanding_amount <= 0
    ? 'settled'
    : e.dispute_status !== 'none' && e.dispute_status !== 'resolved'
      ? 'disputed'
      : e.verification_status !== 'verified'
        ? 'pending'
        : e.eligible
          ? 'verified'
          : 'restricted';

type SortKey = 'invoice_number' | 'debtor_id' | 'outstanding_amount' | 'due_date';
const PAGE = 10;

interface UploadItem {
  id: number;
  file: File;
  state: 'uploading' | 'reading' | 'review' | 'done' | 'error';
  progress: number;
  response?: UploadResponse;
  message?: string;
}
let uploadSeq = 0;

const InvoicesPage: React.FC = () => {
  const { network, sessionId, activeParticipant, nameOf, notify, refreshAll } = useNetZero();
  const edges = network!.edges;
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | StatusKey>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'due_date', dir: 1 });
  const [page, setPage] = useState(0);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [reviewId, setReviewId] = useState<number | null>(null);

  const duplicates = useMemo(() => possibleDuplicates(edges), [edges]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return edges
      .filter((e) => activeParticipant === 'ALL' || e.debtor_id === activeParticipant || e.creditor_id === activeParticipant)
      .filter((e) => status === 'all' || statusOf(e) === status)
      .filter((e) => !q || [e.invoice_number, nameOf(e.debtor_id), nameOf(e.creditor_id), e.debtor_id, e.creditor_id].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = sort.key === 'debtor_id' ? nameOf(a.debtor_id) : a[sort.key];
        const y = sort.key === 'debtor_id' ? nameOf(b.debtor_id) : b[sort.key];
        return (typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
      });
  }, [edges, query, status, sort, activeParticipant, nameOf]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, at * PAGE + PAGE);
  useEffect(() => setPage(0), [query, status, activeParticipant, sessionId]);

  const patchUpload = (id: number, p: Partial<UploadItem>) => setUploads((l) => l.map((u) => (u.id === id ? { ...u, ...p } : u)));
  const accept = (files: File[]) => {
    files.forEach((file) => {
      const id = (uploadSeq += 1);
      setUploads((l) => [...l, { id, file, state: 'uploading', progress: 0 }]);
      api
        .uploadInvoice(sessionId, file, (f) => patchUpload(id, f >= 1 ? { progress: 1, state: 'reading' } : { progress: f }))
        .then((response) => {
          patchUpload(id, { state: 'review', response });
          if (files.length === 1) setReviewId(id);
          void refreshAll();
        })
        .catch((err: Error) => patchUpload(id, { state: 'error', message: err.message }));
    });
  };
  useEffect(() => {
    setUploads([]);
    setReviewId(null);
    setDetailId(null);
  }, [sessionId]);

  const ccy = network!.optimization.target_currency;
  const other = edges.filter((e) => e.currency !== ccy && e.outstanding_amount > 0);
  const count = (k: StatusKey) => edges.filter((e) => statusOf(e) === k).length;
  const detail = edges.find((e) => e.invoice_id === detailId) ?? null;
  const toggleSort = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }));

  const th = (key: SortKey, label: string, right = false) => (
    <th scope="col" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={`px-4 py-2.5 font-medium ${right ? 'text-right' : 'text-left'}`}>
      <button type="button" onClick={() => toggleSort(key)} className={`inline-flex items-center gap-1 rounded hover:text-ink ${sort.key === key ? 'text-ink' : ''}`}>
        {label}
        {sort.key === key ? sort.dir === 1 ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <span className="size-3" />}
      </button>
    </th>
  );

  return (
    <>
      <PageHeader title="Invoices" subtitle="Upload documents, check the extracted details and manage what can be settled.">
        <Button variant="secondary" icon={Plus} onClick={() => setManual(true)}>
          Enter manually
        </Button>
      </PageHeader>

      <MetricStrip
        metrics={[
          { label: 'Total invoices', value: <AnimatedNumber value={edges.length} format="integer" /> },
          { label: 'Verified', value: <AnimatedNumber value={edges.filter((e) => e.verification_status === 'verified').length} format="integer" /> },
          { label: 'Pending verification', value: <AnimatedNumber value={count('pending')} format="integer" />, tone: count('pending') ? 'warn' : 'ink' },
          { label: 'Disputed', value: <AnimatedNumber value={count('disputed')} format="integer" />, tone: count('disputed') ? 'risk' : 'ink' },
          {
            label: 'Total outstanding',
            value: <AnimatedNumber value={edges.filter((e) => e.currency === ccy).reduce((s, e) => s + e.outstanding_amount, 0)} currency={ccy} />,
            note: other.length ? `plus ${other.length} in other currencies` : undefined,
          },
        ]}
      />

      <Dropzone onFiles={accept} />
      <AnimatePresence initial={false}>
        {uploads.map((u) => (
          <motion.div key={u.id} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
            <UploadRow item={u} onReview={() => setReviewId(u.id)} onRemove={() => setUploads((l) => l.filter((x) => x.id !== u.id))} />
          </motion.div>
        ))}
      </AnimatePresence>

      <section className="nz-panel mt-5 overflow-hidden" aria-label="Invoice ledger">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} />
            <input type="search" aria-label="Search invoices" placeholder="Search number or business" className="nz-input !pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <select aria-label="Filter by status" className="nz-input !w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">All statuses</option>
            {(Object.keys(STATUS) as StatusKey[]).map((k) => (
              <option key={k} value={k}>
                {STATUS[k].label} ({count(k)})
              </option>
            ))}
          </select>
          {duplicates.size > 0 && (
            <Badge tone="amber">
              <Copy className="size-3" /> {duplicates.size} possible duplicates
            </Badge>
          )}
        </div>

        {rows.length === 0 ? (
          edges.length === 0 ? (
            <EmptyState icon={ReceiptText} title="No invoices yet">Upload a document above or enter one manually.</EmptyState>
          ) : (
            <EmptyState
              icon={SearchX}
              title="No invoices match"
              action={
                <Button variant="secondary" size="sm" onClick={() => { setQuery(''); setStatus('all'); }}>
                  Clear filters
                </Button>
              }
            >
              Try a different search, status or business perspective.
            </EmptyState>
          )
        ) : (
          <>
            <table className="hidden w-full text-sm md:table">
              <thead className="border-b border-line bg-wash text-[13px] text-muted">
                <tr>
                  {th('invoice_number', 'Invoice')}
                  {th('debtor_id', 'Owed by and to')}
                  {th('outstanding_amount', 'Outstanding', true)}
                  {th('due_date', 'Due')}
                  <th scope="col" className="px-4 py-2.5 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => {
                  const s = STATUS[statusOf(e)];
                  return (
                    <tr key={e.invoice_id} onClick={() => setDetailId(e.invoice_id)} className="cursor-pointer border-b border-line transition-colors last:border-0 hover:bg-wash">
                      <td className="px-4 py-3">
                        <button type="button" className="num rounded text-[13px] font-medium hover:text-brand" onClick={(ev) => { ev.stopPropagation(); setDetailId(e.invoice_id); }}>
                          {e.invoice_number}
                        </button>
                      </td>
                      <td className="max-w-0 px-4 py-3 md:w-[42%]">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate">{nameOf(e.debtor_id)}</span>
                          <ArrowRight className="size-3.5 shrink-0 text-[#94a3b8]" aria-label="owes" />
                          <span className="truncate">{nameOf(e.creditor_id)}</span>
                        </span>
                      </td>
                      <td className="num whitespace-nowrap px-4 py-3 text-right font-medium">{formatPaise(e.outstanding_amount, e.currency)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-muted">{formatDate(e.due_date)}</td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-1.5">
                          <Badge tone={s.tone} dot>{s.label}</Badge>
                          {duplicates.has(e.invoice_id) && <Copy className="size-3.5 text-warn-ink" aria-label="Possible duplicate" />}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <ul className="divide-y divide-line md:hidden">
              {shown.map((e) => {
                const s = STATUS[statusOf(e)];
                return (
                  <li key={e.invoice_id}>
                    <button type="button" onClick={() => setDetailId(e.invoice_id)} className="w-full px-4 py-3.5 text-left hover:bg-wash">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="num truncate text-[13px] font-medium">{e.invoice_number}</span>
                        <span className="num shrink-0 text-[15px] font-semibold">{formatPaise(e.outstanding_amount, e.currency)}</span>
                      </span>
                      <span className="mt-1 block truncate text-sm">{nameOf(e.debtor_id)} owes {nameOf(e.creditor_id)}</span>
                      <span className="mt-2 flex items-center justify-between gap-2 text-[13px] text-muted">
                        <Badge tone={s.tone} dot>{s.label}</Badge>
                        Due {formatDate(e.due_date)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[13px] text-muted">
              <span>
                <span className="num">{at * PAGE + 1}–{Math.min(rows.length, (at + 1) * PAGE)}</span> of <span className="num">{rows.length}</span>
              </span>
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

      {uploads.map(
        (u) =>
          u.response &&
          u.state === 'review' && (
            <DocumentReview
              key={u.id}
              open={reviewId === u.id}
              file={u.file}
              response={u.response}
              onClose={() => setReviewId(null)}
              onDone={(n) => {
                setReviewId(null);
                patchUpload(u.id, { state: 'done', message: `${n} ${n === 1 ? 'invoice' : 'invoices'} added to the ledger` });
                notify(`${n} ${n === 1 ? 'invoice' : 'invoices'} added to the ledger`);
              }}
            />
          )
      )}
      <ManualEntry open={manual} onClose={() => setManual(false)} />
      <InvoiceDrawer invoice={detail} duplicate={detail ? duplicates.has(detail.invoice_id) : false} onClose={() => setDetailId(null)} />
    </>
  );
};

/* ---------- Upload ---------- */

const Dropzone: React.FC<{ onFiles: (f: File[]) => void }> = ({ onFiles }) => {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
      className={`mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-panel border border-dashed px-5 py-5 transition-colors duration-150 ${over ? 'border-brand bg-brand-soft' : 'border-line-strong bg-wash'}`}
    >
      <Upload className="size-5 shrink-0 text-brand" strokeWidth={1.75} />
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[15px] font-medium">{over ? 'Drop to upload' : 'Drop invoices here'}</p>
        <p className="mt-0.5 text-[13px] text-muted">PDF, PNG, JPG, WebP, CSV or TXT. You review every detail before it reaches the ledger.</p>
      </div>
      <Button onClick={() => input.current?.click()}>Choose files</Button>
      <input
        ref={input}
        type="file"
        multiple
        aria-label="Choose invoice files"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </div>
  );
};

const UploadRow: React.FC<{ item: UploadItem; onReview: () => void; onRemove: () => void }> = ({ item: u, onReview, onRemove }) => {
  const Icon = /\.csv$/i.test(u.file.name) ? FileSpreadsheet : /\.(png|jpe?g|webp)$/i.test(u.file.name) ? ImageIcon : FileText;
  const n = u.response?.drafts.length ?? 0;
  const text = {
    uploading: `Uploading, ${Math.round(u.progress * 100)}%`,
    reading: 'Reading document',
    review: u.response && extractionFailed(u.response) ? 'No text could be read. Enter the details by hand.' : n ? `${n} ${n === 1 ? 'invoice' : 'invoices'} waiting for your review` : 'No invoices found in this file',
    done: u.message,
    error: u.message,
  }[u.state];
  const busy = u.state === 'uploading' || u.state === 'reading';
  return (
    <div className="nz-panel mt-2 px-4 py-3">
      <div className="flex items-center gap-3">
        <Icon className="size-[18px] shrink-0 text-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{u.file.name}</p>
          <p role="status" className={`text-[13px] ${u.state === 'error' ? 'text-risk-ink' : u.state === 'done' ? 'text-positive-ink' : 'text-muted'}`}>{text}</p>
        </div>
        {u.state === 'review' && <Button size="sm" onClick={onReview}>Review</Button>}
        {!busy && <IconButton icon={X} label={u.state === 'review' ? 'Discard without adding' : 'Dismiss'} onClick={onRemove} />}
      </div>
      {busy && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-[#e8edf5]" role="progressbar" aria-label={text} aria-valuenow={u.state === 'uploading' ? Math.round(u.progress * 100) : undefined}>
          {u.state === 'uploading' ? (
            <div className="h-full rounded-full bg-brand transition-[width] duration-150" style={{ width: `${u.progress * 100}%` }} />
          ) : (
            <div className="nz-indeterminate h-full w-1/3 rounded-full bg-brand" />
          )}
        </div>
      )}
    </div>
  );
};

/* ---------- Manual entry ---------- */

const ManualEntry: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { network, sessionId, refreshAll, notify } = useNetZero();
  const [draft, setDraft] = useState(blankDraft);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = missingFields(draft);
  const dup = duplicateOf(draft, network!.edges);

  useEffect(() => {
    if (!open) return;
    setDraft(blankDraft());
    setTried(false);
    setError(null);
  }, [open]);

  const save = async () => {
    setTried(true);
    if (Object.keys(missing).length || dup?.exact) return;
    setSaving(true);
    setError(null);
    try {
      await api.createInvoice(sessionId, { ...draft });
      await refreshAll();
      notify(`Invoice ${draft.invoice_number.trim()} added to the ledger`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The invoice could not be added.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      title="Enter an invoice"
      width="560px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={saving} onClick={() => void save()}>Add invoice</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Notice>{error}</Notice>}
        {dup && (
          <Notice tone={dup.exact ? 'red' : 'amber'}>
            {dup.exact ? 'This invoice is already in the ledger.' : `This looks similar to invoice ${dup.invoice.invoice_number}.`}
          </Notice>
        )}
        <InvoiceFields draft={draft} nodes={network!.nodes} missing={tried ? missing : {}} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} />
      </div>
    </Overlay>
  );
};

/* ---------- Details ---------- */

const InvoiceDrawer: React.FC<{ invoice: NetworkEdge | null; duplicate: boolean; onClose: () => void }> = ({ invoice, duplicate, onClose }) => {
  const { sessionId, refreshAll, notify, nameOf } = useNetZero();
  const [busy, setBusy] = useState<string | null>(null);
  // Keeps content on screen during the closing animation.
  const last = useRef<NetworkEdge | null>(null);
  if (invoice) last.current = invoice;
  const e = invoice ?? last.current;
  if (!e) return null;
  const st = statusOf(e);
  const excluded = e.exclusion_reasons.includes('excluded_by_restriction');

  const act = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key);
    try {
      await fn();
      await refreshAll();
      notify(message);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The change could not be saved.', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Overlay
      variant="drawer"
      open={!!invoice}
      onClose={onClose}
      title={e.invoice_number}
      description={`${nameOf(e.debtor_id)} owes ${nameOf(e.creditor_id)}`}
      footer={
        st === 'settled' ? undefined : (
          <>
            {e.verification_status !== 'verified' && (
              <Button loading={busy === 'verify'} disabled={!!busy} onClick={() => void act('verify', () => api.updateInvoice(sessionId, e.invoice_id, { verification_status: 'verified' }), `Invoice ${e.invoice_number} verified`)}>
                Mark as verified
              </Button>
            )}
            {st === 'disputed' || excluded ? (
              <Button variant="secondary" loading={busy === 'clear'} disabled={!!busy} onClick={() => void act('clear', () => api.simulatorMutate(sessionId, { action: 'clear_dispute', target_id: e.invoice_id }), `Invoice ${e.invoice_number} is available again`)}>
                {st === 'disputed' ? 'Clear dispute' : 'Include invoice again'}
              </Button>
            ) : (
              <Button variant="quietDanger" loading={busy === 'dispute'} disabled={!!busy} onClick={() => void act('dispute', () => api.simulatorMutate(sessionId, { action: 'dispute_invoice', target_id: e.invoice_id, reason: 'Disputed from the invoice ledger' }), `Invoice ${e.invoice_number} is now under dispute`)}>
                Mark as disputed
              </Button>
            )}
          </>
        )
      }
    >
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={STATUS[st].tone} dot>{STATUS[st].label}</Badge>
        {reasonLabels(e.exclusion_reasons)
          .filter((r) => !['Under dispute', 'Pending verification', 'Already settled'].includes(r))
          .map((r) => <Badge key={r} tone="amber">{r}</Badge>)}
      </div>
      {duplicate && (
        <Notice tone="amber" icon={Copy} className="mt-4">
          Another invoice has the same businesses, amount and date. Check that this is not a copy.
        </Notice>
      )}
      <Rows
        className="mt-4"
        rows={[
          ['Outstanding', <span className="num">{formatPaise(e.outstanding_amount, e.currency)}</span>],
          ['Original amount', <span className="num">{formatPaise(e.original_amount, e.currency)}</span>],
          ['Can be offset now', <span className="num text-positive-ink">{formatPaise(e.offset_amount, e.currency)}</span>],
          ['Invoice date', formatDate(e.invoice_date)],
          ['Due date', formatDate(e.due_date)],
          ['Verification', titleCase(e.verification_status)],
          ['Source', e.source_type === 'manual' ? 'Entered manually' : e.source_type.length <= 4 ? `${e.source_type.toUpperCase()} upload` : titleCase(e.source_type)],
          ['Last updated', formatTimestamp(e.updated_at)],
        ]}
      />
      {e.notes && (
        <>
          <h3 className="mt-5 text-[13px] font-medium text-muted">Notes</h3>
          <p className="mt-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{e.notes}</p>
        </>
      )}
      <p className="mt-6 text-[13px] leading-relaxed text-muted">Changing an invoice closes any open settlement proposal, because its totals would no longer be current.</p>
    </Overlay>
  );
};

export default InvoicesPage;
