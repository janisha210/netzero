import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FilePlus2, RefreshCw } from 'lucide-react';
import { Button, CheckList, Disclosure, Notice, PanelHeader, Segmented, buttonClass, toCheckItems } from './ui';
import { useNetZero } from '../context/NetZeroContext';
import { formatPaise, formatPct } from '../lib/format';
import { constraintLabel } from '../lib/labels';
import type { Simulation } from '../lib/types';

const ROLE = { excluded: 'Left out', limited: 'Limited', indirect: 'Indirect effect' } as const;

/** Shows what the user's constraints changed, exactly as the solver calculated it. */
export const SimulationComparison: React.FC<{
  simulations: Simulation[];
  creating: boolean;
  onCreate: (s: Simulation) => void;
  onRerun: (objective: string) => void;
}> = ({ simulations, creating, onCreate, onRerun }) => {
  const { network, proposals, nameOf } = useNetZero();
  // The last constrained result is the one the user asked about.
  const [picked, setPicked] = useState(() => (simulations.filter((s) => s.constraints.length).pop() ?? simulations[simulations.length - 1]).simulation_id);
  const s = simulations.find((x) => x.simulation_id === picked) ?? simulations[simulations.length - 1];
  const c = s.comparison;
  const constrained = s.constraints.length > 0;
  const saved = proposals.find((p) => p.version === s.proposal_version && ['proposed', 'ready_to_execute'].includes(p.status) && !p.is_stale);
  const settled = proposals.find((p) => p.version === s.proposal_version && p.status === 'executed');
  const invoiceNo = (id: string) => network!.edges.find((e) => e.invoice_id === id)?.invoice_number ?? id;

  const figures: Array<[string, string, string?]> = [
    ['Original gross obligations', formatPaise(c.original_gross)],
    ...(constrained ? ([['Best offset without constraints', formatPaise(c.unconstrained_offset)]] as Array<[string, string]>) : []),
    [constrained ? 'Best offset with constraints' : 'Best offset', formatPaise(c.constrained_offset), 'text-positive-ink'],
    ['Remaining obligations', formatPaise(c.remaining)],
    ['Reduction', formatPct(c.reduction_percentage)],
    ...(constrained
      ? ([['Difference caused by constraints', c.difference === 0 ? 'None' : `${formatPaise(Math.abs(c.difference))} ${c.difference < 0 ? 'less' : 'more'}`, c.difference < 0 ? 'text-warn-ink' : '']] as Array<[string, string, string]>)
      : []),
  ];

  return (
    <section className="nz-panel overflow-hidden" aria-label="Simulation result">
      <PanelHeader title={constrained ? 'Effect of your constraints' : 'Simulation result'} hint="Calculated by the settlement solver. The ledger was not changed.">
        {simulations.length > 1 && (
          <Segmented size="sm" label="Simulation" value={s.simulation_id} onChange={setPicked} options={simulations.map((x, i) => ({ value: x.simulation_id, label: `Option ${i + 1}` }))} />
        )}
      </PanelHeader>
      <div className="space-y-6 p-5">
        <p className="max-w-[72ch] text-[15px] leading-relaxed">{c.explanation}</p>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-3">
          {figures.map(([k, v, tone]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[13px] text-muted">{k}</dt>
              <dd className={`num mt-0.5 text-lg font-semibold tracking-[-0.02em] sm:text-xl ${tone ?? ''}`}>{v}</dd>
            </div>
          ))}
        </dl>

        {constrained && (
          <div>
            <h3 className="text-sm font-semibold">Constraints applied</h3>
            <ul className="mt-1.5 space-y-1 text-sm">{s.constraints.map((x) => <li key={x.id}>{constraintLabel(x, nameOf, invoiceNo)}</li>)}</ul>
          </div>
        )}

        {c.affected_companies.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold">Affected companies</h3>
            <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label="Affected companies">
              <table className="w-full min-w-[480px] text-sm">
                <thead className="text-[13px] text-muted">
                  <tr>
                    <th scope="col" className="pb-2 text-left font-normal">Company</th>
                    <th scope="col" className="pb-2 pl-3 text-right font-normal">Offset without</th>
                    <th scope="col" className="pb-2 pl-3 text-right font-normal">Offset with</th>
                    <th scope="col" className="pb-2 pl-3 text-right font-normal">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {c.affected_companies.map((x) => (
                    <tr key={x.business_id} className="border-t border-line">
                      <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                        {x.business_name}
                        <span className="block text-[13px] font-normal text-muted">{ROLE[x.role]}{x.limit !== null && ` to ${formatPaise(x.limit)}`}</span>
                      </th>
                      <td className="num py-2.5 pl-3 text-right">{formatPaise(x.offset_without)}</td>
                      <td className="num py-2.5 pl-3 text-right font-semibold">{formatPaise(x.offset_with)}</td>
                      <td className="num py-2.5 pl-3 text-right">{x.change === 0 ? 'None' : `${x.change < 0 ? '−' : '+'}${formatPaise(Math.abs(x.change))}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div>
          <p className="text-sm">
            <span className="font-semibold">Financial verification: </span>
            <span className={c.verification.all_passed ? 'text-positive-ink' : 'text-risk-ink'}>{c.verification.passed_count} of {c.verification.total_checks} checks passed</span>
          </p>
          <Disclosure summary="Show every check" className="mt-1"><CheckList checks={toCheckItems(c.verification.checks)} /></Disclosure>
        </div>
      </div>

      <div className="border-t border-line bg-wash px-5 py-4">
        {saved ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">Saved as proposal {saved.version}. It is waiting for people to decide.</p>
            <Link to="/approvals" className={buttonClass('primary')}>Open proposal {saved.version} <ArrowRight className="size-4" /></Link>
          </div>
        ) : settled ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">Proposal {settled.version} from this simulation has been approved and settled.</p>
            <Link to="/settlements" className={buttonClass('secondary')}>View settlement <ArrowRight className="size-4" /></Link>
          </div>
        ) : !s.is_current ? (
          <Notice tone="amber">
            Balances or restrictions changed after this simulation, so it can no longer become a proposal.
            <div className="mt-2.5"><Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => onRerun(s.objective)}>Recalculate</Button></div>
          </Notice>
        ) : c.constrained_offset <= 0 ? (
          <p className="text-sm text-muted">Nothing can be offset under these constraints, so there is no proposal to create.</p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-64 text-[13px] leading-relaxed text-muted">
              The result is recalculated before it is saved. {constrained && 'These constraints apply to that proposal only. '}Every affected company must then approve it.
            </p>
            <Button icon={FilePlus2} loading={creating} disabled={!c.verification.all_passed} onClick={() => onCreate(s)}>Create Settlement Proposal</Button>
          </div>
        )}
      </div>
    </section>
  );
};
