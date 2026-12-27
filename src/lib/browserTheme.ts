import type { UserWorkspacePreferences } from '../types/enterprise.ts';

type Theme = NonNullable<UserWorkspacePreferences['theme']>;

function key(uid?: string) {
  return uid ? 'amu.theme.pending.' + uid : 'amu.theme.login';
}

export function readBrowserTheme(uid?: string): Theme | undefined {
  try {
    const value = localStorage.getItem(key(uid));
    if (value === 'light' || value === 'dark' || value === 'system') return value;
  } catch {
    // Browser storage can be unavailable in private browsing.
  }
}

export function storeBrowserTheme(theme: Theme | null, uid?: string) {
  try {
    if (theme) localStorage.setItem(key(uid), theme);
    else localStorage.removeItem(key(uid));
  } catch {
    // In-memory theme switching still works.
  }
}
