import { AgentSettings } from './AgentSettings.tsx';
import { ThemeContext, ThemePicker, type Theme } from './ui/ThemePicker.tsx';
import React, { useContext, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  ExternalLink,
  Globe,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  formatSourceTypeLabel,
  loadWorkspaceSettings,
  makeWebsiteId,
  saveWorkspaceSettings,
  type ConfiguredTenderWebsite,
  type NotificationRetentionDays,
  type WorkspaceSettings,
} from '../lib/workspaceSettings.ts';
import { loadUserPreferences, saveUserPreferences } from '../services/enterpriseData.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AuthContext,
  ExternalOpportunitySourceType,
  UserWorkspacePreferences,
} from '../types/enterprise.ts';
import { PageHeader, ViewTabs } from './ui/WorkspacePrimitives.tsx';

export type WorkspaceSettingsTab = 'company' | 'websites' | 'notifications' | 'preferences' | 'agents';

interface WorkspaceSettingsViewProps {
  data: WorkspaceDataset;
  authContext: AuthContext;
  initialTab?: WorkspaceSettingsTab;
  onPreferencesUpdated?: (prefs: UserWorkspacePreferences) => void;
  onThemeChange?: (next: Theme) => void;
}

const SOURCE_TYPES: Array<{ value: ExternalOpportunitySourceType; label: string }> = [
  { value: 'government-tender', label: 'Government Tender' },
  { value: 'institutional-procurement', label: 'Institutional Notice' },
  { value: 'public-portal', label: 'Public Portal' },
  { value: 'corporate-announcement', label: 'Corporate Announcement' },
  { value: 'public-feed', label: 'RSS / JSON Feed' },
];

function safeHref(url: string): string | undefined {
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : undefined;
}

export const WorkspaceSettingsView: React.FC<WorkspaceSettingsViewProps> = ({
  data,
  authContext,
  initialTab = 'company',
  onPreferencesUpdated,
  onThemeChange,
}) => {
  const [activeTab, setActiveTab] = useState<WorkspaceSettingsTab>(initialTab);
  const [settings, setSettings] = useState<WorkspaceSettings>(() => loadWorkspaceSettings());
  const [savedNotice, setSavedNotice] = useState('');

  // Add Tender Website form state
  const [showAddSite, setShowAddSite] = useState(false);
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteUrl, setNewSiteUrl] = useState('');
  const [newSiteType, setNewSiteType] = useState<ExternalOpportunitySourceType>('government-tender');
  const [siteError, setSiteError] = useState('');

  // Personal Preferences (account-synced via existing UserPreferencesRepository)
  const [preferredBranchId, setPreferredBranchId] = useState('');
  const [defaultHorizonDays, setDefaultHorizonDays] = useState<7 | 30 | 60 | 90 | 180>(30);
  const activeTheme = useContext(ThemeContext);
  const [theme, setTheme] = useState<Theme>(activeTheme);
  useEffect(() => setTheme(activeTheme), [activeTheme]);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsMessage, setPrefsMessage] = useState('');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    let active = true;
    void loadUserPreferences(authContext.uid)
      .then((prefs) => {
        if (!active || !prefs) return;
        if (prefs.preferredBranchId) setPreferredBranchId(prefs.preferredBranchId);
        if (prefs.defaultHorizonDays && [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)) {
          setDefaultHorizonDays(prefs.defaultHorizonDays);
        }
      })
      .catch(() => {
        // Silently keep defaults if preferences are not yet saved
      });
    return () => {
      active = false;
    };
  }, [authContext.uid]);

  const authorizedBranches = useMemo(() => {
    if (authContext.allowAllBranches) return data.branches;
    const allowed = new Set(authContext.allowedBranchIds);
    return data.branches.filter((b) => allowed.has(b.id));
  }, [authContext.allowAllBranches, authContext.allowedBranchIds, data.branches]);

  function flashSaved(msg = 'Settings saved.') {
    setSavedNotice(msg);
    window.setTimeout(() => setSavedNotice(''), 2500);
  }

  function updateSettings(next: WorkspaceSettings, message?: string) {
    setSettings(next);
    saveWorkspaceSettings(next);
    flashSaved(message);
  }

  function handleSaveCompany(e: React.FormEvent) {
    e.preventDefault();
    updateSettings(
      {
        ...settings,
        companyName: settings.companyName.trim() || 'Sales Intelligence',
        defaultRegion: settings.defaultRegion.trim(),
        contactEmail: settings.contactEmail.trim(),
      },
      'Company details saved.',
    );
  }

  function handleAddWebsite(e: React.FormEvent) {
    e.preventDefault();
    const name = newSiteName.trim();
    const url = newSiteUrl.trim();
    if (!name || !url) {
      setSiteError('Enter both a name and a website link.');
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      setSiteError('Website link must start with https:// or http://');
      return;
    }
    setSiteError('');
    const nextSite: ConfiguredTenderWebsite = {
      id: makeWebsiteId(),
      name,
      url,
      sourceType: newSiteType,
      enabled: true,
    };
    updateSettings(
      { ...settings, tenderWebsites: [...settings.tenderWebsites, nextSite] },
      'Tender website added.',
    );
    setNewSiteName('');
    setNewSiteUrl('');
    setNewSiteType('government-tender');
    setShowAddSite(false);
  }

  function handleToggleWebsite(id: string) {
    updateSettings({
      ...settings,
      tenderWebsites: settings.tenderWebsites.map((site) =>
        site.id === id ? { ...site, enabled: !site.enabled } : site,
      ),
    });
  }

  function handleRemoveWebsite(id: string) {
    updateSettings(
      {
        ...settings,
        tenderWebsites: settings.tenderWebsites.filter((site) => site.id !== id),
      },
      'Website removed.',
    );
  }

  function handleToggleNotification(key: 'stockAlerts' | 'tenderAlerts' | 'customerAlerts' | 'quotationAlerts' | 'warrantyAlerts') {
    updateSettings({
      ...settings,
      notifications: {
        ...settings.notifications,
        [key]: !settings.notifications[key],
      },
    });
  }

  function handleChangeRetentionDays(days: NotificationRetentionDays) {
    updateSettings(
      {
        ...settings,
        notifications: {
          ...settings.notifications,
          retentionDays: days,
        },
      },
      days === 0 ? 'Keeping all notifications.' : `Auto-clearing notifications older than ${days} days.`,
    );
  }

  function handleClearOlderNow() {
    const days = settings.notifications.retentionDays;
    if (days <= 0) return;
    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    updateSettings(
      {
        ...settings,
        notifications: {
          ...settings.notifications,
          clearedBeforeIso: cutoffIso,
        },
      },
      `Cleared notifications older than ${days} days.`,
    );
  }

  function handleResetClearedHistory() {
    const { clearedBeforeIso: _ignored, ...rest } = settings.notifications;
    updateSettings(
      {
        ...settings,
        notifications: rest,
      },
      'Cleared history filter reset.',
    );
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefsSaving(true);
    setPrefsMessage('');
    try {
      const saved = await saveUserPreferences(authContext.uid, {
        ...(preferredBranchId ? { preferredBranchId } : {}),
        theme,
        defaultHorizonDays,
      });
      setPrefsMessage('Preferences saved.');
      onPreferencesUpdated?.(saved);
    } catch {
      setPrefsMessage('Could not save preferences right now.');
    } finally {
      setPrefsSaving(false);
    }
  }

  const enabledSitesCount = settings.tenderWebsites.filter((s) => s.enabled).length;

  return (
    <div className="amu-settings">
      <PageHeader
        icon={<SlidersHorizontal />}
        title="Settings"
        subtitle="Manage your company, agents, alerts and preferences."
        actions={
          savedNotice ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft px-3 py-1.5 text-xs font-medium text-brand">
              <Check className="h-3.5 w-3.5" />
              {savedNotice}
            </span>
          ) : undefined
        }
      />

      <ViewTabs
        label="Settings sections"
        activeId={activeTab}
        onChange={setActiveTab}
        items={[
          {
            id: 'company',
            label: (
              <>
                <Building2 className="h-3.5 w-3.5" />
                Company
              </>
            ),
          },
          {
            id: 'websites',
            label: (
              <>
                <Globe className="h-3.5 w-3.5" />
                Tender Websites
              </>
            ),
            badge: enabledSitesCount,
          },
          {
            id: 'notifications',
            label: (
              <>
                <Bell className="h-3.5 w-3.5" />
                Notifications
              </>
            ),
          },
          { id: 'agents', label: 'Agents' },
          {
            id: 'preferences',
            label: (
              <>
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Preferences
              </>
            ),
          },
        ]}
      />

      {activeTab === 'agents' && <AgentSettings canEdit={authContext.permissions.manageUsersAndIntegrations} />}

      {/* COMPANY */}
      {activeTab === 'company' && (
        <form
          onSubmit={handleSaveCompany}
          className="space-y-5 rounded-xl border border-line bg-surface p-4 sm:p-6"
        >
          <h2 className="amu-form-heading"><Building2 />Company details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Company Name
              <input
                type="text"
                value={settings.companyName}
                onChange={(e) => setSettings((s) => ({ ...s, companyName: e.target.value }))}
                placeholder="Your company name"
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Country / Region
              <input
                type="text"
                value={settings.defaultRegion}
                onChange={(e) => setSettings((s) => ({ ...s, defaultRegion: e.target.value }))}
                placeholder="e.g. Ethiopia"
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Default Currency
              <select
                value={settings.defaultCurrency}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    defaultCurrency: e.target.value as WorkspaceSettings['defaultCurrency'],
                  }))
                }
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              >
                <option value="USD">USD ($)</option>
                <option value="ETB">ETB (Br)</option>
                <option value="EUR">EUR (€)</option>
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Contact Email
              <input
                type="email"
                value={settings.contactEmail}
                onChange={(e) => setSettings((s) => ({ ...s, contactEmail: e.target.value }))}
                placeholder="sales@company.com"
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
              />
            </label>
          </div>

          <label className="flex items-start gap-3 border-t border-mist pt-4 text-xs">
            <input
              type="checkbox"
              checked={settings.includeDemoListings}
              onChange={(e) =>
                setSettings((s) => ({ ...s, includeDemoListings: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 rounded border-edge text-brand focus:ring-brand"
            />
            <span>
              <span className="block font-medium text-ink">Show sample tender listings</span>
              <span className="block text-muted">
                Include example tenders on the Opportunities page when live feeds return no results.
              </span>
            </span>
          </label>

          <div className="flex justify-end border-t border-mist pt-4">
            <button
              type="submit"
              className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
            >
              Save Company Details
            </button>
          </div>
        </form>
      )}

      {/* TENDER WEBSITES */}
      {activeTab === 'websites' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-5 py-4">
            <div>
              <h2 className="amu-form-heading"><Globe />Tender websites</h2>
              <p className="mt-0.5 text-xs text-muted">
                Enabled websites are checked automatically on the Opportunities page — no need to paste links each time.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAddSite((v) => !v);
                setSiteError('');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Website
            </button>
          </div>

          {showAddSite && (
            <form
              onSubmit={handleAddWebsite}
              className="space-y-3 rounded-xl border border-brand-line bg-brand-soft/40 p-5"
            >
              <h3 className="text-xs font-semibold text-ink">Add a Tender Website</h3>
              {siteError && (
                <div className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
                  {siteError}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs font-medium text-copy">
                  Name
                  <input
                    type="text"
                    required
                    value={newSiteName}
                    onChange={(e) => setNewSiteName(e.target.value)}
                    placeholder="e.g. Ministry of Innovation Tenders"
                    className="w-full rounded-lg border border-edge px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-copy">
                  Website Link (URL)
                  <input
                    type="url"
                    required
                    value={newSiteUrl}
                    onChange={(e) => setNewSiteUrl(e.target.value)}
                    placeholder="https://tender.2merkato.com/"
                    className="w-full rounded-lg border border-edge px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-copy">
                  Type
                  <select
                    value={newSiteType}
                    onChange={(e) => setNewSiteType(e.target.value as ExternalOpportunitySourceType)}
                    className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs text-ink focus:border-brand focus:outline-none"
                  >
                    {SOURCE_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddSite(false)}
                  className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-ink px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-ink"
                >
                  Save Website
                </button>
              </div>
            </form>
          )}

          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            {settings.tenderWebsites.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-muted">
                No tender websites saved yet. Click <strong>Add Website</strong> to get started.
              </div>
            ) : (
              <ul className="divide-y divide-mist">
                {settings.tenderWebsites.map((site) => {
                  const href = safeHref(site.url);
                  return (
                    <li
                      key={site.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-wash"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <input
                          type="checkbox"
                          checked={site.enabled}
                          aria-label={`Enable ${site.name}`}
                          onChange={() => handleToggleWebsite(site.id)}
                          className="mt-1 h-4 w-4 rounded border-edge text-brand focus:ring-brand"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-medium ${
                                site.enabled ? 'text-ink' : 'text-muted'
                              }`}
                            >
                              {site.name}
                            </span>
                            <span className="text-[11px] text-muted">
                              · {formatSourceTypeLabel(site.sourceType)}
                            </span>
                          </div>
                          <div className="truncate text-xs text-muted">{site.url}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1 text-[11px] font-medium text-copy hover:bg-mist"
                          >
                            Open
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${site.name}`}
                          onClick={() => handleRemoveWebsite(site.id)}
                          className="rounded-md p-1.5 text-quiet hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            <div className="border-b border-line bg-wash px-6 py-4">
              <h2 className="amu-form-heading"><Bell />Alert categories</h2>
              <p className="mt-0.5 text-xs text-muted">
                Choose which updates appear in your Notifications bell.
              </p>
            </div>
            <ul className="divide-y divide-mist">
              {(
                [
                  {
                    key: 'stockAlerts',
                    title: 'Low stock alerts',
                    description: 'Notify when products run low or out of stock.',
                  },
                  {
                    key: 'tenderAlerts',
                    title: 'Tenders & opportunities',
                    description: 'Upcoming deadlines and new opportunity reminders.',
                  },
                  {
                    key: 'customerAlerts',
                    title: 'Customer follow-ups',
                    description: 'Quiet accounts and scheduled outreach reminders.',
                  },
                  {
                    key: 'quotationAlerts',
                    title: 'Quotation updates',
                    description: 'Draft quotes awaiting review or customer response.',
                  },
                  {
                    key: 'warrantyAlerts',
                    title: 'Warranty reminders',
                    description: 'Expiring warranties and hardware refresh notices.',
                  },
                ] as const
              ).map((item) => (
                <li key={item.key} className="flex items-center justify-between gap-4 px-6 py-4 hover:bg-wash">
                  <div>
                    <div className="text-sm font-medium text-ink">{item.title}</div>
                    <div className="text-xs text-muted">{item.description}</div>
                  </div>
                  <label className="relative inline-flex cursor-pointer items-center">
                    <input
                      type="checkbox"
                      aria-label={item.title}
                      checked={settings.notifications[item.key]}
                      onChange={() => handleToggleNotification(item.key)}
                      className="peer sr-only"
                    />
                    <div className="peer-focus-visible:ring-2 peer-focus-visible:ring-brand peer-focus-visible:ring-offset-2 h-5 w-9 rounded-full bg-edge transition-colors peer-checked:bg-brand after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
                  </label>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-line bg-surface p-5 sm:p-6 space-y-4">
            <div>
              <h2 className="amu-form-heading"><Trash2 />Clear old notifications</h2>
              <p className="mt-0.5 text-xs text-muted">
                Automatically hide older alerts from your bell and Notifications page.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1.5 text-xs font-medium text-copy">
                Clear notifications older than
                <select
                  value={settings.notifications.retentionDays}
                  onChange={(e) =>
                    handleChangeRetentionDays(Number(e.target.value) as NotificationRetentionDays)
                  }
                  className="block min-w-[190px] rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                >
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={60}>60 days</option>
                  <option value={90}>90 days</option>
                  <option value={180}>180 days</option>
                  <option value={365}>1 year (365 days)</option>
                  <option value={0}>Never (keep all)</option>
                </select>
              </label>
              <button
                type="button"
                disabled={settings.notifications.retentionDays === 0}
                onClick={handleClearOlderNow}
                className="rounded-lg border border-edge bg-surface px-3.5 py-2 text-xs font-semibold text-copy hover:bg-mist disabled:opacity-50"
              >
                Clear older now
              </button>
              {settings.notifications.clearedBeforeIso && (
                <button
                  type="button"
                  onClick={handleResetClearedHistory}
                  className="px-2 py-2 text-xs font-medium text-brand hover:underline"
                >
                  Reset cleared filter
                </button>
              )}
            </div>
            {settings.notifications.clearedBeforeIso && (
              <p className="text-[11px] text-muted">
                Hiding notifications dated before{' '}
                {new Date(settings.notifications.clearedBeforeIso).toLocaleDateString()}.
              </p>
            )}
          </div>
        </div>
      )}

      {/* PREFERENCES */}
      {activeTab === 'preferences' && (
        <form
          onSubmit={(e) => void handleSavePreferences(e)}
          className="space-y-5 rounded-xl border border-line bg-surface p-4 sm:p-6"
        >
          <h2 className="amu-form-heading"><SlidersHorizontal />Workspace defaults</h2>
          <ThemePicker
            value={theme}
            onChange={(next) => {
              setTheme(next);
              onThemeChange?.(next);
            }}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Default Branch
              <select
                value={preferredBranchId}
                onChange={(e) => setPreferredBranchId(e.target.value)}
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
              >
                <option value="">All authorized branches</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.city}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-copy">
              Default Forecast Window
              <select
                value={defaultHorizonDays}
                onChange={(e) =>
                  setDefaultHorizonDays(Number(e.target.value) as 7 | 30 | 60 | 90 | 180)
                }
                className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-sm text-ink focus:border-brand focus:outline-none"
              >
                <option value={7}>7 days</option>
                <option value={30}>30 days</option>
                <option value={60}>60 days</option>
                <option value={90}>90 days</option>
                <option value={180}>180 days</option>
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-mist pt-4">
            <span className="text-xs text-muted">{prefsMessage}</span>
            <button
              type="submit"
              disabled={prefsSaving}
              className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
            >
              {prefsSaving ? 'Saving…' : 'Save Preferences'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
