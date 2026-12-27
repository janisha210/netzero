import React, { useEffect, useRef, useState } from 'react';
import { Button, Field, Notice, Overlay, Rows } from './ui';
import { useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { formatPaise } from '../lib/format';
import type { CompanyOffsetRow, SettlementProposal } from '../lib/types';

export type DecisionKind = 'approve' | 'reject' | 'limit' | 'exclude' | 'withdraw';

const COPY: Record<DecisionKind, { title: (n: string) => string; action: string; tone: 'success' | 'primary' | 'danger'; body: string }> = {
  approve: {
    title: (n) => `Approve for ${n}`,
    action: 'Approve proposal',
    tone: 'success',
    body: 'Approval records agreement to these offsets. Nothing is executed until every participant has approved and the settlement is confirmed separately.',
  },
  reject: {
    title: (n) => `Reject for ${n}`,
    action: 'Reject and replan',
    tone: 'danger',
    body: 'This proposal becomes invalid. The business is left out and the settlement is recalculated for everyone else, who will need to approve again.',
  },
  limit: {
    title: (n) => `Limit settlement for ${n}`,
    action: 'Apply limit and replan',
    tone: 'primary',
    body: 'Set the most this business is willing to offset. The settlement is recalculated within that limit and everyone will need to approve again.',
  },
  exclude: {
    title: (n) => `Exclude invoices for ${n}`,
    action: 'Exclude and replan',
    tone: 'primary',
    body: 'Selected invoices are left out. The settlement is recalculated without them and everyone will need to approve again.',
  },
  withdraw: {
    title: (n) => `Withdraw ${n}`,
    action: 'Withdraw and replan',
    tone: 'danger',
    body: 'This business leaves the settlement round. Its invoices stay outstanding and are paid as normal. The settlement is recalculated for everyone else.',
  },
};

export const DecisionDialog: React.FC<{
  request: { kind: DecisionKind; company: CompanyOffsetRow } | null;
  proposal: SettlementProposal;
  onClose: () => void;
  onReplanned: () => void;
}> = ({ request, proposal, onClose, onReplanned }) => {
  const { sessionId, refreshAll, notify, nameOf } = useNetZero();
  const [comment, setComment] = useState('');
  const [limit, setLimit] = useState('');
  const [excluded, setExcluded] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef(request);
  if (request) last.current = request;
  const r = request ?? last.current;

  useEffect(() => {
    if (!request) return;
    setComment('');
    setLimit('');
    setExcluded([]);
    setError(null);
  }, [request]);

  if (!r) return null;
  const c = r.company;
  const ccy = proposal.target_currency;
  const copy = COPY[r.kind];
  const most = Math.max(c.outgoing_offset, c.incoming_offset);
  const limitMinor = /^\d+(\.\d{1,2})?$/.test(limit) ? Math.round(Number(limit) * 100) : NaN;
  const limitError = !limit ? undefined : Number.isNaN(limitMinor) || limitMinor <= 0 ? 'Enter an amount greater than zero' : limitMinor >= most ? `Enter less than ${formatPaise(most, ccy)}, the amount already proposed` : undefined;
  const invoices = proposal.result.invoice_level_offsets.filter((i) => i.offset_amount > 0 && (i.debtor_id === c.business_id || i.creditor_id === c.business_id));
  const ready = r.kind === 'limit' ? !!limit && !limitError : r.kind === 'exclude' ? excluded.length > 0 : true;

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.submitApproval(sessionId, proposal.version, {
        business_id: c.business_id,
        decision: r.kind === 'approve' ? 'approved' : r.kind === 'reject' ? 'rejected' : r.kind === 'withdraw' ? 'withdrawn' : 'approved_partial',
        approved_cap_major: r.kind === 'limit' ? limit : undefined,
        excluded_invoice_ids: r.kind === 'exclude' ? excluded : undefined,
        comment: comment.trim() || undefined,
      });
      await refreshAll();
      onClose();
      if (res.replanned) onReplanned();
      else notify(r.kind === 'approve' ? `${c.business_name} approved proposal ${proposal.version}` : 'Decision recorded');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The decision could not be recorded.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Overlay
      open={!!request}
      onClose={onClose}
      title={copy.title(c.business_name)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant={copy.tone} loading={saving} disabled={!ready} onClick={() => void submit()}>{copy.action}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Notice>{error}</Notice>}
        <p className="text-sm leading-relaxed text-[#46546a]">{copy.body}</p>
        {r.kind === 'approve' && (
          <Rows
            rows={[
              ['Payables offset', <span className="num">{formatPaise(c.outgoing_offset, ccy)}</span>],
              ['Receivables offset', <span className="num">{formatPaise(c.incoming_offset, ccy)}</span>],
              ['Left to pay', <span className="num">{formatPaise(c.outgoing_after, ccy)}</span>],
              ['Left to receive', <span className="num">{formatPaise(c.incoming_after, ccy)}</span>],
              ['Net position', c.net_position_delta === 0 ? 'Unchanged' : <span className="num">{formatPaise(c.net_position_delta, ccy)}</span>],
            ]}
          />
        )}
        {r.kind === 'limit' && (
          <Field label="Maximum amount to offset (₹)" flag={limitError ? 'missing' : undefined} flagText={limitError} hint={`Currently proposed: ${formatPaise(most, ccy)}`}>
            <input data-autofocus className="nz-input num" inputMode="decimal" autoComplete="off" value={limit} onChange={(e) => setLimit(e.target.value.replace(/[,\s₹]/g, ''))} />
          </Field>
        )}
        {r.kind === 'exclude' && (
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium">Invoices in this proposal</legend>
            <ul className="divide-y divide-line rounded-control border border-line">
              {invoices.map((i) => (
                <li key={i.invoice_id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3.5 py-3 text-sm hover:bg-wash">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand"
                      checked={excluded.includes(i.invoice_id)}
                      onChange={(e) => setExcluded((l) => (e.target.checked ? [...l, i.invoice_id] : l.filter((x) => x !== i.invoice_id)))}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="num block text-[13px] font-medium">{i.invoice_number}</span>
                      <span className="block truncate text-[13px] text-muted">{nameOf(i.debtor_id)} owes {nameOf(i.creditor_id)}</span>
                    </span>
                    <span className="num text-[13px]">{formatPaise(i.outstanding_before, i.currency)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Field label={r.kind === 'approve' ? 'Comment (optional)' : 'Reason (optional)'} hint={r.kind === 'approve' ? undefined : 'Shown to other participants and kept in the audit log.'}>
          <textarea rows={2} maxLength={300} className="nz-input !h-auto py-2.5" value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
    </Overlay>
  );
};
