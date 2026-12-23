export const NOTIFICATION_READ_EVENT = 'amu:notifications-read-updated';

function storageKeyForUser(uid: string): string {
  return `amu_read_notifications_${uid || 'anon'}`;
}

export function loadReadNotificationIds(uid: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(uid));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map((v) => String(v))) : new Set();
  } catch {
    return new Set();
  }
}

export function saveReadNotificationIds(uid: string, ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      storageKeyForUser(uid),
      JSON.stringify(Array.from(ids).slice(-500)),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
  window.dispatchEvent(
    new CustomEvent(NOTIFICATION_READ_EVENT, { detail: { uid: uid || 'anon' } }),
  );
}

export function subscribeReadNotificationChanges(
  uid: string,
  onChange: (nextIds: Set<string>) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const targetKey = storageKeyForUser(uid);
  const handleCustom = (event: Event) => {
    const detail = (event as CustomEvent<{ uid?: string }>).detail;
    if (!detail || detail.uid === (uid || 'anon')) {
      onChange(loadReadNotificationIds(uid));
    }
  };
  const handleStorage = (event: StorageEvent) => {
    if (event.key === targetKey) {
      onChange(loadReadNotificationIds(uid));
    }
  };
  window.addEventListener(NOTIFICATION_READ_EVENT, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(NOTIFICATION_READ_EVENT, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
