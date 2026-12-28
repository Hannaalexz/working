import { createContext, useContext } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import type { UserWorkspacePreferences } from '../../types/enterprise.ts';

export type Theme = NonNullable<UserWorkspacePreferences['theme']>;
export const ThemeContext = createContext<Theme>('light');

const options = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const;

export function ThemePicker({ value, onChange, disabled }: {
  value?: Theme;
  onChange: (value: Theme) => void;
  disabled?: boolean;
}) {
  const current = useContext(ThemeContext);
  const selected = value ?? current;
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-2 text-xs font-semibold text-copy">Appearance</legend>
      <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-wash p-1">
        {options.map(({ value: mode, label, Icon }) => (
          <button
            key={mode}
            type="button"
            aria-pressed={selected === mode}
            onClick={() => onChange(mode)}
            className="flex flex-1 items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-xs font-medium text-muted hover:bg-mist aria-pressed:bg-brand-soft aria-pressed:text-brand-dark"
          >
            <Icon aria-hidden="true" className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>
      {selected === 'system' && (
        <p className="mt-1.5 text-[11px] text-muted">
          Follows your device&apos;s light or dark setting.
        </p>
      )}
    </fieldset>
  );
}
