import React, { useEffect, useMemo, useState } from 'react';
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

export type WorkspaceSettingsTab = 'company' | 'websites' | 'notifications' | 'preferences';

interface WorkspaceSettingsViewProps {
  data: WorkspaceDataset;
  authContext: AuthContext;
  initialTab?: WorkspaceSettingsTab;
  onPreferencesUpdated?: (prefs: UserWorkspacePreferences) => void;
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
        companyName: settings.companyName.trim() || 'AMU',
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

  function handleToggleNotification(key: keyof WorkspaceSettings['notifications']) {
    updateSettings({
      ...settings,
      notifications: {
        ...settings.notifications,
        [key]: !settings.notifications[key],
      },
    });
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefsSaving(true);
    setPrefsMessage('');
    try {
      const saved = await saveUserPreferences(authContext.uid, {
        ...(preferredBranchId ? { preferredBranchId } : {}),
        theme: 'light',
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
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        subtitle="Manage your company details, tender websites, alerts, and workspace preferences."
        actions={
          savedNotice ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#0f766e]/30 bg-[#f0fdfa] px-3 py-1.5 text-xs font-medium text-[#0f766e]">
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

      {/* COMPANY */}
      {activeTab === 'company' && (
        <form
          onSubmit={handleSaveCompany}
          className="max-w-2xl space-y-5 rounded-xl border border-[#e5e7eb] bg-white p-6"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Company Name
              <input
                type="text"
                value={settings.companyName}
                onChange={(e) => setSettings((s) => ({ ...s, companyName: e.target.value }))}
                placeholder="Your company name"
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/20"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Country / Region
              <input
                type="text"
                value={settings.defaultRegion}
                onChange={(e) => setSettings((s) => ({ ...s, defaultRegion: e.target.value }))}
                placeholder="e.g. Ethiopia"
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/20"
              />
            </label>
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Default Currency
              <select
                value={settings.defaultCurrency}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    defaultCurrency: e.target.value as WorkspaceSettings['defaultCurrency'],
                  }))
                }
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/20"
              >
                <option value="USD">USD ($)</option>
                <option value="ETB">ETB (Br)</option>
                <option value="EUR">EUR (€)</option>
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Contact Email
              <input
                type="email"
                value={settings.contactEmail}
                onChange={(e) => setSettings((s) => ({ ...s, contactEmail: e.target.value }))}
                placeholder="sales@company.com"
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none focus:ring-2 focus:ring-[#0f766e]/20"
              />
            </label>
          </div>

          <label className="flex items-start gap-3 border-t border-[#f3f4f6] pt-4 text-xs">
            <input
              type="checkbox"
              checked={settings.includeDemoListings}
              onChange={(e) =>
                setSettings((s) => ({ ...s, includeDemoListings: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 rounded border-[#d1d5db] text-[#0f766e] focus:ring-[#0f766e]"
            />
            <span>
              <span className="block font-medium text-[#111827]">Show sample tender listings</span>
              <span className="block text-[#6b7280]">
                Include example tenders on the Opportunities page when live feeds return no results.
              </span>
            </span>
          </label>

          <div className="flex justify-end border-t border-[#f3f4f6] pt-4">
            <button
              type="submit"
              className="rounded-lg bg-[#0f766e] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b]"
            >
              Save Company Details
            </button>
          </div>
        </form>
      )}

      {/* TENDER WEBSITES */}
      {activeTab === 'websites' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5e7eb] bg-white px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-[#111827]">Saved Tender Websites</h2>
              <p className="mt-0.5 text-xs text-[#6b7280]">
                Enabled websites are checked automatically on the Opportunities page — no need to paste links each time.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAddSite((v) => !v);
                setSiteError('');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Website
            </button>
          </div>

          {showAddSite && (
            <form
              onSubmit={handleAddWebsite}
              className="space-y-3 rounded-xl border border-[#e5e7eb] bg-white p-5"
            >
              <h3 className="text-xs font-semibold text-[#111827]">Add a Tender Website</h3>
              {siteError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {siteError}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs font-medium text-[#374151]">
                  Name
                  <input
                    type="text"
                    required
                    value={newSiteName}
                    onChange={(e) => setNewSiteName(e.target.value)}
                    placeholder="e.g. Ministry of Innovation Tenders"
                    className="w-full rounded-lg border border-[#d1d5db] px-3 py-2 text-xs text-[#111827] focus:border-[#0f766e] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-[#374151]">
                  Website Link (URL)
                  <input
                    type="url"
                    required
                    value={newSiteUrl}
                    onChange={(e) => setNewSiteUrl(e.target.value)}
                    placeholder="https://example.org/tenders"
                    className="w-full rounded-lg border border-[#d1d5db] px-3 py-2 text-xs text-[#111827] focus:border-[#0f766e] focus:outline-none"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-[#374151]">
                  Type
                  <select
                    value={newSiteType}
                    onChange={(e) => setNewSiteType(e.target.value as ExternalOpportunitySourceType)}
                    className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-xs text-[#111827] focus:border-[#0f766e] focus:outline-none"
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
                  className="rounded-lg border border-[#d1d5db] bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-[#f3f4f6]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#141923] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1f2937]"
                >
                  Save Website
                </button>
              </div>
            </form>
          )}

          <div className="overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
            {settings.tenderWebsites.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-[#6b7280]">
                No tender websites saved yet. Click <strong>Add Website</strong> to get started.
              </div>
            ) : (
              <ul className="divide-y divide-[#f3f4f6]">
                {settings.tenderWebsites.map((site) => {
                  const href = safeHref(site.url);
                  return (
                    <li
                      key={site.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-[#f9fafb]"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <input
                          type="checkbox"
                          checked={site.enabled}
                          aria-label={`Enable ${site.name}`}
                          onChange={() => handleToggleWebsite(site.id)}
                          className="mt-1 h-4 w-4 rounded border-[#d1d5db] text-[#0f766e] focus:ring-[#0f766e]"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-sm font-medium ${
                                site.enabled ? 'text-[#111827]' : 'text-[#6b7280]'
                              }`}
                            >
                              {site.name}
                            </span>
                            <span className="text-[11px] text-[#6b7280]">
                              · {formatSourceTypeLabel(site.sourceType)}
                            </span>
                          </div>
                          <div className="truncate text-xs text-[#6b7280]">{site.url}</div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {href && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-[#d1d5db] bg-white px-2.5 py-1 text-[11px] font-medium text-[#374151] hover:bg-[#f3f4f6]"
                          >
                            Open
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          aria-label={`Remove ${site.name}`}
                          onClick={() => handleRemoveWebsite(site.id)}
                          className="rounded-md p-1.5 text-[#9ca3af] hover:bg-red-50 hover:text-red-600"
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
        <div className="max-w-2xl overflow-hidden rounded-xl border border-[#e5e7eb] bg-white">
          <div className="border-b border-[#f3f4f6] px-6 py-4">
            <h2 className="text-sm font-semibold text-[#111827]">Alert Categories</h2>
            <p className="mt-0.5 text-xs text-[#6b7280]">
              Choose which updates appear in your Notifications bell.
            </p>
          </div>
          <ul className="divide-y divide-[#f3f4f6]">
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
              ] as Array<{
                key: keyof WorkspaceSettings['notifications'];
                title: string;
                description: string;
              }>
            ).map((item) => (
              <li key={item.key} className="flex items-center justify-between gap-4 px-6 py-4">
                <div>
                  <div className="text-sm font-medium text-[#111827]">{item.title}</div>
                  <div className="text-xs text-[#6b7280]">{item.description}</div>
                </div>
                <label className="relative inline-flex cursor-pointer items-center">
                  <input
                    type="checkbox"
                    checked={settings.notifications[item.key]}
                    onChange={() => handleToggleNotification(item.key)}
                    className="peer sr-only"
                  />
                  <div className="h-5 w-9 rounded-full bg-[#d1d5db] transition-colors peer-checked:bg-[#0f766e] after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* PREFERENCES */}
      {activeTab === 'preferences' && (
        <form
          onSubmit={(e) => void handleSavePreferences(e)}
          className="max-w-2xl space-y-5 rounded-xl border border-[#e5e7eb] bg-white p-6"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Default Branch
              <select
                value={preferredBranchId}
                onChange={(e) => setPreferredBranchId(e.target.value)}
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none"
              >
                <option value="">All authorized branches</option>
                {authorizedBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.city}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-[#374151]">
              Default Forecast Window
              <select
                value={defaultHorizonDays}
                onChange={(e) =>
                  setDefaultHorizonDays(Number(e.target.value) as 7 | 30 | 60 | 90 | 180)
                }
                className="w-full rounded-lg border border-[#d1d5db] bg-white px-3 py-2 text-sm text-[#111827] focus:border-[#0f766e] focus:outline-none"
              >
                <option value={7}>7 days</option>
                <option value={30}>30 days</option>
                <option value={60}>60 days</option>
                <option value={90}>90 days</option>
                <option value={180}>180 days</option>
              </select>
            </label>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-[#f3f4f6] pt-4">
            <span className="text-xs text-[#6b7280]">{prefsMessage}</span>
            <button
              type="submit"
              disabled={prefsSaving}
              className="rounded-lg bg-[#0f766e] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0d625b] disabled:opacity-50"
            >
              {prefsSaving ? 'Saving…' : 'Save Preferences'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
