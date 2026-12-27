import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useInView } from 'framer-motion';
import { ArrowRight, Check, MoveHorizontal, RotateCcw } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { Button, Segmented } from '../components/ui';
import { BUSINESSES, CYCLES, GROSS, OBLIGATIONS, OFFSET, REDUCTION, REMAINING, inr, netPosition, offsetOf } from './demoScenario';
import { FlatNetwork, edgeGeometry, type EdgeLook } from './FlatNetwork';
import { useNarrow } from './useNarrow';

const BLUE = '#2455F5';
const GREEN = '#00A878';
const wrap = 'mx-auto w-full max-w-[1280px] px-5 sm:px-8';
const h2 = 'text-[clamp(32px,4.4vw,54px)] font-semibold leading-[1.06] tracking-[-0.035em]';

/* ================= The problem ================= */

/** Bank balances here are illustrative; the ₹50,000 loop is the first cycle of the verified scenario. */
const LOOP_AMOUNT = CYCLES[0].flow;
const BANK = 8_000;
const TRI = [
  { x: 260, y: 78 },
  { x: 432, y: 338 },
  { x: 88, y: 338 },
];
const NAMES = BUSINESSES.slice(0, 3).map((b) => b.name);

export const ProblemSection: React.FC = () => {
  const narrow = useNarrow();
  const [who, setWho] = useState(0);
  const [offset, setOffset] = useState(false);
  const owes = NAMES[(who + 1) % 3];
  const owedBy = NAMES[(who + 2) % 3];

  return (
    <section className="border-t border-line bg-wash py-24 sm:py-32">
      <div className={`${wrap} grid items-center gap-14 lg:grid-cols-[1fr_1.05fr] lg:gap-20`}>
        <div>
          <h2 className="text-[clamp(30px,3.5vw,46px)] font-semibold leading-[1.08] tracking-[-0.035em]">
            Businesses can be profitable and still run out of cash.
          </h2>
          <p className="mt-6 max-w-[52ch] text-[17px] leading-relaxed text-muted">
            A supplier waits on a customer, who is waiting on a customer of their own. Every invoice is good, but nobody can pay first. Working
            capital sits frozen in the chain while each business borrows to cover the gap.
          </p>

          <div className="mt-9 border-t border-line pt-6">
            <AnimatePresence mode="wait">
              <motion.div key={`${who}-${offset}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                <p className="text-lg font-semibold tracking-[-0.015em]">
                  {offset ? 'The loop is closed. Nobody had to pay first.' : `${NAMES[who]} cannot pay until it is paid.`}
                </p>
                <p className="mt-2 max-w-[52ch] text-[15px] leading-relaxed text-muted">
                  {offset
                    ? `${inr(LOOP_AMOUNT * 3)} of obligations is offset with no cash moving. Each business still has ${inr(BANK)} in the bank, and the same net position as before.`
                    : `${owedBy} owes it ${inr(LOOP_AMOUNT)}. It owes ${owes} ${inr(LOOP_AMOUNT)}. With ${inr(BANK)} in the bank, it is balanced on paper and stuck in practice.`}
                </p>
              </motion.div>
            </AnimatePresence>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button onClick={() => setOffset((o) => !o)} variant={offset ? 'secondary' : 'primary'} icon={offset ? RotateCcw : undefined}>
                {offset ? 'Bring the debts back' : 'Offset the loop'}
              </Button>
            </div>
          </div>
        </div>

        <figure>
          <svg viewBox="0 0 520 440" className="w-full" aria-label="Three businesses that each owe the next">
            {TRI.map((p, i) => {
              const q = TRI[(i + 1) % 3];
              const len = Math.hypot(q.x - p.x, q.y - p.y);
              const [ux, uy] = [(q.x - p.x) / len, (q.y - p.y) / len];
              const [x1, y1, x2, y2] = [p.x + ux * 62, p.y + uy * 62, q.x - ux * 70, q.y - uy * 70];
              const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
              const related = !offset && (i === who || (i + 1) % 3 === who);
              return (
                <motion.g key={i} initial={false} animate={{ opacity: offset ? 0 : 1 }} transition={{ duration: 0.4, delay: offset ? i * 0.12 : 0 }}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={related ? BLUE : '#B9C5D8'} strokeWidth={related ? 3 : 2} strokeLinecap="round" />
                  <path d="M0-7 13 0 0 7z" fill={related ? BLUE : '#B9C5D8'} transform={`translate(${x2} ${y2}) rotate(${(Math.atan2(uy, ux) * 180) / Math.PI})`} />
                  <rect x={mx - (narrow ? 56 : 46)} y={my - 16} width={narrow ? 112 : 92} height="32" rx="16" fill="#fff" stroke={related ? '#9DB6FF' : '#E5E9F0'} />
                  <text x={mx} y={my + (narrow ? 7 : 5)} textAnchor="middle" fontSize={narrow ? 20 : 15} fontWeight="600" fontFamily="var(--font-mono)" letterSpacing="-0.4" fill="#0B1324">{inr(LOOP_AMOUNT)}</text>
                </motion.g>
              );
            })}
            {TRI.map((p, i) => {
              const sel = i === who && !offset;
              return (
                <g
                  key={i}
                  transform={`translate(${p.x} ${p.y})`}
                  role="button"
                  tabIndex={0}
                  aria-pressed={sel}
                  aria-label={`Show ${NAMES[i]}`}
                  onClick={() => { setWho(i); setOffset(false); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setWho(i);
                      setOffset(false);
                    }
                  }}
                  className="cursor-pointer outline-none [&:focus-visible>circle:first-child]:stroke-brand"
                >
                  <circle r="50" fill="#fff" stroke={offset ? GREEN : sel ? BLUE : '#CDD5E1'} strokeWidth={sel || offset ? 2.5 : 1.25} style={{ transition: 'stroke 250ms' }} />
                  <text textAnchor="middle" y="-3" fontSize={narrow ? 19 : 14} fontWeight="600" fill="#0B1324">{NAMES[i].split(' ')[0]}</text>
                  <text textAnchor="middle" y={narrow ? 19 : 16} fontSize={narrow ? 19 : 13} fill="#64748B">{NAMES[i].split(' ')[1]}</text>
                  <text textAnchor="middle" y={i === 0 ? -62 : 74} fontSize={narrow ? 20 : 13.5} fill="#64748B">
                    Bank <tspan fontFamily="var(--font-mono)" fontWeight="600" fill="#0B1324">{inr(BANK)}</tspan>
                  </text>
                </g>
              );
            })}
          </svg>
          <figcaption className="mt-2 text-center text-[13px] text-muted">Select a business to see why it is stuck. Bank balances are illustrative.</figcaption>
        </figure>
      </div>
    </section>
  );
};

/* ================= How it works ================= */

const STEPS = [
  { title: 'Connect', body: 'Upload invoices and discover financial relationships.', more: 'PDFs, images and spreadsheets become a map of who owes whom. A person confirms every extracted field.' },
  { title: 'Analyse', body: 'Identify circular payment dependencies.', more: `Money that would travel in a circle does not need to move. This network hides ${CYCLES.length} such circles.` },
  { title: 'Optimise', body: 'Calculate the maximum eligible offset.', more: 'An exact solver finds the largest offset possible across every circle at once, down to the paisa.' },
  { title: 'Approve', body: 'Coordinate participant permissions.', more: 'Each business approves, limits or declines. One refusal produces a new plan, and everyone approves again.' },
  { title: 'Settle', body: 'Execute and verify approved sandbox settlements.', more: 'All ledger entries are recorded together or not at all, then checked and certified.' },
];

const DOCS = OBLIGATIONS.map((o) => edgeGeometry(o.id).mid);

const JourneyVisual: React.FC<{ step: number }> = ({ step }) => {
  const [cycle, setCycle] = useState(0);
  useEffect(() => {
    if (step !== 1) return;
    const t = window.setInterval(() => setCycle((c) => (c + 1) % CYCLES.length), 2200);
    return () => window.clearInterval(t);
  }, [step]);

  const look = (id: string, amount: number): EdgeLook => {
    const offset = offsetOf(id);
    switch (step) {
      case 0: return { amount };
      case 1: return { amount, dim: !CYCLES[cycle].edges.includes(id), flow: CYCLES[cycle].edges.includes(id) };
      case 2:
      case 3: return { amount: offset, color: GREEN };
      default: return { amount: amount - offset, visible: amount > offset };
    }
  };

  return (
    <FlatNetwork
      className="w-full"
      title={`Step ${step + 1}: ${STEPS[step].title}`}
      showLabels={step !== 0}
      edges={Object.fromEntries(OBLIGATIONS.map((o) => [o.id, look(o.id, o.amount)]))}
      nodeBadge={(i) => (
        <motion.g initial={false} animate={{ opacity: step >= 3 ? 1 : 0, scale: step >= 3 ? 1 : 0.4 }} transition={{ duration: 0.28, delay: step === 3 ? 0.25 + i * 0.22 : 0 }}>
          <g transform="translate(23 -23)">
            <circle r="11" fill={GREEN} stroke="#fff" strokeWidth="2.5" />
            <path d="m-4.2.3 2.8 2.9 5.4-6" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        </motion.g>
      )}
    >
      {DOCS.map(([x, y], i) => (
        <motion.g key={i} initial={false} animate={{ opacity: step === 0 ? 1 : 0, y: step === 0 ? 0 : -10 }} transition={{ duration: 0.35, delay: step === 0 ? i * 0.07 : 0 }}>
          <g transform={`translate(${x - 17} ${y - 22})`}>
            <path d="M4 0h20l10 10v30a4 4 0 0 1-4 4H4a4 4 0 0 1-4-4V4a4 4 0 0 1 4-4z" fill="#fff" stroke="#9DB6FF" strokeWidth="1.25" />
            <path d="M24 0v10h10" fill="none" stroke="#9DB6FF" strokeWidth="1.25" />
            <path d="M7 18h20M7 25h14" stroke="#CDD5E1" strokeWidth="2" strokeLinecap="round" />
            <path d="M7 34h12" stroke={BLUE} strokeWidth="2.5" strokeLinecap="round" />
          </g>
        </motion.g>
      ))}
    </FlatNetwork>
  );
};

const JourneyCaption: React.FC<{ step: number }> = ({ step }) => (
  <p className="mt-2 text-center text-sm text-muted">
    {
      [
        `${OBLIGATIONS.length} invoices become 5 obligations worth ${inr(GROSS)}`,
        CYCLES.map((c) => c.label).join('  and  '),
        `Eligible offset on each obligation, ${inr(OFFSET)} in total`,
        `${BUSINESSES.length} of ${BUSINESSES.length} participants approved`,
        `One payment of ${inr(REMAINING)} is all that is left`,
      ][step]
    }
  </p>
);

export const JourneySection: React.FC = () => {
  const [step, setStep] = useState(0);
  const refs = useRef<Array<HTMLLIElement | null>>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setStep(Number((e.target as HTMLElement).dataset.step))),
      { rootMargin: '-45% 0px -45% 0px' }
    );
    refs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section id="how-it-works" className="scroll-mt-16 border-t border-line pt-24 sm:pt-32">
      <div className={wrap}>
        <h2 className={h2}>
          From unpaid invoices
          <br className="hidden sm:block" /> to one last payment.
        </h2>
        <div className="mt-6 grid gap-x-20 lg:mt-0 lg:grid-cols-[0.85fr_1.15fr]">
          <ol className="lg:py-[14vh]">
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                ref={(el) => { refs.current[i] = el; }}
                data-step={i}
                className="border-t border-line py-10 first:border-t-0 lg:flex lg:min-h-[58vh] lg:flex-col lg:justify-center lg:border-t-0 lg:py-0"
              >
                <div className={`transition-opacity duration-300 ${step === i ? '' : 'lg:opacity-30'}`}>
                  <div className="flex items-baseline gap-4">
                    <span className="num text-[15px] font-medium text-brand">0{i + 1}</span>
                    <h3 className="text-[28px] font-semibold tracking-[-0.03em] sm:text-[34px]">{s.title}</h3>
                  </div>
                  <p className="mt-3 max-w-[40ch] text-[18px] leading-relaxed">{s.body}</p>
                  <p className="mt-2 max-w-[44ch] text-[15px] leading-relaxed text-muted">{s.more}</p>
                </div>
                <div className="mt-6 rounded-panel bg-wash px-3 pb-5 pt-4 lg:hidden">
                  <JourneyVisual step={i} />
                  <JourneyCaption step={i} />
                </div>
              </li>
            ))}
          </ol>
          <div className="hidden lg:block">
            <div className="sticky top-16 flex h-[calc(100dvh-64px)] flex-col justify-center">
              <JourneyVisual step={step} />
              <JourneyCaption step={step} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

/* ================= Comparison ================= */

const beforeLook = Object.fromEntries(OBLIGATIONS.map((o) => [o.id, { amount: o.amount }]));
const afterLook = Object.fromEntries(
  OBLIGATIONS.map((o) => [o.id, { amount: o.amount - offsetOf(o.id), visible: o.amount > offsetOf(o.id) }])
);

export const ComparisonSection: React.FC = () => {
  const [pos, setPos] = useState(56);
  const [glide, setGlide] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.35 });
  const go = (v: number) => {
    setGlide(true);
    setPos(v);
  };
  const ease = glide ? 'clip-path 500ms cubic-bezier(0.22,1,0.36,1), left 500ms cubic-bezier(0.22,1,0.36,1)' : undefined;

  return (
    <section ref={ref} id="simulator" className="scroll-mt-16 border-t border-line bg-wash py-24 sm:py-32">
      <div className={wrap}>
        <div className="flex flex-wrap items-end justify-between gap-8">
          <h2 className={h2}>
            Same position.
            <br /> Far less movement.
          </h2>
          <Segmented
            label="Compare"
            value={pos >= 99 ? 'before' : pos <= 1 ? 'after' : ('mixed' as string)}
            onChange={(v) => go(v === 'before' ? 100 : 0)}
            options={[
              { value: 'before', label: 'Before' },
              { value: 'after', label: 'After' },
            ]}
          />
        </div>

        <div className="mt-12 grid gap-10 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
          <div className="relative self-start overflow-hidden rounded-[18px] border border-line bg-white">
            <div className="px-4 pb-14 pt-6 sm:px-8 sm:pb-16 sm:pt-10">
              <div className="relative">
                <div style={{ clipPath: `inset(0 ${100 - pos}% 0 0)`, transition: ease }}>
                  <FlatNetwork title="Before settlement" edges={beforeLook} className="w-full" />
                </div>
                <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${pos}%)`, transition: ease }}>
                  <FlatNetwork title="After settlement" edges={afterLook} className="w-full" />
                </div>
                <div className="pointer-events-none absolute -bottom-16 -top-10 w-px bg-brand" style={{ left: `${pos}%`, transition: ease }}>
                  <span className="absolute left-1/2 top-1/2 grid size-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-brand text-white shadow-raise">
                    <MoveHorizontal className="size-[18px]" />
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={pos}
                  aria-label="Drag to compare before and after settlement"
                  onChange={(e) => {
                    setGlide(false);
                    setPos(Number(e.target.value));
                  }}
                  className="nz-compare-range absolute inset-0 h-full w-full"
                />
              </div>
            </div>
            <span className="pointer-events-none absolute bottom-4 left-5 text-[13px] font-medium text-muted" style={{ opacity: pos > 18 ? 1 : 0 }}>Before</span>
            <span className="pointer-events-none absolute bottom-4 right-5 text-[13px] font-medium text-muted" style={{ opacity: pos < 82 ? 1 : 0 }}>After</span>
          </div>

          <div>
            <dl className="divide-y divide-line border-y border-line">
              {(
                [
                  ['Original gross obligations', <AnimatedNumber key="a" value={seen ? GROSS * 100 : 0} />, ''],
                  ['Eligible offsets', <AnimatedNumber key="b" value={seen ? OFFSET * 100 : 0} />, 'text-positive-ink'],
                  ['Remaining obligations', <AnimatedNumber key="c" value={seen ? REMAINING * 100 : 0} />, ''],
                  ['Reduction', <AnimatedNumber key="d" format="percent" value={seen ? REDUCTION : 0} />, 'text-positive-ink'],
                ] as Array<[string, React.ReactNode, string]>
              ).map(([k, v, tone]) => (
                <div key={k} className="flex items-baseline justify-between gap-4 py-4">
                  <dt className="text-[15px] text-muted">{k}</dt>
                  <dd className={`text-[22px] font-semibold ${tone}`}>{v}</dd>
                </div>
              ))}
            </dl>
            <h3 className="mt-8 text-[15px] font-semibold">Net financial position</h3>
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="text-[13px] text-muted">
                  <th scope="col" className="py-2 text-left font-normal">Business</th>
                  <th scope="col" className="py-2 text-right font-normal">Before</th>
                  <th scope="col" className="py-2 text-right font-normal">After</th>
                  <th scope="col" className="w-8"><span className="sr-only">Unchanged</span></th>
                </tr>
              </thead>
              <tbody>
                {BUSINESSES.map((b, i) => {
                  const before = netPosition(i);
                  const after = netPosition(i, true);
                  const fmt = (v: number) => (v > 0 ? `+${inr(v)}` : v < 0 ? `−${inr(-v)}` : inr(0));
                  return (
                    <tr key={b.id} className="border-t border-line">
                      <td className="py-2.5 font-medium">{b.name}</td>
                      <td className="num py-2.5 text-right">{fmt(before)}</td>
                      <td className="num py-2.5 text-right">{fmt(after)}</td>
                      <td className="py-2.5 text-right">{before === after && <Check className="ml-auto size-4 text-positive" aria-label="Unchanged" />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              Offsets reduce the obligations between businesses. They are not income, profit or guaranteed cash savings.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};

/* ================= Technology ================= */

const Art: React.FC<{ kind: number }> = ({ kind }) => {
  const s = { fill: 'none', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const dot = (x: number, y: number, c = '#0B1324', r = 5) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={c} />;
  const views = [
    <>
      <g {...s} stroke="#B9C5D8"><path d="M40 90 100 34M100 34l66 26M166 60l-34 60M132 120 40 90M100 34l32 86M166 60l58-20M132 120l84-6M224 40l-8 74" /></g>
      <path {...s} stroke={BLUE} strokeWidth="2.75" d="M40 90 100 34l32 86z" />
      {dot(166, 60)}{dot(224, 40)}{dot(216, 114)}{dot(40, 90, BLUE, 6.5)}{dot(100, 34, BLUE, 6.5)}{dot(132, 120, BLUE, 6.5)}
    </>,
    <>
      {[0, 1, 2, 3].map((i) => <ellipse key={i} cx="132" cy="77" rx={30 + i * 26} ry={14 + i * 15} {...s} stroke={i === 2 ? BLUE : '#B9C5D8'} strokeWidth={i === 2 ? 7 : 1.5} />)}
      {dot(214, 77)}{dot(50, 77)}{dot(132, 33)}{dot(132, 121)}
    </>,
    <>
      {['Read', 'Optimise', 'Verify'].map((t, i) => (
        <g key={t} transform={`translate(${26 + i * 74} ${30 + i * 32})`}>
          <rect width="84" height="30" rx="9" fill="#fff" stroke={i === 1 ? BLUE : '#CDD5E1'} strokeWidth={i === 1 ? 2 : 1.25} />
          <text x="42" y="20" textAnchor="middle" fontSize="13" fontWeight="500" fill={i === 1 ? BLUE : '#0B1324'}>{t}</text>
          {i < 2 && <path d="M84 15h10a8 8 0 0 1 8 8v3" {...s} stroke="#94A3B8" />}
        </g>
      ))}
    </>,
    <>
      <path {...s} stroke="#B9C5D8" strokeDasharray="4 6" d="M36 104C84 104 84 40 128 40s50 40 96 40" />
      <path {...s} stroke={BLUE} strokeWidth="2.75" d="M36 104c48 0 48-64 92-64 26 0 38 72 96 72" />
      <g transform="translate(128 40)"><circle r="12" fill="#fff" stroke="#E5484D" strokeWidth="2" /><path d="m-4-4 8 8m0-8-8 8" {...s} stroke="#E5484D" strokeWidth="2" /></g>
      {dot(36, 104)}{dot(224, 112, BLUE, 6.5)}
    </>,
    <>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} transform={`translate(34 ${26 + i * 27})`}>
          <path d="M0 22h192" stroke="#E5E9F0" />
          <path d={`M0 9h${[70, 54, 82, 60][i]}`} {...s} stroke="#CDD5E1" strokeWidth="3" />
          <path d={`M${[128, 136, 120, 132][i]} 9h${[36, 28, 44, 32][i]}`} {...s} stroke="#0B1324" strokeWidth="3" />
          <path d="m182 9 4 4 7-8" {...s} stroke={GREEN} strokeWidth="2.25" />
        </g>
      ))}
    </>,
  ];
  return <svg viewBox="0 0 264 154" className="h-[154px] w-full max-w-[264px]" aria-hidden="true">{views[kind]}</svg>;
};

const TECH = [
  ['Graph theory', 'Every invoice is a directed edge between two businesses. Seen as a graph, hidden payment circles become visible.'],
  ['Maximum-cost circulation', 'A network simplex solver finds the largest offset the whole network allows, using whole paise and never rounding.'],
  ['AI tool calling', 'The agent decides which step to run next. Every figure comes from a deterministic tool, never from the model.'],
  ['Adaptive settlement replanning', 'When a business rejects or withdraws, its limits are kept and a new optimal plan is calculated around them.'],
  ['Verified ledger execution', 'Entries commit together or roll back together. Net positions are compared before anything is recorded.'],
];

export const TechnologySection: React.FC = () => (
  <section id="technology" className="scroll-mt-16 border-t border-line py-24 sm:py-32">
    <div className={wrap}>
      <h2 className={`${h2} max-w-[16ch]`}>Exact where it counts.</h2>
      <p className="mt-6 max-w-[56ch] text-[17px] leading-relaxed text-muted">
        The agent coordinates. Mathematics decides the amounts. People give permission. Each part does only the work it can be trusted with.
      </p>
      <div className="mt-14 grid border-t border-line md:grid-cols-6">
        {TECH.map(([title, body], i) => (
          <article
            key={title}
            className={`border-b border-line py-9 md:px-8 ${i < 2 ? 'md:col-span-3' : 'md:col-span-2'} ${i === 1 || i > 2 ? 'md:border-l' : ''} ${i === 0 || i === 2 ? 'md:pl-0' : ''} ${i === 1 || i === 4 ? 'md:pr-0' : ''}`}
          >
            <Art kind={i} />
            <h3 className="mt-5 text-xl font-semibold tracking-[-0.02em]">{title}</h3>
            <p className="mt-2 max-w-[44ch] text-[15px] leading-relaxed text-muted">{body}</p>
          </article>
        ))}
      </div>
    </div>
  </section>
);

/* ================= Closing ================= */

export const ClosingSection: React.FC<{ onLaunch: () => void }> = ({ onLaunch }) => {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.4 });
  return (
    <section ref={ref} className="relative overflow-hidden border-t border-line bg-brand-soft">
      <svg viewBox="0 0 900 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-y-0 right-0 hidden h-full w-[62%] md:block" aria-hidden="true">
        {[90, 150, 210, 270, 330].map((r, i) => (
          <motion.circle
            key={r}
            cx="560"
            cy="300"
            r={r}
            fill="none"
            stroke={i === 2 ? '#2455F5' : '#A9BFFF'}
            strokeWidth={i === 2 ? 10 : 1.5}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: seen ? (i === 2 ? 0.9 : 1) : 0 }}
            transition={{ duration: 1.5, delay: i * 0.1, ease: [0.22, 1, 0.36, 1] }}
          />
        ))}
      </svg>
      <div className={`${wrap} relative py-28 sm:py-40`}>
        <h2 className="text-[clamp(38px,5.6vw,72px)] font-semibold leading-[1.02] tracking-[-0.04em]">
          Unlock the liquidity
          <br /> inside your network.
        </h2>
        <Button size="lg" onClick={onLaunch} className="group mt-10">
          Launch NETZERO
          <ArrowRight className="size-[18px] transition-transform duration-200 group-hover:translate-x-1" />
        </Button>
      </div>
    </section>
  );
};
