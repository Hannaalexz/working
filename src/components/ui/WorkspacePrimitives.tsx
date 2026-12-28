import { useId, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  LayoutGrid,
  Info,
  Search,
  SearchX,
  Upload,
  X,
} from 'lucide-react';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'coral';

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-mist text-copy border-line',
  info: 'bg-brand-soft text-brand-dark border-brand-line',
  success: 'bg-success-soft text-success-dark border-success/35',
  warning: 'bg-warning-soft text-warning border-line',
  danger: 'bg-danger-soft text-danger border-danger/35',
  coral: 'bg-brand-soft text-brand border-brand-line',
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
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium leading-tight whitespace-nowrap shrink-0 ${BADGE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  icon,
  title,
  subtitle,
  badge,
  actions,
}: {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="amu-page-header">
      <span className="amu-page-icon" aria-hidden="true">{icon ?? <LayoutGrid />}</span>
      <div className="amu-page-copy min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-bold tracking-tight text-white sm:text-xl">{title}</h1>
          {badge}
        </div>
        {subtitle && (
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/85">{subtitle}</p>
        )}
      </div>
      {actions && <div className="amu-page-actions flex min-w-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

const KPI_STYLE_MAP: Record<BadgeTone, { surface: string; iconBg: string; value: string; label: string; sub: string }> = {
  info: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-brand-soft text-brand',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-muted',
  },
  success: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-success-soft text-success',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-success',
  },
  warning: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-warning-soft text-warning',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-warning',
  },
  danger: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-danger-soft text-danger',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-danger',
  },
  coral: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-brand-soft text-brand',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-brand',
  },
  neutral: {
    surface: 'bg-surface border border-line',
    iconBg: 'bg-mist text-copy',
    value: 'text-ink',
    label: 'text-muted',
    sub: 'text-muted',
  },
};

export function KpiCard({
  label,
  value,
  subtext,
  icon,
  tone = 'neutral',
  featured = false,
  variant,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon?: ReactNode;
  tone?: BadgeTone;
  featured?: boolean;
  variant?: 'blue-teal' | 'coral';
}) {
  const isBright = featured || Boolean(variant);
  const brightClass = variant === 'coral' ? 'amu-kpi-coral' : 'amu-kpi-primary';
  const palette = KPI_STYLE_MAP[tone];

  return (
    <div
      className={`rounded-xl px-4 py-3.5 transition-colors ${
        isBright ? brightClass : palette.surface
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 text-xs font-medium ${
          isBright ? 'text-white/80' : palette.label
        }`}
      >
        <span className="flex items-center gap-2 truncate">
          {icon && (
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md ${
                isBright ? 'bg-white/15 text-white' : palette.iconBg
              }`}
            >
              {icon}
            </span>
          )}
          <span className="truncate">{label}</span>
        </span>
      </div>
      <div
        className={`mt-2 text-xl font-semibold tracking-tight tabular-nums ${
          isBright ? 'text-white' : palette.value
        }`}
      >
        {value}
      </div>
      {subtext && (
        <div
          className={`mt-1 text-xs leading-snug ${
            isBright ? 'text-white/75' : palette.sub
          }`}
        >
          {subtext}
        </div>
      )}
    </div>
  );
}

const SECTION_ACCENTS = {
  blue: 'bg-wash border-line',
  coral: 'bg-wash border-line',
  teal: 'bg-wash border-line',
  amber: 'bg-wash border-line',
  slate: 'bg-wash border-line',
} as const;

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  accent = 'blue',
  className = '',
}: {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  accent?: keyof typeof SECTION_ACCENTS;
  className?: string;
}) {
  return (
    <section className={`amu-section overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      {(title || actions) && (
        <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5 ${SECTION_ACCENTS[accent]}`}>
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function LoadingPanel({ label = 'Loading…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="space-y-3 rounded-xl border border-line bg-surface p-4"
      aria-label={label}
    >
      <div className="h-3.5 w-40 animate-pulse rounded bg-line" />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="h-14 animate-pulse rounded-lg bg-mist" />
        <div className="h-14 animate-pulse rounded-lg bg-mist" />
        <div className="h-14 animate-pulse rounded-lg bg-mist" />
      </div>
      <div className="h-24 animate-pulse rounded-lg bg-mist" />
      <p className="sr-only">{label}</p>
    </div>
  );
}

const NOTICE_STYLES: Record<'info' | 'warning' | 'error' | 'success', string> = {
  info: 'bg-mist border-line text-copy',
  warning: 'bg-warning-soft border-edge text-warning',
  error: 'bg-danger-soft border-danger/35 text-danger',
  success: 'bg-success-soft border-success/35 text-success-dark',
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
      className={`flex flex-col justify-between gap-2 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center ${NOTICE_STYLES[tone]} ${className}`}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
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
    <div className={`space-y-2 rounded-xl border border-dashed border-edge bg-wash px-5 py-8 text-center ${className}`}>
      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg bg-line text-copy">
        <SearchX className="h-4 w-4" />
      </div>
      {title && <div className="text-sm font-semibold text-ink">{title}</div>}
      {(description || children) && (
        <p className="mx-auto max-w-md text-xs leading-relaxed text-muted">{description ?? children}</p>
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
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-quiet" />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-edge bg-surface py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-quiet transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15 sm:text-[13px]"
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
        className="w-full rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15 sm:text-[13px]"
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
  items: Array<{ id: T; label: ReactNode; badge?: ReactNode; description?: string }>;
  onChange: (id: T) => void;
  className?: string;
}) {
  const activeItem = items.find((item) => item.id === activeId);
  return (
    <div className={`space-y-2 ${className}`}>
      <nav
        aria-label={label}
        className="flex flex-wrap min-w-0 gap-1 rounded-lg border border-line bg-mist p-1"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(item.id)}
              className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-md px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                active
                  ? 'bg-surface text-brand-dark shadow-sm'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`text-[11px] font-medium tabular-nums ${
                    active ? 'text-brand' : 'text-quiet'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {activeItem?.description && (
        <p className="px-0.5 text-xs text-muted">{activeItem.description}</p>
      )}
    </div>
  );
}

export function PaginationControls({
  page,
  pageCount,
  pageSize,
  totalItems,
  onPageChange,
  label = 'items',
  compact = false,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  label?: string;
  compact?: boolean;
}) {
  if (totalItems === 0) return null;

  if (compact) {
    if (pageCount <= 1) return null;
    return (
      <nav
        aria-label={`${label} pagination`}
        className="flex items-center justify-between gap-2 px-1 py-0.5"
      >
        <button
          type="button"
          aria-label={`Previous ${label} page`}
          title="Previous page"
          onClick={() => onPageChange(Math.max(0, page - 1))}
          disabled={page === 0}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-copy transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <span className="text-[11px] font-medium tabular-nums text-muted" aria-live="polite">
          {page + 1} / {pageCount}
        </span>
        <button
          type="button"
          aria-label={`Next ${label} page`}
          title="Next page"
          onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
          disabled={page >= pageCount - 1}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-copy transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </nav>
    );
  }

  const firstItem = totalItems === 0 ? 0 : page * pageSize + 1;
  const lastItem = Math.min(totalItems, (page + 1) * pageSize);

  return (
    <nav
      aria-label={`${label} pagination`}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-wash px-4 py-2.5"
    >
      <span className="text-xs font-medium text-muted tabular-nums" aria-live="polite">
        Showing {firstItem}–{lastItem} of {totalItems} {label}
      </span>
      {pageCount > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Previous ${label} page`}
            onClick={() => onPageChange(Math.max(0, page - 1))}
            disabled={page === 0}
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-copy transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </button>
          <span className="min-w-20 text-center text-xs font-medium tabular-nums text-muted">
            Page {page + 1} of {pageCount}
          </span>
          <button
            type="button"
            aria-label={`Next ${label} page`}
            onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
            disabled={page >= pageCount - 1}
            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-copy transition-colors hover:bg-mist disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </nav>
  );
}

export function DetailModal({
  title,
  subtitle,
  icon,
  badges,
  onClose,
  footer,
  children,
  maxWidth = 'max-w-4xl',
  titleId,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  badges?: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  maxWidth?: string;
  titleId?: string;
}) {
  const generatedId = useId();
  const headingId = titleId ?? generatedId;

  return (
    <div
      className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90vh] w-full ${maxWidth} flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line bg-wash px-6 py-4">
          <div className="flex min-w-0 items-start gap-3">
            {icon && (
              <span className="mt-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                {icon}
              </span>
            )}
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 id={headingId} className="break-words text-base font-bold text-ink">
                  {title}
                </h3>
                {badges}
              </div>
              {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-edge bg-surface text-muted transition-colors hover:bg-mist hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-wash px-6 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function FilePickerField({
  accept,
  selectedFilename,
  selectedFileSize,
  hint,
  buttonLabel = 'Choose file',
  disabled = false,
  onFileSelect,
  onClear,
  className = '',
}: {
  accept?: string;
  selectedFilename?: string;
  selectedFileSize?: number;
  hint?: string;
  buttonLabel?: string;
  disabled?: boolean;
  onFileSelect: (file: File) => void;
  onClear?: () => void;
  className?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = (file: File | null | undefined) => {
    if (!file || disabled) return;
    onFileSelect(file);
  };

  const handleClear = () => {
    if (inputRef.current) inputRef.current.value = '';
    onClear?.();
  };

  return (
    <div className={`relative ${className}`}>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(e) => handleFile(e.target.files?.[0])}
        className="sr-only"
      />
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFile(e.dataTransfer.files?.[0]);
        }}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-3.5 py-2.5 transition-colors ${
          dragging
            ? 'border-brand bg-brand-soft'
            : selectedFilename
              ? 'border-edge bg-brand-soft'
              : 'border-edge bg-wash hover:border-brand'
        } ${disabled ? 'opacity-60' : ''}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              selectedFilename ? 'bg-brand text-white' : 'bg-line text-copy'
            }`}
          >
            {selectedFilename ? <FileText className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            {selectedFilename ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="max-w-[260px] truncate text-xs font-semibold text-brand-dark">
                  {selectedFilename}
                </span>
                {selectedFileSize !== undefined && (
                  <span className="text-[11px] font-medium text-brand">
                    ({formatFileSize(selectedFileSize)})
                  </span>
                )}
              </div>
            ) : (
              <p className="text-xs font-medium text-copy">
                Drop a file here or click to browse
              </p>
            )}
            {hint && (
              <p className="mt-0.5 text-[11px] text-muted">{hint}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {selectedFilename && onClear && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Remove selected file"
              className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-copy transition-colors hover:bg-mist"
            >
              <X className="h-3.5 w-3.5" />
              Remove
            </button>
          )}
          <label
            htmlFor={inputId}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              disabled
                ? 'cursor-not-allowed border-line bg-mist text-quiet'
                : 'border-brand bg-brand text-white hover:bg-brand-dark'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            {selectedFilename ? 'Change file' : buttonLabel}
          </label>
        </div>
      </div>
    </div>
  );
}
