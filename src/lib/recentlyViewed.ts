export type RecentlyViewedKind = 'customer' | 'product' | 'quotation';

export interface RecentlyViewedItem {
  kind: RecentlyViewedKind;
  id: string;
  title: string;
  subtitle?: string;
  viewedAt: string;
}

const STORAGE_PREFIX = 'amu_recently_viewed_v1_';
const MAX_ITEMS = 12;

function storageKey(uid?: string): string {
  return `${STORAGE_PREFIX}${uid && uid.trim() ? uid.trim() : 'default'}`;
}

export function getRecentlyViewed(uid?: string): RecentlyViewedItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentlyViewedItem =>
        item &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        (item.kind === 'customer' || item.kind === 'product' || item.kind === 'quotation'),
    );
  } catch {
    return [];
  }
}

export function recordRecentlyViewed(
  uid: string | undefined,
  entry: Omit<RecentlyViewedItem, 'viewedAt'>,
): void {
  if (typeof window === 'undefined' || !entry.id || !entry.title) return;
  try {
    const existing = getRecentlyViewed(uid).filter(
      (item) => !(item.kind === entry.kind && item.id === entry.id),
    );
    const next: RecentlyViewedItem[] = [
      { ...entry, viewedAt: new Date().toISOString() },
      ...existing,
    ].slice(0, MAX_ITEMS);
    window.localStorage.setItem(storageKey(uid), JSON.stringify(next));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}
