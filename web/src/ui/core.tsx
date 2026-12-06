import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  LuCheck, LuX, LuClock, LuChevronDown, LuChevronLeft, LuChevronRight, LuChevronsUpDown, LuArrowUp, LuArrowDown, LuLoader, LuInbox, LuTriangleAlert,
  LuCircleCheck, LuInfo, LuCircleX, LuSearch, LuMinus, LuTrophy, LuCircleDashed, LuBan, LuPencil, LuCalendarClock, LuRotateCcw,
} from 'react-icons/lu';
import { cx, initials } from '../lib/format';
import { useOnClickOutside } from '../lib/hooks';
import { Link } from '../lib/router';

// ---------------- Buttons ----------------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle' | 'success';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-700 disabled:bg-brand-600/50',
  secondary: 'bg-white text-slate-700 border border-slate-300 shadow-xs hover:bg-slate-50 dark:bg-navy-850 dark:text-slate-200 dark:border-white/12 dark:hover:bg-navy-800',
  ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/6',
  danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700 disabled:bg-red-600/50',
  subtle: 'bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-brand-500/15 dark:text-brand-200',
  success: 'bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 disabled:bg-emerald-600/50',
};
export function Button({ variant = 'secondary', size = 'md', icon: Icon, loading, children, className, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: React.ComponentType<{ className?: string }>; loading?: boolean }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || loading}
      className={cx('inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm' ? 'h-8 px-2.5 text-[13px]' : size === 'lg' ? 'h-11 px-5 text-[15px]' : 'h-9 px-3.5 text-sm', VARIANTS[variant], className)}>
      {loading ? <LuLoader className="size-4 animate-spin" /> : Icon ? <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} /> : null}
      {children}
    </button>
  );
}
export function IconButton({ icon: Icon, label, className, tone, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: React.ComponentType<{ className?: string }>; label: string; tone?: 'danger' }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}
      className={cx('inline-flex size-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-white/8 dark:hover:text-white', tone === 'danger' && 'hover:bg-red-50 hover:text-red-600', className)}>
      <Icon className="size-4" />
    </button>
  );
}

// ---------------- Form fields ----------------
export function Field({ label, error, hint, children, className, required }: { label?: React.ReactNode; error?: string | null; hint?: React.ReactNode; children: React.ReactNode; className?: string; required?: boolean }) {
  // Associate the label with a single form control so screen readers (and getByLabel) can find it.
  const autoId = React.useId();
  let control = children;
  let htmlFor: string | undefined;
  if (label && React.isValidElement(children) && typeof children.type !== 'symbol') {
    const el = children as React.ReactElement<any>;
    htmlFor = el.props.id ?? autoId;
    if (!el.props.id) control = React.cloneElement(el, { id: htmlFor });
  }
  return (
    <div className={className}>
      {label && <label className="label" htmlFor={htmlFor}>{label}{required && <span className="ml-0.5 text-red-500">*</span>}</label>}
      {control}
      {error ? <p className="mt-1 text-xs font-medium text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...rest }, ref) {
  return <input ref={ref} {...rest} className={cx('field-input', invalid && 'border-red-400 focus:border-red-500 focus:ring-red-500/15', className)} />;
});
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} rows={3} {...rest} className={cx('field-input resize-y', className)} />;
});
export function Select({ className, children, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={cx('relative', className)}>
      <select {...rest} className="field-input appearance-none pr-8">{children}</select>
      <LuChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
export function Checkbox({ checked, onChange, label, className, disabled, indeterminate }: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; className?: string; disabled?: boolean; indeterminate?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate; }, [indeterminate]);
  return (
    <label className={cx('inline-flex cursor-pointer select-none items-center gap-2 text-sm', disabled && 'cursor-not-allowed opacity-60', className)}>
      <input ref={ref} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        className="size-4 rounded border-slate-300 accent-brand-600" />
      {label}
    </label>
  );
}
export function Toggle({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: React.ReactNode; description?: React.ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('flex cursor-pointer items-start justify-between gap-4', disabled && 'cursor-not-allowed opacity-60')}>
      <span>
        {label && <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">{label}</span>}
        {description && <span className="mt-0.5 block text-xs text-slate-500">{description}</span>}
      </span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={cx('relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-white/20')}>
        <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-4.5' : 'translate-x-0.5')} />
      </button>
    </label>
  );
}

export interface Option { value: string | number; label: string; sub?: string; color?: string; disabled?: boolean }
/** Searchable dropdown (combobox) with keyboard navigation. */
export function SearchSelect({ options, value, onChange, placeholder = 'Select…', clearable = true, className, disabled, onSearch, emptyText = 'No matches', invalid, ariaLabel }:
  { options: Option[]; value: string | number | null | undefined; onChange: (v: any, opt?: Option) => void; placeholder?: string; clearable?: boolean; className?: string; disabled?: boolean; onSearch?: (q: string) => void; emptyText?: string; invalid?: boolean; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useOnClickOutside(ref, () => setOpen(false), open);
  const selected = options.find((o) => String(o.value) === String(value));
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s ? options.filter((o) => o.label.toLowerCase().includes(s) || o.sub?.toLowerCase().includes(s)) : options;
    return list.slice(0, 200);
  }, [options, q]);
  useEffect(() => { setHi(0); }, [q, open]);
  const choose = (o: Option) => { if (o.disabled) return; onChange(o.value, o); setOpen(false); setQ(''); };
  return (
    <div ref={ref} className={cx('relative', className)}>
      <button type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel}
        onClick={() => { setOpen(!open); setTimeout(() => inputRef.current?.focus(), 10); }}
        className={cx('field-input flex items-center justify-between gap-2 text-left', invalid && 'border-red-400')}>
        <span className={cx('flex min-w-0 items-center gap-2 truncate', !selected && 'text-slate-400')}>
          {selected?.color && <span className="size-2.5 shrink-0 rounded-full" style={{ background: selected.color }} />}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <span className="flex items-center gap-1">
          {clearable && selected && !disabled && <span role="button" tabIndex={-1} aria-label="Clear" onClick={(e) => { e.stopPropagation(); onChange(null); }} className="rounded p-0.5 text-slate-400 hover:text-slate-700"><LuX className="size-3.5" /></span>}
          <LuChevronsUpDown className="size-4 text-slate-400" />
        </span>
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[240px] animate-fade-in overflow-hidden rounded-lg border border-line bg-white shadow-pop dark:border-white/10 dark:bg-navy-850">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2 dark:border-white/10">
            <LuSearch className="size-4 text-slate-400" />
            <input ref={inputRef} value={q} placeholder="Search…" className="w-full bg-transparent text-sm outline-none"
              onChange={(e) => { setQ(e.target.value); onSearch?.(e.target.value); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, filtered.length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                if (e.key === 'Enter' && filtered[hi]) { e.preventDefault(); choose(filtered[hi]); }
                if (e.key === 'Escape') setOpen(false);
              }} />
          </div>
          <ul role="listbox" className="max-h-64 overflow-auto py-1">
            {filtered.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">{emptyText}</li>}
            {filtered.map((o, i) => (
              <li key={String(o.value)} role="option" aria-selected={String(o.value) === String(value)} onMouseEnter={() => setHi(i)} onClick={() => choose(o)}
                className={cx('flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-sm', i === hi && 'bg-brand-50 dark:bg-white/6', o.disabled && 'cursor-not-allowed opacity-50')}>
                <span className="flex min-w-0 items-center gap-2">
                  {o.color && <span className="size-2.5 shrink-0 rounded-full" style={{ background: o.color }} />}
                  <span className="min-w-0"><span className="block truncate">{o.label}</span>{o.sub && <span className="block truncate text-xs text-slate-500">{o.sub}</span>}</span>
                </span>
                {String(o.value) === String(value) && <LuCheck className="size-4 shrink-0 text-brand-600" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
export function MultiSelect({ options, values, onChange, placeholder = 'Add…', className, onSearch }: { options: Option[]; values: (string | number)[]; onChange: (v: any[]) => void; placeholder?: string; className?: string; onSearch?: (q: string) => void }) {
  const remaining = options.filter((o) => !values.map(String).includes(String(o.value)));
  return (
    <div className={className}>
      {values.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {values.map((v) => { const o = options.find((x) => String(x.value) === String(v)); return (
            <span key={String(v)} className="inline-flex items-center gap-1 rounded-md bg-brand-50 py-0.5 pl-2 pr-1 text-xs font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200">
              {o?.label ?? String(v)}
              <button type="button" aria-label="Remove" onClick={() => onChange(values.filter((x) => String(x) !== String(v)))} className="rounded p-0.5 hover:bg-brand-100 dark:hover:bg-white/10"><LuX className="size-3" /></button>
            </span>); })}
        </div>
      )}
      <SearchSelect options={remaining} value={null} onChange={(v) => v != null && onChange([...values, v])} placeholder={placeholder} clearable={false} onSearch={onSearch} />
    </div>
  );
}

// ---------------- Display ----------------
type Tone = 'gray' | 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'yellow' | 'teal' | 'navy';
const TONES: Record<Tone, string> = {
  gray: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-white/8 dark:text-slate-300 dark:ring-white/10',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-500/15 dark:text-blue-200 dark:ring-blue-400/20',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:ring-emerald-400/20',
  red: 'bg-red-50 text-red-700 ring-red-200 dark:bg-red-500/15 dark:text-red-200 dark:ring-red-400/20',
  orange: 'bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-500/15 dark:text-orange-200 dark:ring-orange-400/20',
  purple: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:ring-violet-400/20',
  yellow: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-400/20',
  teal: 'bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-500/15 dark:text-teal-200 dark:ring-teal-400/20',
  navy: 'bg-navy-900 text-white ring-navy-800',
};
export function Badge({ tone = 'gray', children, className, icon: Icon, dot }: { tone?: Tone; children: React.ReactNode; className?: string; icon?: React.ComponentType<{ className?: string }>; dot?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {Icon && <Icon className="size-3" />}{children}
    </span>
  );
}
const STATUS_TONE: Record<string, Tone> = {
  // assignment
  Accepted: 'green', Declined: 'red', Pending: 'orange', Offered: 'orange', Draft: 'gray', Unassigned: 'gray', Removed: 'gray', Reassigned: 'gray', Canceled: 'gray', Completed: 'blue',
  // game
  Scheduled: 'gray', Assigning: 'yellow', 'Partially Assigned': 'yellow', 'Fully Assigned': 'blue', Published: 'teal', Confirmed: 'green', 'In Progress': 'purple', Postponed: 'orange', Abandoned: 'red',
  // payments
  Estimated: 'gray', 'Pending Match Completion': 'gray', 'Pending Approval': 'orange', Approved: 'blue', Processing: 'teal', Paid: 'green', 'On Hold': 'yellow', Disputed: 'red',
  // certs
  Active: 'green', 'Expiring Soon': 'orange', Expired: 'red', 'Pending Verification': 'yellow', Suspended: 'red', Inactive: 'gray',
  // reports
  Submitted: 'blue', 'Correction Requested': 'orange', Returned: 'red',
  // accounts
  active: 'green', inactive: 'gray', suspended: 'red', pending: 'yellow',
  // assessments
  Assigned: 'orange', Acknowledged: 'green', upcoming: 'blue', in_progress: 'purple', completed: 'green', canceled: 'gray',
};
const STATUS_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  Accepted: LuCheck, Declined: LuX, Pending: LuClock, Offered: LuClock, Draft: LuPencil, Unassigned: LuCircleDashed, Canceled: LuBan, Completed: LuCircleCheck, Paid: LuCheck, Expired: LuTriangleAlert, Disputed: LuTriangleAlert,
};
export function StatusBadge({ status, className }: { status: string | null | undefined; className?: string }) {
  if (!status) return <span className="text-slate-400">—</span>;
  const label = status.length < 14 && /^[a-z_]+$/.test(status) ? status.replace('_', ' ').replace(/^\w/, (m) => m.toUpperCase()) : status;
  return <Badge tone={STATUS_TONE[status] ?? 'gray'} icon={STATUS_ICON[status]} className={className}>{label}</Badge>;
}
/** Large assignment state icon: green check / red X / orange clock. */
export function AssignmentIcon({ status, className }: { status: string; className?: string }) {
  const s = status;
  if (s === 'Accepted' || s === 'Completed') return <span className={cx('inline-flex size-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300', className)} title={s}><LuCheck className="size-3.5" strokeWidth={3} /></span>;
  if (s === 'Declined') return <span className={cx('inline-flex size-5 items-center justify-center rounded-full bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300', className)} title={s}><LuX className="size-3.5" strokeWidth={3} /></span>;
  if (s === 'Pending' || s === 'Offered') return <span className={cx('inline-flex size-5 items-center justify-center rounded-full bg-orange-100 text-orange-600 dark:bg-orange-500/20 dark:text-orange-300', className)} title="Pending response"><LuClock className="size-3.5" strokeWidth={2.5} /></span>;
  if (s === 'Draft') return <span className={cx('inline-flex size-5 items-center justify-center rounded-full bg-slate-100 text-slate-500 dark:bg-white/10', className)} title="Draft (not published)"><LuPencil className="size-3" /></span>;
  return <span className={cx('inline-flex size-5 items-center justify-center rounded-full border border-dashed border-slate-300 text-slate-300 dark:border-white/20', className)} title="Open"><LuMinus className="size-3" /></span>;
}
export function PlayoffBadge() { return <Badge tone="purple" icon={LuTrophy}>Playoff</Badge>; }

export function Avatar({ name, color, size = 32, className }: { name: string; color?: string | null; size?: number; className?: string }) {
  return (
    <span className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ring-2 ring-white dark:ring-navy-900', className)}
      style={{ width: size, height: size, fontSize: size * 0.38, background: color || '#475569' }} aria-hidden>{initials(name || '?')}</span>
  );
}
export function Card({ children, className, ...rest }: React.HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('card', className)}>{children}</div>; }
export function CardHeader({ title, subtitle, actions, className, icon: Icon }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; className?: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div className={cx('flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5 dark:border-white/8', className)}>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-slate-900 dark:text-white">{Icon && <Icon className="size-4 text-slate-400" />}{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export function PageHeader({ title, subtitle, actions, crumbs, badge }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; crumbs?: { label: string; to?: string }[]; badge?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {crumbs && (
          <nav className="mb-1.5 flex items-center gap-1 text-xs text-slate-500" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <React.Fragment key={i}>
                {i > 0 && <LuChevronRight className="size-3" />}
                {c.to ? <Link to={c.to} className="hover:text-slate-800 dark:hover:text-white">{c.label}</Link> : <span>{c.label}</span>}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="flex flex-wrap items-center gap-2.5 font-display text-[22px] font-semibold tracking-tight text-slate-900 dark:text-white">{title}{badge}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
export function StatTile({ label, value, icon: Icon, tone = 'blue', sub, to, loading }: { label: string; value: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; tone?: 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'slate' | 'teal'; sub?: React.ReactNode; to?: string; loading?: boolean }) {
  const toneCls: Record<string, string> = { blue: 'text-blue-600 bg-blue-50 dark:bg-blue-500/15', green: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-500/15', red: 'text-red-600 bg-red-50 dark:bg-red-500/15', orange: 'text-orange-600 bg-orange-50 dark:bg-orange-500/15', purple: 'text-violet-600 bg-violet-50 dark:bg-violet-500/15', slate: 'text-slate-600 bg-slate-100 dark:bg-white/8', teal: 'text-teal-600 bg-teal-50 dark:bg-teal-500/15' };
  const inner = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[12px] font-medium leading-snug text-slate-500 dark:text-slate-400">{label}</p>
        {loading ? <div className="skeleton mt-2 h-7 w-20" /> : <p className="mt-1 font-display text-[24px] font-semibold leading-tight tracking-tight tabular text-slate-900 dark:text-white">{value}</p>}
        {sub && <p className="mt-1 line-clamp-2 text-xs leading-snug text-slate-500">{sub}</p>}
      </div>
      {Icon && <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-lg', toneCls[tone])}><Icon className="size-[18px]" /></span>}
    </div>
  );
  return to ? <Link to={to} className="card block h-full px-4 py-3.5 transition hover:-translate-y-px hover:shadow-pop">{inner}</Link> : <div className="card h-full px-4 py-3.5">{inner}</div>;
}
export function ProgressBar({ value, tone, className, showLabel }: { value: number | null | undefined; tone?: 'auto' | 'blue'; className?: string; showLabel?: boolean }) {
  const v = Math.max(0, Math.min(100, Number(value ?? 0)));
  const color = tone === 'blue' ? 'bg-brand-600' : v >= 90 ? 'bg-emerald-500' : v >= 60 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className={cx('flex items-center gap-2', className)}>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10"><div className={cx('h-full rounded-full transition-all', color)} style={{ width: `${v}%` }} /></div>
      {showLabel && <span className="w-10 text-right text-xs tabular text-slate-600 dark:text-slate-300">{value == null ? '—' : `${Math.round(v)}%`}</span>}
    </div>
  );
}
export function Tabs({ tabs, value, onChange, className }: { tabs: { key: string; label: React.ReactNode; count?: number | null; icon?: React.ComponentType<{ className?: string }> }[]; value: string; onChange: (k: string) => void; className?: string }) {
  return (
    <div className={cx('-mb-px flex gap-1 overflow-x-auto border-b border-line dark:border-white/8', className)} role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx('inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition',
            value === t.key ? 'border-brand-600 text-brand-700 dark:text-brand-200' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-white')}>
          {t.icon && <t.icon className="size-4" />}{t.label}
          {t.count != null && <span className={cx('rounded-full px-1.5 text-[11px] tabular', value === t.key ? 'bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-200' : 'bg-slate-100 text-slate-600 dark:bg-white/8 dark:text-slate-300')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
export function Segmented({ options, value, onChange, size = 'md' }: { options: { value: string; label: React.ReactNode; icon?: React.ComponentType<{ className?: string }> }[]; value: string; onChange: (v: string) => void; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-white/6" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cx('inline-flex items-center gap-1.5 rounded-md font-medium transition', size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-[13px]',
            value === o.value ? 'bg-white text-slate-900 shadow-sm dark:bg-navy-700 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:hover:text-white')}>
          {o.icon && <o.icon className="size-3.5" />}{o.label}
        </button>
      ))}
    </div>
  );
}
export function Skeleton({ className }: { className?: string }) { return <div className={cx('skeleton', className)} />; }
export function EmptyState({ icon: Icon = LuInbox, title, body, action, className }: { icon?: React.ComponentType<{ className?: string }>; title: string; body?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-white/6"><Icon className="size-5" /></span>
      <p className="font-medium text-slate-800 dark:text-slate-100">{title}</p>
      {body && <p className="mt-1 max-w-sm text-sm text-slate-500">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
export function ErrorState({ error, onRetry, className }: { error: { message: string; status?: number } | null; onRetry?: () => void; className?: string }) {
  if (!error) return null;
  return (
    <div className={cx('flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50/60 px-6 py-10 text-center dark:border-red-500/20 dark:bg-red-500/5', className)} role="alert">
      <LuTriangleAlert className="mb-2 size-6 text-red-500" />
      <p className="font-medium text-red-800 dark:text-red-200">{error.status === 403 ? 'Access restricted' : error.status === 404 ? 'Not found' : 'Something went wrong'}</p>
      <p className="mt-1 max-w-md text-sm text-red-700/80 dark:text-red-200/70">{error.message}</p>
      {onRetry && error.status !== 403 && error.status !== 404 && <Button className="mt-4" size="sm" icon={LuRotateCcw} onClick={onRetry}>Try again</Button>}
    </div>
  );
}
export function Spinner({ className }: { className?: string }) { return <LuLoader className={cx('size-4 animate-spin text-slate-400', className)} />; }
export function Kbd({ children }: { children: React.ReactNode }) { return <kbd className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:border-white/15 dark:bg-white/5">{children}</kbd>; }
export function Section({ title, description, children, actions }: { title: string; description?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="grid gap-6 border-b border-line py-6 last:border-0 md:grid-cols-[260px_1fr] dark:border-white/8">
      <div><h3 className="font-semibold text-slate-900 dark:text-white">{title}</h3>{description && <p className="mt-1 text-sm text-slate-500">{description}</p>}{actions && <div className="mt-3">{actions}</div>}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
export function KeyValue({ items, className, cols = 2 }: { items: [React.ReactNode, React.ReactNode][]; className?: string; cols?: number }) {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3', cols === 3 ? 'sm:grid-cols-3' : cols === 1 ? '' : 'sm:grid-cols-2', className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0"><dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{k}</dt><dd className="mt-0.5 break-words text-sm text-slate-800 dark:text-slate-100">{v ?? '—'}</dd></div>
      ))}
    </dl>
  );
}

// ---------------- Table ----------------
export interface Column<T> { key: string; header: React.ReactNode; render?: (row: T) => React.ReactNode; sortable?: boolean; className?: string; headerClassName?: string; width?: string | number }
export function DataTable<T extends Record<string, any>>({ columns, rows, loading, error, onRetry, empty, sort, dir, onSort, selectable, selected, onSelect, rowKey = 'id', onRowClick, dense, rowClassName, footer }: {
  columns: Column<T>[]; rows: T[] | null | undefined; loading?: boolean; error?: any; onRetry?: () => void; empty?: React.ReactNode; sort?: string; dir?: string; onSort?: (key: string) => void;
  selectable?: boolean; selected?: Set<any>; onSelect?: (s: Set<any>) => void; rowKey?: string; onRowClick?: (row: T) => void; dense?: boolean; rowClassName?: (row: T) => string; footer?: React.ReactNode;
}) {
  const list = rows ?? [];
  const allSel = selectable && list.length > 0 && list.every((r) => selected?.has(r[rowKey]));
  const someSel = selectable && list.some((r) => selected?.has(r[rowKey]));
  if (error) return <div className="p-4"><ErrorState error={error} onRetry={onRetry} /></div>;
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead className="table-head">
          <tr>
            {selectable && (
              <th className="w-10 border-b border-line px-3 py-2.5 dark:border-white/8">
                <Checkbox checked={!!allSel} indeterminate={!allSel && !!someSel} onChange={(v) => {
                  const s = new Set(selected);
                  list.forEach((r) => (v ? s.add(r[rowKey]) : s.delete(r[rowKey])));
                  onSelect?.(s);
                }} />
              </th>
            )}
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width }} className={cx('border-b border-line px-3 py-2.5 dark:border-white/8', c.headerClassName)} aria-sort={sort === c.key ? (dir === 'desc' ? 'descending' : 'ascending') : undefined}>
                {c.sortable && onSort ? (
                  <button type="button" onClick={() => onSort(c.key)} className="inline-flex items-center gap-1 uppercase hover:text-slate-800 dark:hover:text-white">
                    {c.header}{sort === c.key ? (dir === 'desc' ? <LuArrowDown className="size-3" /> : <LuArrowUp className="size-3" />) : <LuChevronsUpDown className="size-3 opacity-40" />}
                  </button>
                ) : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading && !list.length && Array.from({ length: 8 }).map((_, i) => (
            <tr key={i}>{selectable && <td className="px-3 py-3" />}{columns.map((c) => <td key={c.key} className="px-3 py-3"><Skeleton className="h-4 w-full max-w-[160px]" /></td>)}</tr>
          ))}
          {!loading && list.length === 0 && <tr><td colSpan={columns.length + (selectable ? 1 : 0)}>{empty ?? <EmptyState title="No results" body="Try adjusting your filters." />}</td></tr>}
          {list.map((r) => (
            <tr key={r[rowKey]} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('border-b border-line/70 transition-colors last:border-0 dark:border-white/5', onRowClick && 'cursor-pointer hover:bg-slate-50/80 dark:hover:bg-white/3', selected?.has(r[rowKey]) && 'bg-brand-50/60 dark:bg-brand-500/8', loading && 'opacity-60', rowClassName?.(r))}>
              {selectable && (
                <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                  <Checkbox checked={!!selected?.has(r[rowKey])} onChange={(v) => { const s = new Set(selected); v ? s.add(r[rowKey]) : s.delete(r[rowKey]); onSelect?.(s); }} />
                </td>
              )}
              {columns.map((c) => <td key={c.key} className={cx('px-3 align-middle', dense ? 'py-1.5' : 'py-2.5', c.className)}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {footer}
    </div>
  );
}
export function Pagination({ page, pageSize, total, onPage, onPageSize }: { page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize?: (n: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[13px] text-slate-500 dark:border-white/8">
      <span className="tabular">Showing <b className="font-semibold text-slate-700 dark:text-slate-200">{from.toLocaleString()}–{to.toLocaleString()}</b> of <b className="font-semibold text-slate-700 dark:text-slate-200">{total.toLocaleString()}</b></span>
      <div className="flex items-center gap-2">
        {onPageSize && (
          <select aria-label="Rows per page" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="rounded-md border border-line bg-transparent px-1.5 py-1 text-xs dark:border-white/10">
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
          </select>
        )}
        <IconButton icon={LuChevronLeft} label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
        <span className="tabular">Page {page} of {pages}</span>
        <IconButton icon={LuChevronRight} label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} />
      </div>
    </div>
  );
}

// ---------------- Modal / Confirm / Toast ----------------
export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', icon: Icon }: { open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'; icon?: React.ComponentType<{ className?: string }> }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    setTimeout(() => { const el = panel.current?.querySelector<HTMLElement>('input, select, textarea, [data-autofocus]') ?? panel.current; el?.focus(); }, 20);
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; prev?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl', full: 'max-w-[1400px]' }[size];
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 animate-fade-in bg-navy-950/50 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={panel} tabIndex={-1} className={cx('relative flex max-h-[92vh] w-full animate-slide-up flex-col overflow-hidden rounded-t-2xl bg-white shadow-pop outline-none sm:rounded-2xl dark:bg-navy-900', w)}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 dark:border-white/8">
          <div className="flex min-w-0 items-start gap-3">
            {Icon && <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 dark:bg-brand-500/15"><Icon className="size-4" /></span>}
            <div className="min-w-0"><h2 id={id} className="font-display text-base font-semibold text-slate-900 dark:text-white">{title}</h2>{subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}</div>
          </div>
          <IconButton icon={LuX} label="Close dialog" onClick={onClose} />
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-slate-50/70 px-5 py-3 dark:border-white/8 dark:bg-navy-850/60">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmOpts { title: string; body?: React.ReactNode; confirmLabel?: string; tone?: 'danger' | 'primary'; reason?: 'required' | 'optional'; reasonLabel?: string; typeToConfirm?: string }
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<{ ok: boolean; reason: string }>>(async () => ({ ok: false, reason: '' }));
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (r: { ok: boolean; reason: string }) => void }) | null>(null);
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const confirm = useCallback((o: ConfirmOpts) => new Promise<{ ok: boolean; reason: string }>((resolve) => { setReason(''); setTyped(''); setState({ ...o, resolve }); }), []);
  const close = (ok: boolean) => { state?.resolve({ ok, reason: reason.trim() }); setState(null); };
  const blocked = (state?.reason === 'required' && reason.trim().length < 3) || (!!state?.typeToConfirm && typed !== state.typeToConfirm);
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Modal open={!!state} onClose={() => close(false)} title={state?.title} size="sm" icon={state?.tone === 'danger' ? LuTriangleAlert : LuInfo}
        footer={<><Button onClick={() => close(false)}>Cancel</Button><Button variant={state?.tone === 'danger' ? 'danger' : 'primary'} disabled={blocked} onClick={() => close(true)}>{state?.confirmLabel ?? 'Confirm'}</Button></>}>
        {state?.body && <div className="text-sm text-slate-600 dark:text-slate-300">{state.body}</div>}
        {state?.reason && (
          <Field label={state.reasonLabel ?? (state.reason === 'required' ? 'Reason (required)' : 'Reason (optional)')} className="mt-4">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Documented in the audit log" />
          </Field>
        )}
        {state?.typeToConfirm && (
          <Field label={<>Type <span className="font-mono text-red-600">{state.typeToConfirm}</span> to confirm</>} className="mt-4">
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
        )}
      </Modal>
    </ConfirmCtx.Provider>
  );
}
export function useConfirm() { return useContext(ConfirmCtx); }

interface Toast { id: number; kind: 'success' | 'error' | 'info'; title: string; body?: string; action?: { label: string; onClick: () => void } }
const ToastCtx = createContext<{ success: (t: string, b?: string) => void; error: (t: string | Error, b?: string) => void; info: (t: string, b?: string, action?: Toast['action']) => void }>(null as any);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x.slice(-4), { ...t, id }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), t.kind === 'error' ? 7000 : 4500);
  }, []);
  const api = useMemo(() => ({
    success: (title: string, body?: string) => push({ kind: 'success', title, body }),
    error: (t: string | Error, body?: string) => push({ kind: 'error', title: typeof t === 'string' ? t : t.message, body }),
    info: (title: string, body?: string, action?: Toast['action']) => push({ kind: 'info', title, body, action }),
  }), [push]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed bottom-4 right-4 z-[200] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="pointer-events-auto flex animate-slide-up items-start gap-3 rounded-xl border border-line bg-white p-3.5 shadow-pop dark:border-white/10 dark:bg-navy-850">
              {t.kind === 'success' ? <LuCircleCheck className="mt-0.5 size-5 shrink-0 text-emerald-500" /> : t.kind === 'error' ? <LuCircleX className="mt-0.5 size-5 shrink-0 text-red-500" /> : <LuInfo className="mt-0.5 size-5 shrink-0 text-brand-500" />}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">{t.title}</p>
                {t.body && <p className="mt-0.5 line-clamp-3 text-[13px] text-slate-500 dark:text-slate-400">{t.body}</p>}
                {t.action && <button className="mt-1.5 text-[13px] font-semibold text-brand-600" onClick={t.action.onClick}>{t.action.label}</button>}
              </div>
              <button aria-label="Dismiss" className="text-slate-400 hover:text-slate-700" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><LuX className="size-4" /></button>
            </div>
          ))}
        </div>, document.body)}
    </ToastCtx.Provider>
  );
}
export function useToast() { return useContext(ToastCtx); }

// ---------------- Menu ----------------
export function Menu({ trigger, items, align = 'right', width = 220 }: { trigger: (open: boolean) => React.ReactNode; items: ({ label: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; onClick?: () => void; to?: string; danger?: boolean; disabled?: boolean } | 'divider' | null | false)[]; align?: 'left' | 'right'; width?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOnClickOutside(ref, () => setOpen(false), open);
  return (
    <div ref={ref} className="relative inline-block">
      <div onClick={() => setOpen(!open)}>{trigger(open)}</div>
      {open && (
        <div role="menu" style={{ width }} className={cx('absolute z-50 mt-1.5 animate-fade-in overflow-hidden rounded-xl border border-line bg-white py-1 shadow-pop dark:border-white/10 dark:bg-navy-850', align === 'right' ? 'right-0' : 'left-0')}>
          {items.filter(Boolean).map((it, i) => it === 'divider' ? <div key={i} className="my-1 border-t border-line dark:border-white/8" /> : (() => {
            const x = it as Exclude<typeof it, 'divider' | null | false>;
            const cls = cx('flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition', x.disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-slate-50 dark:hover:bg-white/5', x.danger ? 'text-red-600' : 'text-slate-700 dark:text-slate-200');
            const content = <>{x.icon && <x.icon className="size-4 shrink-0 opacity-70" />}<span className="truncate">{x.label}</span></>;
            return x.to ? <Link key={i} to={x.to} role="menuitem" className={cls} onClick={() => setOpen(false)}>{content}</Link>
              : <button key={i} role="menuitem" type="button" disabled={x.disabled} className={cls} onClick={() => { setOpen(false); x.onClick?.(); }}>{content}</button>;
          })())}
        </div>
      )}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…', className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => { const t = setTimeout(() => { if (v !== value) onChange(v); }, 300); return () => clearTimeout(t); }, [v]); // eslint-disable-line
  return (
    <div className={cx('relative', className)}>
      <LuSearch className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
      <input type="search" value={v} autoFocus={autoFocus} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="field-input pl-9" />
    </div>
  );
}
export function FilterBar({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cx('flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 dark:border-white/8 [&>*]:min-w-[150px]', className)}>{children}</div>;
}
export function CompetitionChip({ name, color, className }: { name: string; color?: string | null; className?: string }) {
  return <span className={cx('inline-flex max-w-full items-center gap-1.5 truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[11.5px] font-semibold text-slate-700 dark:bg-white/8 dark:text-slate-200', className)}><span className="size-2 shrink-0 rounded-sm" style={{ background: color || '#64748b' }} />{name}</span>;
}
export function DateChip({ date }: { date: string | Date }) {
  const d = new Date(date);
  const p = new Intl.DateTimeFormat('en-US', { timeZone: (window as any).__orgTz || 'America/Phoenix', month: 'short', day: 'numeric', weekday: 'short' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value;
  return (
    <div className="flex w-11 shrink-0 flex-col items-center overflow-hidden rounded-lg border border-line bg-white text-center dark:border-white/10 dark:bg-navy-850">
      <span className="w-full bg-slate-100 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-500 dark:bg-white/6">{get('month')}</span>
      <span className="font-display text-base font-semibold leading-tight text-slate-800 dark:text-white">{get('day')}</span>
      <span className="pb-0.5 text-[9px] font-medium uppercase text-slate-400">{get('weekday')}</span>
    </div>
  );
}
export { LuCalendarClock };
