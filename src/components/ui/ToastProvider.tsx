import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title?: string;
  message: string;
  durationMs: number;
  createdAt: number;
}

interface ToastContextValue {
  showToast: (tone: ToastTone, message: string, options?: { title?: string; durationMs?: number }) => void;
  success: (message: string, title?: string) => void;
  error: (message: string, title?: string) => void;
  warning: (message: string, title?: string) => void;
  info: (message: string, title?: string) => void;
  dismiss: (id: string) => void;
}

type ToastListener = (tone: ToastTone, message: string, options?: { title?: string; durationMs?: number }) => void;

const listeners = new Set<ToastListener>();
let lastSignature = '';
let lastTimestamp = 0;

function emitToast(
  tone: ToastTone,
  message: string,
  options?: { title?: string; durationMs?: number },
): void {
  const clean = String(message ?? '').trim();
  if (!clean) return;
  const signature = `${tone}:${options?.title ?? ''}:${clean}`;
  const now = Date.now();
  // Deduplicate rapid identical toasts fired within 600ms
  if (signature === lastSignature && now - lastTimestamp < 600) return;
  lastSignature = signature;
  lastTimestamp = now;
  for (const listener of listeners) {
    listener(tone, clean, options);
  }
}

/**
 * Global imperative toast helper usable from any component or utility.
 */
export const toast = {
  show: emitToast,
  success: (message: string, title?: string) => emitToast('success', message, { title }),
  error: (message: string, title?: string) => emitToast('error', message, { title }),
  warning: (message: string, title?: string) => emitToast('warning', message, { title }),
  info: (message: string, title?: string) => emitToast('info', message, { title }),
};

const ToastContext = createContext<ToastContextValue>({
  showToast: emitToast,
  success: toast.success,
  error: toast.error,
  warning: toast.warning,
  info: toast.info,
  dismiss: () => {},
});

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

const DEFAULT_TITLES: Record<ToastTone, string> = {
  success: 'Done',
  error: 'Something went wrong',
  warning: 'Heads up',
  info: 'Notice',
};

const TONE_STYLES: Record<
  ToastTone,
  {
    accent: string;
    iconWrap: string;
    bar: string;
    Icon: React.FC<{ className?: string }>;
  }
> = {
  success: {
    accent: 'border-l-success',
    iconWrap: 'bg-success-soft text-success-dark',
    bar: 'bg-success',
    Icon: CheckCircle2,
  },
  error: {
    accent: 'border-l-danger',
    iconWrap: 'bg-danger-soft text-danger',
    bar: 'bg-danger',
    Icon: XCircle,
  },
  warning: {
    accent: 'border-l-warning',
    iconWrap: 'bg-warning-soft text-warning',
    bar: 'bg-warning',
    Icon: AlertTriangle,
  },
  info: {
    accent: 'border-l-brand',
    iconWrap: 'bg-brand-soft text-brand-dark',
    bar: 'bg-brand',
    Icon: Info,
  },
};

function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const [paused, setPaused] = useState(false);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef<number>(item.durationMs);
  const startedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    if (paused) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
        remainingRef.current = Math.max(400, remainingRef.current - (Date.now() - startedAtRef.current));
      }
      return;
    }
    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => onDismiss(item.id), remainingRef.current);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [paused, item.id, onDismiss]);

  const style = TONE_STYLES[item.tone];
  const Icon = style.Icon;
  const heading = item.title || DEFAULT_TITLES[item.tone];

  return (
    <div
      role={item.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`amu-toast-card pointer-events-auto relative overflow-hidden rounded-xl border border-line border-l-4 ${style.accent} bg-surface shadow-lg`}
    >
      <div className="flex items-start gap-3 px-3.5 py-3">
        <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.iconWrap}`}>
          <Icon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1 pr-1">
          <p className="text-xs font-bold leading-snug text-ink">{heading}</p>
          <p className="mt-0.5 break-words text-xs leading-relaxed text-copy">{item.message}</p>
        </div>
        <button
          type="button"
          onClick={() => onDismiss(item.id)}
          aria-label="Dismiss notification"
          className="rounded-md p-1 text-muted transition-colors hover:bg-wash hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="h-0.5 w-full bg-wash">
        <div
          className={`amu-toast-progress h-full ${style.bar}`}
          style={{
            animationDuration: `${item.durationMs}ms`,
            animationPlayState: paused ? 'paused' : 'running',
          }}
        />
      </div>
    </div>
  );
}

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (tone: ToastTone, message: string, options?: { title?: string; durationMs?: number }) => {
      const clean = String(message ?? '').trim();
      if (!clean) return;
      const defaultDuration = tone === 'error' || tone === 'warning' ? 6500 : 4500;
      const next: ToastItem = {
        id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        tone,
        title: options?.title,
        message: clean,
        durationMs: options?.durationMs ?? defaultDuration,
        createdAt: Date.now(),
      };
      setItems((prev) => [next, ...prev].slice(0, 4));
    },
    [],
  );

  useEffect(() => {
    listeners.add(showToast);
    return () => {
      listeners.delete(showToast);
    };
  }, [showToast]);

  const value: ToastContextValue = {
    showToast,
    success: useCallback((message, title) => showToast('success', message, { title }), [showToast]),
    error: useCallback((message, title) => showToast('error', message, { title }), [showToast]),
    warning: useCallback((message, title) => showToast('warning', message, { title }), [showToast]),
    info: useCallback((message, title) => showToast('info', message, { title }), [showToast]),
    dismiss,
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed right-4 top-4 z-[9999] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
};
