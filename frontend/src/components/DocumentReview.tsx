import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, FileWarning, ShieldAlert } from 'lucide-react';
import { InvoiceFields } from './InvoiceForm';
import { Badge, Button, IconButton, Notice, Overlay } from './ui';
import { useNetZero } from '../context/NetZeroContext';
import { api } from '../lib/api';
import { duplicateOf, extractionFailed, missingFields, prepareDrafts, type FieldKey, type ReviewDraft } from '../lib/drafts';
import type { UploadResponse, UploadedDraft } from '../lib/types';

export const DocumentReview: React.FC<{ open: boolean; file: File; response: UploadResponse; onClose: () => void; onDone: (created: number) => void }> = ({
  open,
  file,
  response,
  onClose,
  onDone,
}) => {
  const { network, sessionId, refreshAll } = useNetZero();
  const nodes = network?.nodes ?? [];
  const edges = network?.edges ?? [];
  const [items, setItems] = useState<ReviewDraft[]>(() => prepareDrafts(response, nodes));
  const [at, setAt] = useState(0);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [consumed, setConsumed] = useState(false);

  const current = items[Math.min(at, items.length - 1)];
  const failed = extractionFailed(response);
  const included = items.filter((i) => i.include);
  const blocked = included.filter((i) => Object.keys(missingFields(i.draft)).length > 0 || duplicateOf(i.draft, edges)?.exact);
  const dup = current ? duplicateOf(current.draft, edges) : null;
  // The missing-OCR message is replaced by a clearer notice below.
  const suspicious = response.warnings.some((w) => /instruction-like/i.test(w));
  const warnings = response.warnings.filter((w) => !/Tesseract|Could not automatically detect|could not be unambiguously|instruction-like|untrusted data/i.test(w));

  const patch = (key: number, change: Partial<UploadedDraft>) => {
    setChecked(false);
    setItems((list) =>
      list.map((i) => {
        if (i.key !== key) return i;
        const uncertain = { ...i.uncertain };
        (Object.keys(change) as FieldKey[]).forEach((k) => delete uncertain[k]);
        return { ...i, uncertain, error: undefined, draft: { ...i.draft, ...change } };
      })
    );
  };

  const confirm = async () => {
    setSaving(true);
    setError(null);
    try {
      let created = 0;
      const failures = new Map<number, string>();
      if (!consumed) {
        const res = await api.confirmUpload(sessionId, response.doc_id, included.map((i) => i.draft));
        created = res.created.length;
        res.errors.forEach((e) => failures.set(included[e.index].key, e.error));
        if (created) setConsumed(true);
      } else {
        // The document is already confirmed, so corrected rows are added individually.
        for (const i of included) {
          try {
            await api.createInvoice(sessionId, { ...i.draft });
            created += 1;
          } catch (err) {
            failures.set(i.key, err instanceof Error ? err.message : 'Could not be added');
          }
        }
      }
      await refreshAll();
      if (failures.size === 0) {
        onDone(created);
        return;
      }
      const left = items.filter((i) => failures.has(i.key)).map((i) => ({ ...i, error: failures.get(i.key) }));
      setItems(left);
      setAt(0);
      setChecked(false);
      setError(`${created ? `${created} added. ` : ''}${left.length} could not be added. Correct ${left.length === 1 ? 'it' : 'them'} and try again.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The invoices could not be added.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Overlay
      open={open}
      onClose={onClose}
      width="1080px"
      title="Review extracted details"
      description={<span className="[overflow-wrap:anywhere]">{response.filename}</span>}
      footer={
        current && (
          <>
            <label className="mr-auto flex min-h-10 cursor-pointer items-center gap-2.5 text-sm">
              <input type="checkbox" className="size-4 accent-brand" checked={checked} disabled={blocked.length > 0 || included.length === 0} onChange={(e) => setChecked(e.target.checked)} />
              I have checked these details against the document
            </label>
            <Button variant="secondary" onClick={onClose}>
              Review later
            </Button>
            <Button loading={saving} disabled={!checked || blocked.length > 0 || included.length === 0} onClick={() => void confirm()}>
              Add {included.length === 1 ? 'invoice' : `${included.length} invoices`} to ledger
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <DocumentPreview file={file} type={response.file_type} />
        <div className="min-w-0 space-y-4">
          {error && <Notice>{error}</Notice>}
          {failed && (
            <Notice tone="amber" icon={FileWarning}>
              No text could be read from this document. {response.warnings.some((w) => /Tesseract/.test(w)) ? 'Text recognition for images is not installed on this server. ' : ''}
              Enter the details yourself from the preview.
            </Notice>
          )}
          {suspicious && (
            <Notice tone="amber" icon={ShieldAlert}>
              This document contains text written as instructions to an automated system. It was ignored. Only the invoice fields were read.
            </Notice>
          )}
          {warnings.length > 0 && (
            <Notice tone="amber" icon={ShieldAlert}>
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </Notice>
          )}
          {!current ? (
            <Notice tone="amber">No invoice rows could be read from this file.</Notice>
          ) : (
            <>
              {items.length > 1 && (
                <div className="flex items-center justify-between gap-3 rounded-control bg-wash px-2 py-1.5">
                  <IconButton icon={ChevronLeft} label="Previous invoice" disabled={at === 0} onClick={() => setAt((i) => i - 1)} />
                  <label className="flex items-center gap-2.5 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-brand"
                      checked={current.include}
                      onChange={(e) => {
                        setChecked(false);
                        setItems((l) => l.map((i) => (i.key === current.key ? { ...i, include: e.target.checked } : i)));
                      }}
                    />
                    Include invoice {at + 1} of {items.length}
                    {blocked.length > 0 && <Badge tone="red">{blocked.length} need attention</Badge>}
                  </label>
                  <IconButton icon={ChevronRight} label="Next invoice" disabled={at >= items.length - 1} onClick={() => setAt((i) => i + 1)} />
                </div>
              )}
              {current.error && <Notice>{current.error}</Notice>}
              {dup && (
                <Notice tone={dup.exact ? 'red' : 'amber'}>
                  {dup.exact
                    ? `Invoice ${dup.invoice.invoice_number} with the same businesses and amount is already in the ledger.`
                    : `This looks similar to invoice ${dup.invoice.invoice_number}, which is already in the ledger.`}
                </Notice>
              )}
              <InvoiceFields key={current.key} draft={current.draft} nodes={nodes} missing={missingFields(current.draft)} uncertain={current.uncertain} onChange={(c) => patch(current.key, c)} />
            </>
          )}
        </div>
      </div>
    </Overlay>
  );
};

const DocumentPreview: React.FC<{ file: File; type: string }> = ({ file, type }) => {
  const isText = type === 'csv' || type === 'txt';
  const url = useMemo(() => (isText ? null : URL.createObjectURL(file)), [file, isText]);
  const [text, setText] = useState('');
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    if (isText) void file.slice(0, 40_000).text().then(setText);
  }, [file, isText]);

  const rows = type === 'csv' ? text.trim().split(/\r?\n/).slice(0, 60).map((l) => l.split(',')) : [];
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 flex justify-between gap-3 text-[13px] font-medium">
        Original document
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="text-brand hover:underline">
            Open in new tab
          </a>
        )}
      </figcaption>
      <div className="h-[260px] overflow-auto rounded-control border border-line bg-wash lg:h-[500px]">
        {type === 'pdf' && url && <iframe src={`${url}#toolbar=0&navpanes=0`} title={`Preview of ${file.name}`} className="size-full" />}
        {!isText && type !== 'pdf' && url && <img src={url} alt={`Preview of ${file.name}`} className="mx-auto max-h-full max-w-full object-contain" />}
        {type === 'csv' && (
          <table className="num min-w-full bg-white text-left text-xs">
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={`border-b border-line ${i === 0 ? 'bg-wash font-semibold' : ''}`}>
                  {r.map((c, j) => (
                    <td key={j} className="whitespace-nowrap px-3 py-2">{c.replace(/^"|"$/g, '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {type === 'txt' && <pre className="num whitespace-pre-wrap p-4 text-[13px] leading-relaxed">{text}</pre>}
      </div>
    </figure>
  );
};
