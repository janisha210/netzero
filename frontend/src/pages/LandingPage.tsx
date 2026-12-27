import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight } from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { NetZeroLogo } from '../components/NetZeroLogo';
import { buttonClass } from '../components/ui';
import { HeroStage } from '../landing/HeroStage';
import { GROSS, OFFSET, REDUCTION } from '../landing/demoScenario';
import { ClosingSection, ComparisonSection, JourneySection, ProblemSection, TechnologySection } from '../landing/sections';

const LINKS = [
  { href: '#how-it-works', label: 'How It Works' },
  { href: '#technology', label: 'Technology' },
  { href: '#simulator', label: 'Simulator' },
];

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [counted, setCounted] = useState(false);

  useEffect(() => {
    document.title = 'NETZERO — Settle more. Transfer less.';
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const t = window.setTimeout(() => setCounted(true), 350);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(t);
    };
  }, []);

  const metrics = [
    { label: 'Gross Obligations', tone: '', node: <AnimatedNumber value={counted ? GROSS * 100 : 0} duration={1.4} /> },
    { label: 'Obligations Offset', tone: 'text-positive-ink', node: <AnimatedNumber value={counted ? OFFSET * 100 : 0} duration={1.6} /> },
    { label: 'Reduction', tone: 'text-brand', node: <AnimatedNumber value={counted ? REDUCTION : 0} format="percent" duration={1.6} /> },
  ];

  return (
    <div className="bg-white">
      <header className={`fixed inset-x-0 top-0 z-50 border-b bg-white transition-colors duration-200 ${scrolled ? 'border-line' : 'border-transparent'}`}>
        <div className="mx-auto grid h-16 max-w-[1520px] grid-cols-[1fr_auto] items-center px-5 sm:px-8 md:grid-cols-[1fr_auto_1fr] xl:px-14">
          <a href="#top" aria-label="NETZERO, back to top" className="justify-self-start rounded-lg">
            <NetZeroLogo size={28} />
          </a>
          <nav aria-label="Primary" className="hidden items-center gap-8 md:flex">
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} className="group relative py-2 text-sm font-medium text-[#46546a] transition-colors hover:text-ink">
                {l.label}
                <span className="absolute inset-x-0 bottom-0.5 h-0.5 origin-left scale-x-0 rounded-full bg-brand transition-transform duration-200 group-hover:scale-x-100" />
              </a>
            ))}
          </nav>
          <Link to="/network" className={buttonClass('secondary', 'md', 'group justify-self-end')}>
            Open Workspace
            <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
          </Link>
        </div>
      </header>

      <main id="top">
        <section className="relative flex min-h-[100svh] flex-col overflow-hidden pt-16 lg:grid lg:grid-cols-[42fr_58fr]">
          <div className="relative z-10 flex flex-col justify-center px-5 pb-4 pt-10 sm:px-8 lg:py-10 xl:pl-14 min-[95rem]:pl-[calc((100vw-1520px)/2+56px)]">
            <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}>
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-semibold tracking-[0.07em] text-brand">
                AUTONOMOUS LIQUIDITY ENGINE
                <span className="font-normal tracking-normal text-muted">Sandbox Preview</span>
              </p>
              <h1 className="mt-5 whitespace-nowrap text-[clamp(46px,12.5vw,76px)] font-semibold leading-[0.98] tracking-[-0.05em] lg:text-[clamp(56px,6vw,88px)]">
                Settle more.
                <br />
                <span className="text-brand">Transfer less.</span>
              </h1>
              <p className="mt-6 max-w-[46ch] text-[17px] leading-relaxed text-[#4d5b71] xl:text-lg">
                NETZERO discovers circular payment obligations between businesses and coordinates intelligent settlements that reduce unnecessary
                cash movement.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link to="/network" className={buttonClass('primary', 'lg', 'group')}>
                  Launch Interactive Demo
                  <ArrowRight className="size-[18px] transition-transform duration-200 group-hover:translate-x-1" />
                </Link>
                <a href="#how-it-works" className={buttonClass('secondary', 'lg')}>
                  How It Works
                </a>
              </div>
              <dl className="mt-10 grid max-w-[520px] grid-cols-3 gap-4 lg:mt-12">
                {metrics.map((m) => (
                  <div key={m.label} className="min-w-0">
                    <dd className={`text-[clamp(18px,1.75vw,26px)] font-semibold leading-none ${m.tone}`}>{m.node}</dd>
                    <dt className="mt-2 text-[13px] leading-snug text-muted">{m.label}</dt>
                  </div>
                ))}
              </dl>
            </motion.div>
          </div>
          <div className="relative h-[560px] min-w-0 sm:h-[620px] lg:-ml-10 lg:h-[calc(100svh-64px)] lg:min-h-[560px]">
            <HeroStage />
          </div>
        </section>

        <ProblemSection />
        <JourneySection />
        <ComparisonSection />
        <TechnologySection />
        <ClosingSection onLaunch={() => navigate('/network')} />
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap items-start justify-between gap-10 px-5 py-12 sm:px-8">
          <div className="max-w-[420px]">
            <NetZeroLogo size={26} />
            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              All businesses, invoices and amounts shown are synthetic. Settlements run in a sandbox ledger: no real funds move, and certificates are
              not legally binding.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-8 gap-y-3 text-sm font-medium text-[#46546a]">
            {LINKS.map((l) => (
              <a key={l.href} href={l.href} className="hover:text-ink">
                {l.label}
              </a>
            ))}
            <Link to="/network" className="hover:text-ink">
              Workspace
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
