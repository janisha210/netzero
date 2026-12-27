import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Check, ChevronRight, Loader2, X, type LucideIcon } from 'lucide-react';
import { checkLabel, type Tone } from '../lib/labels';
import type { VerificationCheck } from '../lib/types';

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/* ---------- Button ---------- */

const BTN: Record<string, string> = {
  primary: 'bg-brand text-white shadow-[0_1px_2px_rgb(11_19_36/0.16)] hover:bg-brand-strong',
  secondary: 'border border-line bg-white text-ink hover:border-line-strong hover:bg-wash',
  ghost: 'text-muted hover:bg-wash hover:text-ink',
  success: 'bg-positive-ink text-white hover:bg-[#005f49]',
  danger: 'bg-risk-ink text-white hover:bg-[#a32127]',
  quietDanger: 'border border-line bg-white text-risk-ink hover:border-[#f3c4c6] hover:bg-risk-soft',
};
const SIZE: Record<string, string> = {
  sm: 'h-8 gap-1.5 rounded-[10px] px-2.5 text-[13px]',
  md: 'h-10 gap-2 rounded-control px-4 text-sm',
  lg: 'h-12 gap-2.5 rounded-[14px] px-6 text-[15px]',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BTN;
  size?: keyof typeof SIZE;
  icon?: LucideIcon;
  loading?: boolean;
}

export const buttonClass = (variant = 'primary', size = 'md', extra = '') =>
  cx(
    'inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45',
    BTN[variant],
    SIZE[size],
    extra
  );

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  icon: Icon,
  loading,
  children,
  className = '',
  disabled,
  ...rest
}) => (
  <button type="button" {...rest} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass(variant, size, className)}>
    {loading ? <Loader2 className="size-4 animate-spin" /> : Icon ? <Icon className="size-4" strokeWidth={1.75} /> : null}
    {children}
  </button>
);

export const IconButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean; spin?: boolean }
> = ({ icon: Icon, label, active, spin, className = '', ...rest }) => (
  <button
    type="button"
    title={label}
    aria-label={label}
    {...rest}
    className={cx(
      'inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] transition-colors duration-150 disabled:opacity-40',
      active ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-wash hover:text-ink',
      className
    )}
  >
    <Icon className={cx('size-4', spin && 'animate-spin')} strokeWidth={1.75} />
  </button>
);

/* ---------- Badge ---------- */

const TONE: Record<Tone, string> = {
  neutral: 'bg-[#f0f3f8] text-[#4a5970]',
  blue: 'bg-brand-soft text-brand-strong',
  green: 'bg-positive-soft text-positive-ink',
  amber: 'bg-warn-soft text-warn-ink',
  red: 'bg-risk-soft text-risk-ink',
};
const DOT: Record<Tone, string> = {
  neutral: 'bg-[#94a3b8]',
  blue: 'bg-brand',
  green: 'bg-positive',
  amber: 'bg-warn',
  red: 'bg-risk',
};

export const Badge: React.FC<{ tone?: Tone; dot?: boolean; children: React.ReactNode; className?: string }> = ({
  tone = 'neutral',
  dot,
  children,
  className,
}) => (
  <span className={cx('inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium', TONE[tone], className)}>
    {dot && <span className={cx('size-1.5 rounded-full', DOT[tone])} />}
    {children}
  </span>
);

export const StatusDot: React.FC<{ tone: Tone; className?: string }> = ({ tone, className }) => (
  <span className={cx('inline-block size-2 shrink-0 rounded-full', DOT[tone], className)} />
);

/* ---------- Layout ---------- */

export const PageHeader: React.FC<{ title: string; subtitle?: string; children?: React.ReactNode }> = ({ title, subtitle, children }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div className="min-w-0">
      <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.025em] sm:text-[30px]">{title}</h1>
      {subtitle && <p className="mt-1.5 max-w-[62ch] text-[15px] leading-relaxed text-muted">{subtitle}</p>}
    </div>
    {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
  </div>
);

export const PanelHeader: React.FC<{ title: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode }> = ({ title, hint, children }) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-5 py-3.5">
    <div className="min-w-0">
      <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
    </div>
    {children && <div className="flex items-center gap-2">{children}</div>}
  </div>
);

export interface Metric {
  label: string;
  value: React.ReactNode;
  tone?: 'ink' | 'positive' | 'brand' | 'warn' | 'risk';
  note?: React.ReactNode;
}
const METRIC_TONE = { ink: 'text-ink', positive: 'text-positive-ink', brand: 'text-brand', warn: 'text-warn-ink', risk: 'text-risk-ink' };

/** One ruled strip rather than a row of separate cards. */
export const MetricStrip: React.FC<{ metrics: Metric[]; className?: string }> = ({ metrics, className }) => (
  <dl
    className={cx('nz-panel grid grid-cols-2 overflow-hidden sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]', className)}
  >
    {metrics.map((m, i) => (
      <div
        key={m.label}
        className={cx(
          '-mb-px -mr-px min-w-0 border-b border-r border-line px-4 py-3.5 sm:px-5',
          metrics.length % 2 === 1 && i === 0 && 'max-sm:col-span-2'
        )}
      >
        <dt className="truncate text-[13px] text-muted">{m.label}</dt>
        <dd className={cx('mt-1 text-xl font-semibold leading-tight tracking-[-0.02em]', METRIC_TONE[m.tone ?? 'ink'])}>{m.value}</dd>
        {m.note && <div className="mt-0.5 text-xs text-muted">{m.note}</div>}
      </div>
    ))}
  </dl>
);

export const EmptyState: React.FC<{ icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string }> = ({
  icon: Icon,
  title,
  children,
  action,
  className,
}) => (
  <div className={cx('flex flex-col items-center px-6 py-14 text-center', className)}>
    <div className="relative mb-5 grid size-14 place-items-center">
      <span className="absolute inset-0 rounded-full border border-dashed border-line-strong" />
      <Icon className="size-5 text-brand" strokeWidth={1.75} />
    </div>
    <h3 className="text-base font-semibold tracking-[-0.01em]">{title}</h3>
    {children && <p className="mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">{children}</p>}
    {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
  </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className }) => <div className={cx('nz-skeleton', className)} aria-hidden="true" />;

export const PageSkeleton: React.FC = () => (
  <div role="status" aria-label="Loading" className="w-full">
    <Skeleton className="h-8 w-56" />
    <Skeleton className="mt-3 h-4 w-80 max-w-full" />
    <Skeleton className="mt-7 h-20 w-full rounded-panel" />
    <div className="mt-5 grid gap-5 lg:grid-cols-[1.6fr_1fr]">
      <Skeleton className="h-80 rounded-panel" />
      <Skeleton className="h-80 rounded-panel" />
    </div>
  </div>
);

export const Notice: React.FC<{ tone?: Tone; icon?: LucideIcon; children: React.ReactNode; className?: string }> = ({
  tone = 'red',
  icon: Icon = AlertCircle,
  children,
  className,
}) => (
  <div role={tone === 'red' ? 'alert' : undefined} className={cx('flex items-start gap-2.5 rounded-control px-3.5 py-3 text-sm leading-relaxed', TONE[tone], className)}>
    <Icon className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
  </div>
);

export const Disclosure: React.FC<{ summary: React.ReactNode; children: React.ReactNode; className?: string; defaultOpen?: boolean }> = ({
  summary,
  children,
  className,
  defaultOpen,
}) => (
  <details open={defaultOpen} className={cx('group/disc', className)}>
    <summary className="flex list-none items-center gap-1.5 rounded-md py-1 text-[13px] font-medium text-muted transition-colors hover:text-ink">
      <ChevronRight className="size-3.5 shrink-0 transition-transform duration-200 group-open/disc:rotate-90" />
      {summary}
    </summary>
    <div className="pt-2">{children}</div>
  </details>
);

export const CheckList: React.FC<{ checks: Array<{ label: string; passed: boolean; pending?: boolean; detail?: string }> }> = ({ checks }) => (
  <ul className="space-y-2.5">
    {checks.map((c) => (
      <li key={c.label} className="flex items-start gap-2.5 text-sm">
        <span
          className={cx(
            'mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full',
            c.passed ? 'bg-positive-soft text-positive-ink' : c.pending ? 'bg-warn-soft' : 'bg-risk-soft text-risk-ink'
          )}
        >
          {c.passed ? <Check className="size-3" strokeWidth={2.75} /> : c.pending ? <span className="size-1.5 rounded-full bg-warn" /> : <X className="size-3" strokeWidth={2.75} />}
        </span>
        <span className="min-w-0">
          <span className="block leading-snug">{c.label}</span>
          {c.detail && <span className="mt-0.5 block text-[13px] leading-snug text-muted [overflow-wrap:anywhere]">{c.detail}</span>}
        </span>
      </li>
    ))}
  </ul>
);

export const toCheckItems = (checks: VerificationCheck[]) => checks.map((c) => ({ label: checkLabel(c.check), passed: c.passed }));

/* ---------- Controls ---------- */

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  label: string;
  size?: 'sm' | 'md';
}) {
  const id = useId();
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 rounded-control bg-[#eef1f6] p-[3px]">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={cx(
              'relative rounded-[9px] px-3 text-[13px] font-medium transition-colors duration-150',
              size === 'sm' ? 'h-7' : 'h-[34px]',
              active ? 'text-ink' : 'text-muted hover:text-ink'
            )}
          >
            {active && (
              <motion.span
                layoutId={id}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 rounded-[9px] bg-white shadow-[0_1px_3px_rgb(11_19_36/0.14)]"
              />
            )}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  tabs,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  tabs: Array<{ value: T; label: string; count?: number }>;
  label: string;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Keeps the active tab visible when the row scrolls on small screens.
    const row = list.current;
    const tab = row?.querySelector<HTMLElement>(`[data-tab="${value}"]`);
    if (row && tab) row.scrollLeft = tab.offsetLeft - row.offsetLeft - 24;
  }, [value]);
  const onKey = (e: React.KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.value === value);
    const next = tabs[(i + dir + tabs.length) % tabs.length];
    onChange(next.value);
    list.current?.querySelector<HTMLElement>(`[data-tab="${next.value}"]`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} ref={list} className="flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            role="tab"
            type="button"
            data-tab={t.value}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.value)}
            className={cx(
              'relative flex h-11 shrink-0 items-center gap-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:-outline-offset-2',
              active ? 'text-ink' : 'text-muted hover:text-ink'
            )}
          >
            {t.label}
            {t.count !== undefined && (
              <span className={cx('num rounded-full px-1.5 text-xs leading-5', active ? 'bg-brand-soft text-brand' : 'bg-[#f0f3f8] text-muted')}>{t.count}</span>
            )}
            {active && <motion.span layoutId={id} transition={{ duration: 0.22 }} className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand" />}
          </button>
        );
      })}
    </div>
  );
}

export const Field: React.FC<{
  label: string;
  flag?: 'missing' | 'uncertain';
  flagText?: string;
  hint?: string;
  children: React.ReactElement<Record<string, unknown>>;
  className?: string;
}> = ({ label, flag, flagText, hint, children, className }) => {
  const id = useId();
  const note = flag ? flagText : hint;
  return (
    <div className={cx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-ink">
        {label}
      </label>
      {React.cloneElement(children, { id, 'data-flag': flag, 'aria-describedby': note ? `${id}-note` : undefined, 'aria-invalid': flag === 'missing' || undefined })}
      {note && (
        <p id={`${id}-note`} className={cx('mt-1 text-xs', flag === 'missing' ? 'text-risk-ink' : flag === 'uncertain' ? 'text-warn-ink' : 'text-muted')}>
          {note}
        </p>
      )}
    </div>
  );
};

/* ---------- Overlays ---------- */

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';

function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const t = window.setTimeout(() => {
      const root = ref.current;
      if (root && !root.contains(document.activeElement)) (root.querySelector<HTMLElement>('[data-autofocus]') ?? root).focus();
    }, 20);
    const onKey = (e: KeyboardEvent) => {
      const root = ref.current;
      if (!root) return;
      // Only the topmost overlay reacts.
      const all = document.querySelectorAll('[data-overlay]');
      if (all[all.length - 1] !== root) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab') {
        const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === root)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open]);

  return ref;
}

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
  variant?: 'modal' | 'drawer';
}

export const Overlay: React.FC<OverlayProps> = ({ open, onClose, title, description, children, footer, width, variant = 'modal' }) => {
  const ref = useOverlay(open, onClose);
  const id = useId();
  const drawer = variant === 'drawer';
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className={cx('fixed inset-0 z-[70] flex', drawer ? 'justify-end' : 'items-end justify-center sm:items-center sm:p-6')}>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="absolute inset-0 bg-ink/30"
          />
          <motion.div
            ref={ref}
            data-overlay
            role="dialog"
            aria-modal="true"
            aria-labelledby={id}
            tabIndex={-1}
            initial={drawer ? { x: 48, opacity: 0 } : { y: 16, opacity: 0 }}
            animate={drawer ? { x: 0, opacity: 1 } : { y: 0, opacity: 1 }}
            exit={drawer ? { x: 48, opacity: 0 } : { y: 10, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            style={{ maxWidth: width ?? (drawer ? 480 : 500) }}
            className={cx(
              'relative flex w-full flex-col bg-white shadow-float outline-none',
              drawer ? 'h-full border-l border-line' : 'max-h-[92dvh] rounded-t-[18px] sm:rounded-[18px]'
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <h2 id={id} className="text-[17px] font-semibold tracking-[-0.015em]">
                  {title}
                </h2>
                {description && <div className="mt-1 text-sm leading-relaxed text-muted">{description}</div>}
              </div>
              <IconButton icon={X} label="Close" onClick={onClose} className="-mr-2 -mt-1" />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4 sm:px-6">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};

/** Definition rows used across drawers and panels. */
export const Rows: React.FC<{ rows: Array<[string, React.ReactNode] | null | false>; className?: string }> = ({ rows, className }) => (
  <dl className={cx('divide-y divide-line text-sm', className)}>
    {rows.filter(Boolean).map((r) => {
      const [k, v] = r as [string, React.ReactNode];
      return (
        <div key={k} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className="shrink-0 text-muted">{k}</dt>
          <dd className="min-w-0 text-right font-medium [overflow-wrap:anywhere]">{v}</dd>
        </div>
      );
    })}
  </dl>
);
