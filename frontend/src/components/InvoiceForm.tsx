import React from 'react';
import { Field } from './ui';
import type { Flags } from '../lib/drafts';
import type { NetworkNode, UploadedDraft } from '../lib/types';

/** The invoice fields shared by document review, manual entry and the simulator. */
export const InvoiceFields: React.FC<{
  draft: UploadedDraft;
  nodes: NetworkNode[];
  missing: Flags;
  uncertain?: Flags;
  onChange: (patch: Partial<UploadedDraft>) => void;
}> = ({ draft: d, nodes, missing, uncertain = {}, onChange }) => {
  const flag = (k: keyof Flags) =>
    missing[k] ? { flag: 'missing' as const, flagText: missing[k] } : uncertain[k] ? { flag: 'uncertain' as const, flagText: uncertain[k] } : {};
  const businesses = (
    <>
      <option value="">Choose a business</option>
      {nodes.map((n) => (
        <option key={n.business_id} value={n.business_id}>
          {n.business_name} ({n.business_id})
        </option>
      ))}
    </>
  );
  return (
    <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
      <Field label="Invoice number" className="sm:col-span-2" {...flag('invoice_number')}>
        <input className="nz-input num" value={d.invoice_number} maxLength={64} autoComplete="off" onChange={(e) => onChange({ invoice_number: e.target.value })} />
      </Field>
      <Field label="Debtor (owes)" {...flag('debtor_id')}>
        <select className="nz-input" value={d.debtor_id} onChange={(e) => onChange({ debtor_id: e.target.value })}>
          {businesses}
        </select>
      </Field>
      <Field label="Creditor (is owed)" {...flag('creditor_id')}>
        <select className="nz-input" value={d.creditor_id} onChange={(e) => onChange({ creditor_id: e.target.value })}>
          {businesses}
        </select>
      </Field>
      <Field label="Amount" {...flag('original_amount_major')}>
        <input
          className="nz-input num"
          inputMode="decimal"
          autoComplete="off"
          value={d.original_amount_major}
          onChange={(e) => {
            const v = e.target.value.replace(/[,\s₹]/g, '');
            onChange({ original_amount_major: v, outstanding_amount_major: v });
          }}
        />
      </Field>
      <Field label="Currency">
        <select className="nz-input" value={d.currency} onChange={(e) => onChange({ currency: e.target.value })}>
          {['INR', 'USD', 'EUR', 'GBP'].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </Field>
      <Field label="Invoice date" {...flag('invoice_date')}>
        <input type="date" className="nz-input num" value={d.invoice_date} onChange={(e) => onChange({ invoice_date: e.target.value })} />
      </Field>
      <Field label="Due date" {...flag('due_date')}>
        <input type="date" className="nz-input num" value={d.due_date} onChange={(e) => onChange({ due_date: e.target.value })} />
      </Field>
      <Field label="Verification status" className="sm:col-span-2" hint="Only verified invoices can be included in a settlement.">
        <select className="nz-input" value={d.verification_status} onChange={(e) => onChange({ verification_status: e.target.value })}>
          <option value="pending">Pending verification</option>
          <option value="verified">Verified</option>
        </select>
      </Field>
    </div>
  );
};

export const blankDraft = (): UploadedDraft => ({
  invoice_number: '',
  debtor_id: '',
  creditor_id: '',
  original_amount_major: '',
  outstanding_amount_major: '',
  invoice_date: new Date().toISOString().slice(0, 10),
  due_date: '',
  currency: 'INR',
  verification_status: 'pending',
  eligibility_status: 'eligible',
  dispute_status: 'none',
  notes: '',
});
