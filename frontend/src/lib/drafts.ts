/** Works out which extracted fields a person must fill in or double-check before import. */
import type { NetworkEdge, NetworkNode, UploadResponse, UploadedDraft } from './types';

export type FieldKey = 'invoice_number' | 'debtor_id' | 'creditor_id' | 'original_amount_major' | 'invoice_date' | 'due_date';
export type Flags = Partial<Record<FieldKey, string>>;

export interface ReviewDraft {
  key: number;
  draft: UploadedDraft;
  /** Fields the parser guessed. Cleared once the person edits them. */
  uncertain: Flags;
  include: boolean;
  error?: string;
}

/** The parser returns no text at all when a scan or image could not be read. */
export const extractionFailed = (r: UploadResponse) => r.file_type !== 'csv' && !r.raw_preview.trim();

/**
 * The API leaves anything it could not find empty. This flags values that were read without a clear label,
 * and matches printed company names to businesses in the ledger.
 */
export function prepareDrafts(r: UploadResponse, nodes: NetworkNode[]): ReviewDraft[] {
  const known = new Set(nodes.map((n) => n.business_id));
  const text = r.raw_preview;
  const failed = extractionFailed(r);
  const truncated = text.length >= 790;

  return r.drafts.map((source, key) => {
    const draft = { ...source };
    const uncertain: Flags = {};

    if (r.file_type !== 'csv') {
      const guess = (field: FieldKey, note: string) => {
        if (failed || !truncated) draft[field] = '';
        else uncertain[field] = note;
      };
      if (!/(debtor|buyer|bill\s*to|from\s*id|payer)/i.test(text)) guess('debtor_id', 'Not found in the document');
      if (!/(creditor|seller|vendor|pay\s*to|payee)/i.test(text)) guess('creditor_id', 'Not found in the document');
      const dates = text.match(/\b20\d{2}-\d{2}-\d{2}\b/g)?.length ?? 0;
      if (dates < 1) guess('invoice_date', 'Date not found');
      if (dates < 2) guess('due_date', 'Date not found');
      if (draft.original_amount_major && !/(total|amount|due|balance)/i.test(text)) {
        uncertain.original_amount_major = 'No amount label found, please check';
      }
    }

    for (const f of ['debtor_id', 'creditor_id'] as const) {
      const id = draft[f].trim().toUpperCase();
      if (!id) continue;
      if (known.has(id)) {
        draft[f] = id;
        continue;
      }
      // Documents often print the company name where the parser expects an ID.
      const matches = nodes.filter((n) => n.business_name.toUpperCase().split(/\s+/)[0] === id);
      if (matches.length === 1) {
        draft[f] = matches[0].business_id;
        uncertain[f] = `Matched from “${id}”, please check`;
      } else {
        draft[f] = '';
      }
    }
    return { key, draft, uncertain, include: true };
  });
}

const validAmount = (v: string) => /^\d+(\.\d{1,2})?$/.test(v.trim()) && Number(v) > 0;
const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** Fields that block import, each with the reason shown next to it. */
export function missingFields(d: UploadedDraft): Flags {
  const out: Flags = {};
  if (!d.invoice_number.trim()) out.invoice_number = 'Enter the invoice number';
  if (!d.debtor_id) out.debtor_id = 'Choose who owes this invoice';
  if (!d.creditor_id) out.creditor_id = 'Choose who is owed';
  if (d.debtor_id && d.debtor_id === d.creditor_id) out.creditor_id = 'Must be a different business';
  if (!validAmount(d.original_amount_major)) out.original_amount_major = d.original_amount_major ? 'Enter a valid amount' : 'Enter the amount';
  if (!validDate(d.invoice_date)) out.invoice_date = 'Enter the invoice date';
  if (!validDate(d.due_date)) out.due_date = 'Enter the due date';
  else if (validDate(d.invoice_date) && d.due_date < d.invoice_date) out.due_date = 'Due date is before the invoice date';
  return out;
}

const toMinor = (v: string) => Math.round(Number(v) * 100);

export function duplicateOf(d: UploadedDraft, invoices: NetworkEdge[]): { exact: boolean; invoice: NetworkEdge } | null {
  const pair = invoices.filter((i) => i.debtor_id === d.debtor_id && i.creditor_id === d.creditor_id && i.currency === d.currency && i.original_amount === toMinor(d.original_amount_major));
  const number = d.invoice_number.trim().toUpperCase();
  const exact = pair.find((i) => i.invoice_number.toUpperCase() === number);
  if (exact) return { exact: true, invoice: exact };
  const similar = pair.find((i) => i.invoice_date === d.invoice_date) ?? invoices.find((i) => i.invoice_number.toUpperCase() === number);
  return similar ? { exact: false, invoice: similar } : null;
}

/** Invoices already in the ledger that look like copies of one another. */
export function possibleDuplicates(invoices: NetworkEdge[]): Set<string> {
  const groups = new Map<string, string[]>();
  for (const i of invoices) {
    const k = [i.debtor_id, i.creditor_id, i.original_amount, i.currency, i.invoice_date].join('|');
    groups.set(k, [...(groups.get(k) ?? []), i.invoice_id]);
  }
  return new Set([...groups.values()].filter((g) => g.length > 1).flat());
}
