import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Info, Search, SearchX } from 'lucide-react';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
  info: 'bg-blue-50 text-blue-700 border-blue-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-red-50 text-red-700 border-red-200',
};

export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${BADGE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  subtitle,
  badge,
  actions,
}: {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  icon,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: ReactNode;
  tone?: BadgeTone;
}) {
  const accentBorder =
    tone === 'warning'
      ? 'border-l-amber-500'
      : tone === 'danger'
        ? 'border-l-red-500'
        : tone === 'success'
          ? 'border-l-emerald-500'
          : tone === 'info'
            ? 'border-l-blue-600'
            : 'border-l-slate-300';

  return (
    <div className={`rounded-md border border-slate-200 border-l-4 ${accentBorder} bg-white px-3.5 py-3`}>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-600">
        <span className="truncate">{label}</span>
        {icon && <span className="text-slate-400 shrink-0">{icon}</span>}
      </div>
      <div className="mt-1.5 text-xl font-semibold tabular-nums text-slate-950">{value}</div>
      {subtext && <div className="mt-1 text-[11px] leading-snug text-slate-500">{subtext}</div>}
    </div>
  );
}

const NOTICE_STYLES: Record<'info' | 'warning' | 'error' | 'success', string> = {
  info: 'bg-blue-50 border-blue-200 text-blue-900',
  warning: 'bg-amber-50 border-amber-200 text-amber-900',
  error: 'bg-red-50 border-red-200 text-red-900',
  success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
};

export function SystemNotice({
  tone = 'info',
  title,
  children,
  action,
  className = '',
}: {
  tone?: 'info' | 'warning' | 'error' | 'success';
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const Icon =
    tone === 'error' || tone === 'warning'
      ? AlertCircle
      : tone === 'success'
        ? CheckCircle2
        : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-col justify-between gap-2 rounded-md border px-4 py-3 text-xs sm:flex-row sm:items-center ${NOTICE_STYLES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          {title && <div className="font-semibold">{title}</div>}
          <div className="leading-relaxed">{children}</div>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`space-y-2.5 rounded-md border border-dashed border-slate-300 bg-white p-6 text-center ${className}`}>
      <div className="mx-auto w-9 h-9 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center">
        <SearchX className="w-4 h-4" />
      </div>
      {title && <div className="text-sm font-semibold text-slate-900">{title}</div>}
      {(description || children) && (
        <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-500">{description ?? children}</p>
      )}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function SearchField({
  label,
  value,
  onChange,
  placeholder,
  className = '',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <label className={`relative block min-w-0 ${className}`}>
      <span className="sr-only">{label}</span>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

export interface SelectOption {
  value: string;
  label: ReactNode;
}

export function FilterSelect({
  label,
  value,
  onChange,
  options,
  className = '',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="sr-only">{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

export function ViewTabs<T extends string>({
  label,
  activeId,
  items,
  onChange,
  className = '',
}: {
  label: string;
  activeId: T;
  items: Array<{ id: T; label: ReactNode }>;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={`flex min-w-0 gap-1 overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-1 ${className}`}>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className={`inline-flex shrink-0 items-center justify-center gap-2 rounded px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              active
                ? 'bg-white text-blue-800 shadow-sm'
                : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}

export function PaginationControls({
  page,
  pageCount,
  pageSize,
  totalItems,
  onPageChange,
  label = 'items',
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  label?: string;
}) {
  if (totalItems === 0) return null;

  const firstItem = totalItems === 0 ? 0 : page * pageSize + 1;
  const lastItem = Math.min(totalItems, (page + 1) * pageSize);

  return (
    <nav
      aria-label={`${label} pagination`}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3"
    >
      <span className="text-xs text-slate-500" aria-live="polite">
        Showing {firstItem}–{lastItem} of {totalItems} {label}
      </span>
      {pageCount > 1 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={`Previous ${label} page`}
            onClick={() => onPageChange(Math.max(0, page - 1))}
            disabled={page === 0}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </button>
          <span className="min-w-20 text-center text-xs tabular-nums text-slate-600">
            Page {page + 1} of {pageCount}
          </span>
          <button
            type="button"
            aria-label={`Next ${label} page`}
            onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
            disabled={page >= pageCount - 1}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </nav>
  );
}
