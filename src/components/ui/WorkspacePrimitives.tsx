import { useId, useRef, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Info,
  Search,
  SearchX,
  Upload,
  X,
} from 'lucide-react';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'coral';

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-[#dde6f2] text-[#284061] border-[#bccbe0]',
  info: 'bg-[#d6e7ff] text-[#1748a8] border-[#a5c6fa]',
  success: 'bg-[#ccf3eb] text-[#066862] border-[#8cdbd0]',
  warning: 'bg-[#fdebb8] text-[#854d0e] border-[#f2cf70]',
  danger: 'bg-[#fdd6ce] text-[#9b2714] border-[#f3a89a]',
  coral: 'bg-[#ffe1d8] text-[#096e50] border-[#f7b19e]',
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
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold leading-tight whitespace-nowrap shrink-0 ${BADGE_CLASSES[tone]} ${className}`}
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
    <header className="flex flex-col gap-2.5 rounded-xl border border-[#b9cde8] bg-gradient-to-r from-[#eef4fc] via-[#e9f2fc] to-[#e4f5f2] px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-bold tracking-tight text-[#0e2647] sm:text-xl">{title}</h1>
          {badge}
        </div>
        {subtitle && (
          <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[#3c597d]">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

const KPI_STYLE_MAP: Record<BadgeTone, { surface: string; iconBg: string; value: string; label: string; wave: string; sub: string }> = {
  info: {
    surface: 'amu-kpi-info',
    iconBg: 'bg-[#2563eb] text-white',
    value: 'text-[#0d2d66]',
    label: 'text-[#1c4488]',
    wave: 'rgba(37, 99, 235, 0.14)',
    sub: 'text-[#31598f]',
  },
  success: {
    surface: 'amu-kpi-success',
    iconBg: 'bg-[#0aa89e] text-white',
    value: 'text-[#064a46]',
    label: 'text-[#0c6660]',
    wave: 'rgba(10, 168, 158, 0.16)',
    sub: 'text-[#1e6a65]',
  },
  warning: {
    surface: 'amu-kpi-warning',
    iconBg: 'bg-[#e69500] text-white',
    value: 'text-[#613705]',
    label: 'text-[#7c4a08]',
    wave: 'rgba(230, 149, 0, 0.16)',
    sub: 'text-[#784e14]',
  },
  danger: {
    surface: 'amu-kpi-danger',
    iconBg: 'bg-[#e5492d] text-white',
    value: 'text-[#6e1c10]',
    label: 'text-[#8c2718]',
    wave: 'rgba(229, 73, 45, 0.15)',
    sub: 'text-[#8b382a]',
  },
  coral: {
    surface: 'amu-card-coral',
    iconBg: 'bg-[#0ca678] text-white',
    value: 'text-[#0a4d3c]',
    label: 'text-[#0b5340]',
    wave: 'rgba(12, 166, 120, 0.16)',
    sub: 'text-[#1f6452]',
  },
  neutral: {
    surface: 'amu-kpi-neutral',
    iconBg: 'bg-[#334c6e] text-white',
    value: 'text-[#0f2544]',
    label: 'text-[#2c4668]',
    wave: 'rgba(51, 76, 110, 0.12)',
    sub: 'text-[#476182]',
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
      className={`relative overflow-hidden rounded-xl px-4 py-3.5 transition-transform duration-150 hover:-translate-y-0.5 ${
        isBright ? brightClass : palette.surface
      }`}
    >
      <div
        className={`relative z-10 flex items-center justify-between gap-2 text-xs font-semibold ${
          isBright ? 'text-white/95' : palette.label
        }`}
      >
        <span className="flex items-center gap-2 truncate">
          {icon && (
            <span
              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${
                isBright ? 'bg-white/22 text-white' : palette.iconBg
              }`}
            >
              {icon}
            </span>
          )}
          <span className="truncate">{label}</span>
        </span>
      </div>
      <div
        className={`relative z-10 mt-2 text-xl font-bold tracking-tight tabular-nums sm:text-[22px] ${
          isBright ? 'text-white' : palette.value
        }`}
      >
        {value}
      </div>
      {subtext && (
        <div
          className={`relative z-10 mt-1 text-[11px] font-medium leading-snug ${
            isBright ? 'text-white/85' : palette.sub
          }`}
        >
          {subtext}
        </div>
      )}
      <svg
        aria-hidden="true"
        viewBox="0 0 280 54"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full opacity-80"
      >
        <path
          d="M0,34 C40,12 80,48 128,26 C174,6 224,42 280,18 L280,54 L0,54 Z"
          fill={isBright ? 'rgba(255,255,255,0.22)' : palette.wave}
        />
      </svg>
    </div>
  );
}

const SECTION_ACCENTS = {
  blue: 'bg-[#e3edfc] border-[#b7cef0]',
  coral: 'bg-[#dcf6ea] border-[#9be0c1]',
  teal: 'bg-[#dcf3ef] border-[#9fdcd2]',
  amber: 'bg-[#fdefc7] border-[#edd080]',
  slate: 'bg-[#e2e9f4] border-[#bccbe0]',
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
    <section className={`amu-section-band overflow-hidden rounded-xl ${className}`}>
      {(title || actions) && (
        <div className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5 ${SECTION_ACCENTS[accent]}`}>
          <div className="min-w-0">
            {title && <h2 className="text-sm font-bold text-[#0e2647]">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-[#3f5b80]">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function LoadingPanel({ label = 'Loading authorized data…' }: { label?: string }) {
  return (
    <div
      role="status"
      className="amu-section-band space-y-3 rounded-xl p-4"
      aria-label={label}
    >
      <div className="h-3.5 w-40 animate-pulse rounded bg-[#c9d9ee]" />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="h-14 animate-pulse rounded-lg bg-[#d9e5f5]" />
        <div className="h-14 animate-pulse rounded-lg bg-[#d9e5f5]" />
        <div className="h-14 animate-pulse rounded-lg bg-[#d9e5f5]" />
      </div>
      <div className="h-24 animate-pulse rounded-lg bg-[#e3ecf7]" />
      <p className="sr-only">{label}</p>
    </div>
  );
}

const NOTICE_STYLES: Record<'info' | 'warning' | 'error' | 'success', string> = {
  info: 'bg-[#e3eefc] border-[#adc8f0] text-[#143d78]',
  warning: 'bg-[#fef2cf] border-[#efca6b] text-[#7a4607]',
  error: 'bg-[#fee6e0] border-[#f2a696] text-[#095944]',
  success: 'bg-[#daf5ef] border-[#8cdad0] text-[#075953]',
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
          {title && <div className="font-bold">{title}</div>}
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
    <div className={`space-y-2 rounded-xl border border-dashed border-[#a9c1df] bg-[#e6eef8] px-5 py-7 text-center ${className}`}>
      <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-lg bg-[#d1e1f6] text-[#2563eb]">
        <SearchX className="h-4 w-4" />
      </div>
      {title && <div className="text-sm font-semibold text-[#0e2647]">{title}</div>}
      {(description || children) && (
        <p className="mx-auto max-w-md text-xs leading-relaxed text-[#425e82]">{description ?? children}</p>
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
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#476b99]" />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="w-full rounded-lg border border-[#b4cae6] bg-[#f7fafe] py-1.5 pl-8 pr-3 text-xs text-[#0f2544] placeholder:text-[#6680a1] transition-colors focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 sm:text-[13px]"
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
        className="w-full rounded-lg border border-[#b4cae6] bg-[#f7fafe] px-2.5 py-1.5 text-xs font-medium text-[#0f2544] transition-colors focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 sm:text-[13px]"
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
        className="flex flex-wrap min-w-0 gap-2 rounded-xl border border-[#b9cde8] bg-[#e6eef8] p-2"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(item.id)}
              className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0ca678] ${
                active
                  ? 'border-[#1d4ed8] bg-[#2563eb] text-white shadow-sm'
                  : 'border-[#c3d5ec] bg-white text-[#1c3d69] hover:border-[#8eb2e0] hover:bg-[#f0f6fe] hover:text-[#0d2444]'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">{item.label}</span>
              {item.badge !== undefined && (
                <span
                  className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none ${
                    active
                      ? 'bg-white/25 text-white'
                      : 'bg-[#e3edfc] text-[#1748a8]'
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
        <p className="px-1 text-xs text-[#3f5b80]">{activeItem.description}</p>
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
      className="flex flex-wrap items-center justify-between gap-3 border-t border-[#c2d4ec] bg-[#e6eef8] px-4 py-2.5"
    >
      <span className="text-xs font-semibold text-[#3c597d] tabular-nums" aria-live="polite">
        Showing {firstItem}–{lastItem} of {totalItems} {label}
      </span>
      {pageCount > 1 && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Previous ${label} page`}
            onClick={() => onPageChange(Math.max(0, page - 1))}
            disabled={page === 0}
            className="inline-flex items-center gap-1 rounded-md border border-[#abc4e5] bg-[#f4f8fd] px-2.5 py-1 text-xs font-semibold text-[#1d4478] transition-colors hover:bg-[#dce8f8] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </button>
          <span className="min-w-20 text-center text-xs font-semibold tabular-nums text-[#2c4e7a]">
            Page {page + 1} of {pageCount}
          </span>
          <button
            type="button"
            aria-label={`Next ${label} page`}
            onClick={() => onPageChange(Math.min(pageCount - 1, page + 1))}
            disabled={page >= pageCount - 1}
            className="inline-flex items-center gap-1 rounded-md border border-[#abc4e5] bg-[#f4f8fd] px-2.5 py-1 text-xs font-semibold text-[#1d4478] transition-colors hover:bg-[#dce8f8] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </nav>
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
            ? 'border-[#2563eb] bg-[#e5f0ff]'
            : selectedFilename
              ? 'border-[#86d4b7] bg-[#f1fbf7]'
              : 'border-[#a7c2e6] bg-[#f8fbff] hover:border-[#2563eb] hover:bg-[#eff5ff]'
        } ${disabled ? 'opacity-60' : ''}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
              selectedFilename ? 'bg-[#0ca678] text-white' : 'bg-[#dceaff] text-[#1d4ed8]'
            }`}
          >
            {selectedFilename ? <FileText className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
          </span>
          <div className="min-w-0">
            {selectedFilename ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="max-w-[260px] truncate text-xs font-semibold text-[#0b5340]">
                  {selectedFilename}
                </span>
                {selectedFileSize !== undefined && (
                  <span className="text-[11px] font-medium text-[#2f7a62]">
                    ({formatFileSize(selectedFileSize)})
                  </span>
                )}
              </div>
            ) : (
              <p className="text-xs font-medium text-[#1e3a63]">
                Drop a file here or click to browse
              </p>
            )}
            {hint && (
              <p className="mt-0.5 text-[11px] text-[#526d91]">{hint}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {selectedFilename && onClear && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Remove selected file"
              className="inline-flex items-center gap-1 rounded-lg border border-[#b9d9cc] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#335a4c] transition-colors hover:bg-[#e8f6f0]"
            >
              <X className="h-3.5 w-3.5" />
              Remove
            </button>
          )}
          <label
            htmlFor={inputId}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              disabled
                ? 'cursor-not-allowed border-[#cbd7e6] bg-[#eef2f7] text-slate-400'
                : 'border-[#1d4ed8] bg-[#1d4ed8] text-white shadow-xs hover:bg-[#173f9e]'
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
