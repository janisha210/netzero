import React, { Component, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { IconButton } from '../components/ui';
import { BUSINESSES, CYCLES, GROSS, OBLIGATIONS, OFFSET, REDUCTION, REMAINING, inr } from './demoScenario';
import { HeroFallback } from './HeroFallback';
import { AFTER_AT, BEFORE_AT, LOOP, PHASES, frameAt } from './timeline';
import type { SceneLabels } from './HeroScene';

const HeroScene = lazy(() => import('./HeroScene'));

const SUBCAPTION = [
  `${OBLIGATIONS.length} invoices, ${inr(GROSS)} owed in total`,
  CYCLES.map((c) => c.label).join('   and   '),
  '',
  `${inr(GROSS)} owed becomes ${inr(REMAINING)}`,
  'Every business keeps the same net position',
  '',
];

class SceneBoundary extends Component<{ onFail: () => void; children: React.ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const hasWebGL = () => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  } catch {
    return false;
  }
};
const prefersReduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Illustrative preview only: it reads constants from demoScenario and never calls the API,
 * so it cannot create settlements, change records or request approvals.
 */
export const HeroStage: React.FC = () => {
  const [reduced] = useState(prefersReduced);
  const [mode, setMode] = useState<'3d' | 'svg'>(() => (!reduced && hasWebGL() ? '3d' : 'svg'));
  const [playing, setPlaying] = useState(!reduced);
  const [visible, setVisible] = useState(true);
  const [ready, setReady] = useState(mode === 'svg');
  const [phase, setPhase] = useState(0);
  const [svgTime, setSvgTime] = useState(reduced ? BEFORE_AT : 0);
  const [held, setHeld] = useState<'before' | 'after' | null>(reduced ? 'before' : null);

  const time = useRef(reduced ? BEFORE_AT : 0);
  const root = useRef<HTMLDivElement>(null);
  const labels = useRef<SceneLabels>({ nodes: [], letters: [], edges: [] });
  const bars = useRef<Array<HTMLSpanElement | null>>([]);
  const summary = useRef<HTMLDivElement>(null);
  const pct = useRef<HTMLSpanElement>(null);
  const calc = useRef<HTMLSpanElement>(null);

  const paint = useCallback(() => {
    const t = time.current;
    const f = frameAt(t);
    setPhase(f.phase);
    PHASES.forEach((p, i) => {
      const el = bars.current[i];
      if (el) el.style.transform = `scaleX(${Math.min(1, Math.max(0, (t - p.start) / (p.end - p.start)))})`;
    });
    OBLIGATIONS.forEach((o, i) => {
      const el = labels.current.edges[i];
      if (!el) return;
      const e = f.edges[i];
      el.style.opacity = String(e.label);
      const text = e.chip ? `−${inr(e.chip)}` : inr(e.amount);
      if (el.textContent !== text) el.textContent = text;
      el.style.color = e.chip || e.settle > 0.5 ? '#00765A' : '#0B1324';
      el.style.borderColor = e.chip || e.settle > 0.5 ? '#9ADBC8' : e.highlight > 0.4 ? '#9DB6FF' : '#E5E9F0';
    });
    if (summary.current) {
      summary.current.style.opacity = String(f.summary);
      summary.current.style.transform = `translate(-50%, ${(1 - f.summary) * 12}px)`;
    }
    if (pct.current) pct.current.textContent = `${f.reduction.toFixed(2)}%`;
    if (calc.current) {
      const c1 = CYCLES[0].flow * CYCLES[0].edges.length * Math.min(1, Math.max(0, (t - 6.2) / 1.1));
      const c2 = CYCLES[1].flow * CYCLES[1].edges.length * Math.min(1, Math.max(0, (t - 7.7) / 1));
      calc.current.textContent = `${t < 7.5 ? `First cycle, ${inr(CYCLES[0].flow)} per edge` : `Second cycle, ${inr(CYCLES[1].flow)} per edge`}. Offset so far ${inr(c1 + c2)}`;
    }
  }, []);

  // One clock for both renderers.
  useEffect(() => {
    if (!visible || !ready) return;
    paint();
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let sinceSvg = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      time.current = (time.current + dt) % LOOP;
      paint();
      sinceSvg += dt;
      if (mode === 'svg' && sinceSvg > 1 / 30) {
        sinceSvg = 0;
        setSvgTime(time.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, ready, playing, mode, paint]);

  useEffect(() => {
    if (!root.current) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0.02 });
    io.observe(root.current);
    return () => io.disconnect();
  }, []);

  const jump = (t: number, play: boolean, hold: 'before' | 'after' | null) => {
    time.current = t;
    setSvgTime(t);
    setPlaying(play);
    setHeld(hold);
    paint();
  };
  const fail = useCallback(() => {
    setMode('svg');
    setReady(true);
  }, []);
  const onReady = useCallback(() => setReady(true), []);

  const toggle = 'h-8 rounded-full px-3 text-[13px] font-medium transition-colors duration-150';

  return (
    <div ref={root} className="flex h-full w-full flex-col">
      <div className="relative min-h-0 flex-1">
        {mode === '3d' ? (
          <div className="absolute inset-0 transition-opacity duration-500" style={{ opacity: ready ? 1 : 0 }}>
            <SceneBoundary onFail={fail}>
              <Suspense fallback={null}>
                <HeroScene time={time} labels={labels} active={visible} onReady={onReady} onFail={fail} />
              </Suspense>
            </SceneBoundary>
            <div className="pointer-events-none absolute inset-0 select-none" aria-hidden="true">
              {BUSINESSES.map((b, i) => (
                <React.Fragment key={b.id}>
                  <span ref={(el) => { labels.current.letters[i] = el; }} className="absolute left-0 top-0 font-semibold text-white opacity-0">
                    {b.id}
                  </span>
                  <span ref={(el) => { labels.current.nodes[i] = el; }} className="absolute left-0 top-0 whitespace-nowrap text-[13px] font-semibold text-ink opacity-0 xl:text-sm">
                    {b.name}
                  </span>
                </React.Fragment>
              ))}
              {OBLIGATIONS.map((o, i) => (
                <span
                  key={o.id}
                  ref={(el) => { labels.current.edges[i] = el; }}
                  className="num absolute left-0 top-0 whitespace-nowrap rounded-full border bg-white px-2.5 py-0.5 text-[13px] font-semibold opacity-0"
                >
                  {inr(o.amount)}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="absolute inset-0">
            <HeroFallback t={svgTime} />
          </div>
        )}

        <div ref={summary} className="pointer-events-none absolute left-[53%] top-[31%] whitespace-nowrap text-center opacity-0" aria-hidden="true">
          <span ref={pct} className="num block text-[clamp(36px,4.6vw,64px)] font-semibold leading-none tracking-[-0.05em] text-positive-ink">
            {REDUCTION.toFixed(2)}%
          </span>
          <span className="mt-2 block text-[15px] font-medium">Reduction in gross obligations</span>
          <span className="num mt-1 block text-sm text-muted">{inr(REMAINING)} remaining</span>
        </div>
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[460px] px-4 pb-2">
        <p className="sr-only">
          Illustrative preview: four businesses owe each other {inr(GROSS)}. Offsetting two payment cycles removes {inr(OFFSET)}, leaving {inr(REMAINING)} to pay.
        </p>
        <div className="flex min-h-[52px] flex-col items-center justify-end text-center">
          <span className="text-[15px] font-semibold tracking-[-0.01em]">
            {held === 'before' ? 'Original obligations' : held === 'after' ? 'After settlement' : PHASES[phase].caption}
          </span>
          <span className="mt-0.5 text-[13px] text-muted [font-variant-numeric:tabular-nums]">
            {phase === 2 && !held ? <span ref={calc} /> : SUBCAPTION[phase] || '\u00a0'}
          </span>
        </div>
        {!reduced && (
          <div className="mt-3 flex gap-1" aria-hidden="true">
            {PHASES.map((p, i) => (
              <span key={p.start} className="h-[3px] overflow-hidden rounded-full bg-[#e3e8f0]" style={{ flexGrow: p.end - p.start }}>
                <span ref={(el) => { bars.current[i] = el; }} className="block h-full origin-left rounded-full bg-brand" style={{ transform: 'scaleX(0)' }} />
              </span>
            ))}
          </div>
        )}
        <div className="mt-2 flex items-center justify-center gap-1">
          {!reduced && (
            <>
              <IconButton
                icon={playing ? Pause : Play}
                label={playing ? 'Pause preview' : 'Play preview'}
                onClick={() => {
                  setHeld(null);
                  setPlaying((p) => !p);
                }}
              />
              <IconButton icon={RotateCcw} label="Replay preview" onClick={() => jump(0, true, null)} />
              <span className="mx-1.5 h-4 w-px bg-line" />
            </>
          )}
          <button type="button" aria-pressed={held === 'before'} onClick={() => jump(BEFORE_AT, false, 'before')} className={`${toggle} ${held === 'before' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>
            Before
          </button>
          <button type="button" aria-pressed={held === 'after'} onClick={() => jump(AFTER_AT, false, 'after')} className={`${toggle} ${held === 'after' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>
            After
          </button>
        </div>
      </div>
    </div>
  );
};
