import React, { useEffect, useRef } from 'react';
import { animate, useReducedMotion } from 'framer-motion';
import { formatPaise } from '../lib/format';

interface Props {
  value: number;
  format?: 'paise' | 'percent' | 'integer';
  currency?: string;
  duration?: number;
  className?: string;
}

const render = (v: number, format: Props['format'], currency: string, settled: boolean) => {
  if (format === 'percent') return `${v.toFixed(2)}%`;
  if (format === 'integer') return String(Math.round(v));
  // Whole rupees while moving, exact paise once settled.
  return formatPaise(settled ? v : Math.round(v / 100) * 100, currency);
};

/** Counts between values by writing to the DOM directly, so large pages do not re-render per frame. */
export const AnimatedNumber: React.FC<Props> = ({
  value,
  format = 'paise',
  currency = 'INR',
  duration = 0.7,
  className = '',
}) => {
  const ref = useRef<HTMLSpanElement>(null);
  const last = useRef(value);
  const reduced = useReducedMotion();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = last.current;
    if (from === value || reduced) {
      el.textContent = render(value, format, currency, true);
      last.current = value;
      return;
    }
    const controls = animate(from, value, {
      duration,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => {
        last.current = v;
        el.textContent = render(v, format, currency, false);
      },
      onComplete: () => {
        last.current = value;
        el.textContent = render(value, format, currency, true);
      },
    });
    return () => controls.stop();
  }, [value, format, currency, duration, reduced]);

  return (
    <span ref={ref} className={`num ${className}`}>
      {render(last.current, format, currency, true)}
    </span>
  );
};
