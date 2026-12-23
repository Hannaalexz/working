import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Filter,
  Globe,
  Link2,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import {
  SAVED_OPPORTUNITY_STATUSES,
  type DiscoveredOpportunityRecord,
  type ExternalOpportunitySourceType,
  type OpportunityAiAssessment,
  type OpportunityPriority,
  type OpportunitySourceDefinition,
  type SavedOpportunityRecord,
  type SavedOpportunityStatus,
} from '../types/enterprise.ts';
import { EmptyState, StatusBadge, type BadgeTone } from './ui/WorkspacePrimitives.tsx';

interface Props {
  branchFilter: string;
  canManageSaved: boolean;
  initialSubTab?: 'discover' | 'saved';
  hideSubTabs?: boolean;
  onOpenAiWithPrompt?: (prompt: string) => void;
  onStartRequirements?: (payload: {
    title: string;
    organization: string;
    reference?: string;
    notes?: string;
  }) => void;
}

interface DiscoverApiResponse {
  opportunities: DiscoveredOpportunityRecord[];
  sourcesQueried: Array<{
    sourceId: string;
    sourceName: string;
    status: 'live-ok' | 'unavailable' | 'demo-fixture' | 'manual-url-only';
    resultCount: number;
    message?: string;
  }>;
  liveCount: number;
  demoCount: number;
  hasLiveData: boolean;
  notice: string;
}

function safeHref(url: string | undefined): string | undefined {
  if (!url) return undefined;
  return /^https?:\/\//i.test(url.trim()) ? url.trim() : undefined;
}

function statusTone(status: SavedOpportunityStatus): BadgeTone {
  switch (status) {
    case 'Won':
    case 'Potential Fit':
      return 'success';
    case 'Preparing Response':
    case 'Under Evaluation':
      return 'info';
    case 'New':
      return 'warning';
    case 'Not Suitable':
    case 'Lost':
    case 'Expired':
      return 'neutral';
    default:
      return 'neutral';
  }
}

function relevanceTone(rel: OpportunityAiAssessment['advisoryRelevance']): BadgeTone {
  if (rel === 'High Relevance') return 'success';
  if (rel === 'Moderate Relevance') return 'info';
  if (rel === 'Insufficient Evidence') return 'warning';
  return 'neutral';
}

export const OpportunityDiscoveryPanel: React.FC<Props> = ({
  branchFilter,
  canManageSaved,
  initialSubTab = 'discover',
  hideSubTabs = false,
  onOpenAiWithPrompt,
  onStartRequirements,
}) => {
  const [subTab, setSubTab] = useState<'discover' | 'saved'>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [sources, setSources] = useState<OpportunitySourceDefinition[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredOpportunityRecord[]>([]);
  const [saved, setSaved] = useState<SavedOpportunityRecord[]>([]);
  const [sourcesQueried, setSourcesQueried] = useState<DiscoverApiResponse['sourcesQueried']>([]);
  const [discoveryNotice, setDiscoveryNotice] = useState('');
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [error, setError] = useState('');

  // Discovery search filters
  const [q, setQ] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [sourceId, setSourceId] = useState('all');
  const [category, setCategory] = useState('all');
  const [organization, setOrganization] = useState('');
  const [country, setCountry] = useState('');
  const [opportunityType, setOpportunityType] = useState('all');
  const [publishedAfter, setPublishedAfter] = useState('');
  const [deadlineBefore, setDeadlineBefore] = useState('');
  const [includeDemo, setIncludeDemo] = useState(true);

  const activeFilterCount =
    (sourceId !== 'all' ? 1 : 0) +
    (category !== 'all' ? 1 : 0) +
    (organization.trim() ? 1 : 0) +
    (country.trim() ? 1 : 0) +
    (opportunityType !== 'all' ? 1 : 0) +
    (publishedAfter ? 1 : 0) +
    (deadlineBefore ? 1 : 0);

  // Public URL / Feed inspector
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [inspectUrl, setInspectUrl] = useState('');
  const [inspectSourceType, setInspectSourceType] =
    useState<ExternalOpportunitySourceType>('public-portal');
  const [inspectingUrl, setInspectingUrl] = useState(false);

  // AI Opportunity Intelligence cache keyed by opportunity id
  const [assessments, setAssessments] = useState<Record<string, OpportunityAiAssessment>>({});
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  // Saved tracking filter
  const [savedStatusFilter, setSavedStatusFilter] = useState('all');

  const loadSources = useCallback(async () => {
    try {
      const res = await apiRequestJson<{ sources: OpportunitySourceDefinition[] }>(
        '/api/opportunities/sources',
        { method: 'GET' },
      );
      setSources(Array.isArray(res.sources) ? res.sources : []);
    } catch {
      setSources([]);
    }
  }, []);

  const runDiscovery = useCallback(async () => {
    setLoadingDiscover(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (sourceId !== 'all') params.set('sourceId', sourceId);
      if (category !== 'all') params.set('category', category);
      if (organization.trim()) params.set('organization', organization.trim());
      if (country.trim()) params.set('country', country.trim());
      if (opportunityType !== 'all') params.set('opportunityType', opportunityType);
      if (publishedAfter) params.set('publishedAfter', publishedAfter);
      if (deadlineBefore) params.set('deadlineBefore', deadlineBefore);
      params.set('includeDemo', String(includeDemo));

      const res = await apiRequestJson<DiscoverApiResponse>(
        `/api/opportunities/discover?${params.toString()}`,
        { method: 'GET' },
      );
      setDiscovered(Array.isArray(res.opportunities) ? res.opportunities : []);
      setSourcesQueried(Array.isArray(res.sourcesQueried) ? res.sourcesQueried : []);
      setDiscoveryNotice(res.notice || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to discover public opportunities.');
      setDiscovered([]);
    } finally {
      setLoadingDiscover(false);
    }
  }, [category, country, deadlineBefore, includeDemo, opportunityType, organization, publishedAfter, q, sourceId]);

  const loadSaved = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const params = new URLSearchParams();
      if (branchFilter && branchFilter !== 'all') params.set('branchId', branchFilter);
      if (savedStatusFilter !== 'all') params.set('status', savedStatusFilter);
      const res = await apiRequestJson<{ opportunities: SavedOpportunityRecord[] }>(
        `/api/opportunities/saved?${params.toString()}`,
        { method: 'GET' },
      );
      setSaved(Array.isArray(res.opportunities) ? res.opportunities : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load saved opportunities.');
      setSaved([]);
    } finally {
      setLoadingSaved(false);
    }
  }, [branchFilter, savedStatusFilter]);

  useEffect(() => {
    void loadSources();
    void runDiscovery();
    void loadSaved();
  }, [loadSaved, loadSources, runDiscovery]);

  async function handleInspectPublicUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!inspectUrl.trim()) return;
    setInspectingUrl(true);
    setError('');
    try {
      const res = await apiRequestJson<{
        opportunities: DiscoveredOpportunityRecord[];
        notice: string;
      }>('/api/opportunities/discover-url', {
        method: 'POST',
        body: JSON.stringify({ url: inspectUrl.trim(), sourceType: inspectSourceType }),
      });
      setDiscoveryNotice(res.notice);
      if (res.opportunities.length > 0) {
        setDiscovered((prev) => [...res.opportunities, ...prev]);
        setInspectUrl('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read public URL.');
    } finally {
      setInspectingUrl(false);
    }
  }

  async function handleAnalyze(opp: DiscoveredOpportunityRecord) {
    setAnalyzingId(opp.id);
    setError('');
    try {
      const res = await apiRequestJson<{ assessment: OpportunityAiAssessment }>(
        '/api/opportunities/analyze',
        {
          method: 'POST',
          body: JSON.stringify({ opportunity: opp }),
        },
      );
      setAssessments((prev) => ({ ...prev, [opp.id]: res.assessment }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI opportunity analysis failed.');
    } finally {
      setAnalyzingId(null);
    }
  }

  async function handleSaveOpportunity(opp: DiscoveredOpportunityRecord) {
    setSavingId(opp.id);
    setError('');
    try {
      await apiRequestJson<{ opportunity: SavedOpportunityRecord }>('/api/opportunities/saved', {
        method: 'POST',
        body: JSON.stringify({
          opportunity: opp,
          aiAssessment: assessments[opp.id],
          branchId: branchFilter && branchFilter !== 'all' ? branchFilter : undefined,
          priority:
            assessments[opp.id]?.advisoryRelevance === 'High Relevance' ? 'High' : 'Medium',
          internalStatus: 'New',
        }),
      });
      setDiscoveryNotice(`Saved "${opp.title}" to internal tracking (not an official tender submission).`);
      await loadSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save opportunity.');
    } finally {
      setSavingId(null);
    }
  }

  async function handleUpdateSaved(
    id: string,
    patch: {
      internalStatus?: SavedOpportunityStatus;
      priority?: OpportunityPriority;
      assignedOwnerName?: string;
      followUpDate?: string;
      followUpNotes?: string;
    },
  ) {
    try {
      const res = await apiRequestJson<{ opportunity: SavedOpportunityRecord }>(
        `/api/opportunities/saved/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
      setSaved((prev) => prev.map((item) => (item.id === id ? res.opportunity : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update tracking record.');
    }
  }

  async function handleDeleteSaved(id: string) {
    try {
      await apiRequestJson(`/api/opportunities/saved/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setSaved((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove saved opportunity.');
    }
  }

  const savedUrls = new Set(saved.map((s) => s.originalLink));

  return (
    <div
      className="amu-section-band space-y-4 rounded-xl p-4"
      aria-label="External Tender and Opportunity Discovery"
    >
      {/* Header & Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#cad9ee] pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0e2647]">
            <Globe className="h-4 w-4 text-[#1748a8]" />
            External Tender &amp; Opportunity Discovery
          </h3>
          <p className="text-[11px] text-[#4a6588]">
            Discover public procurement notices from permitted portals and feeds, evaluate fit with AMU AI, and track internally.
            No separate tender management application connection is required.
          </p>
        </div>
        {!hideSubTabs && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab('discover')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'discover'
                  ? 'bg-[#1d4ed8] text-white'
                  : 'border border-[#c0d4ee] bg-white text-[#1e3a5f] hover:bg-[#edf4fc]'
              }`}
            >
              Discover ({discovered.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('saved');
                void loadSaved();
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'saved'
                  ? 'bg-[#066862] text-white'
                  : 'border border-[#b2dfd6] bg-white text-[#066862] hover:bg-[#eaf7f4]'
              }`}
            >
              Saved &amp; Tracked ({saved.length})
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {subTab === 'discover' && (
        <div className="space-y-3">
          {/* Clean search bar + collapsible optional filters */}
          <div className="rounded-xl border border-[#c5d7ee] bg-white p-3.5 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#476b99]" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runDiscovery();
                  }}
                  placeholder="Search tenders or opportunities (e.g. printer, laptop, server, UPS)…"
                  className="w-full rounded-lg border border-[#b0c6e3] bg-[#f8fbff] py-2 pl-9 pr-3 text-xs text-[#0f2544] focus:border-[#2563eb] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAdvancedFilters((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    showAdvancedFilters || activeFilterCount > 0
                      ? 'border-[#1d4ed8] bg-[#e8f1fd] text-[#1748a8]'
                      : 'border-[#b4cae6] bg-[#f8fbff] text-[#1c3d69] hover:bg-[#edf4fc]'
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </button>
                <button
                  type="button"
                  disabled={loadingDiscover}
                  onClick={() => void runDiscovery()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1d4ed8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#173f9e] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingDiscover ? 'animate-spin' : ''}`} />
                  Search Opportunities
                </button>
              </div>
            </div>

            {showAdvancedFilters && (
              <div className="space-y-2.5 border-t border-[#e1ebf7] pt-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Source filter"
                    value={sourceId}
                    onChange={(e) => setSourceId(e.target.value)}
                    className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All public sources</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Opportunity type filter"
                    value={opportunityType}
                    onChange={(e) => setOpportunityType(e.target.value)}
                    className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All opportunity types</option>
                    <option value="Public Tender">Public Tender</option>
                    <option value="RFP">RFP</option>
                    <option value="RFQ">RFQ</option>
                    <option value="Expression of Interest">Expression of Interest</option>
                    <option value="Framework Agreement">Framework Agreement</option>
                    <option value="Corporate Procurement">Corporate Procurement</option>
                    <option value="Grant / Institutional">Grant / Institutional</option>
                  </select>
                  <select
                    aria-label="Category filter"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All categories</option>
                    <option value="Printing">Printing &amp; Imaging</option>
                    <option value="Hardware">IT Hardware &amp; Power</option>
                    <option value="Infrastructure">Infrastructure &amp; Networking</option>
                    <option value="Institutional">Institutional Procurement</option>
                  </select>
                </div>

                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-4">
                  <input
                    type="text"
                    value={organization}
                    onChange={(e) => setOrganization(e.target.value)}
                    placeholder="Organization…"
                    className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    placeholder="Country / region…"
                    className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs"
                  />
                  <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-slate-600">
                    Published after
                    <input
                      type="date"
                      aria-label="Published after date"
                      value={publishedAfter}
                      onChange={(e) => setPublishedAfter(e.target.value)}
                      className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[10px] font-semibold text-slate-600">
                    Deadline before
                    <input
                      type="date"
                      aria-label="Deadline before date"
                      value={deadlineBefore}
                      onChange={(e) => setDeadlineBefore(e.target.value)}
                      className="rounded-lg border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={includeDemo}
                      onChange={(e) => setIncludeDemo(e.target.checked)}
                    />
                    Include clearly labeled demo sample listings
                  </label>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSourceId('all');
                        setCategory('all');
                        setOrganization('');
                        setCountry('');
                        setOpportunityType('all');
                        setPublishedAfter('');
                        setDeadlineBefore('');
                      }}
                      className="text-[11px] font-semibold text-[#1748a8] hover:underline"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8eff9] pt-2.5">
              <button
                type="button"
                onClick={() => setShowUrlForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#bfd1ea] bg-[#f4f8fd] px-2.5 py-1.5 text-[11px] font-semibold text-[#1748a8] hover:bg-[#e5effc]"
              >
                <Link2 className="h-3.5 w-3.5" />
                {showUrlForm ? 'Hide Website Check' : ACTIONS.checkTenderWebsite}
              </button>
              <span className="text-[11px] text-slate-500">
                {discovered.length} listing{discovered.length === 1 ? '' : 's'} shown
              </span>
            </div>
          </div>

          {/* Public URL / Feed Inspector (secondary collapsed panel) */}
          {showUrlForm && (
            <form
              onSubmit={(e) => void handleInspectPublicUrl(e)}
              className="rounded-xl border border-[#b7d6f2] bg-[#f0f7fe] p-3.5 space-y-2"
            >
              <div className="text-xs font-bold text-[#1748a8]">
                {ACTIONS.checkTenderWebsite}
              </div>
              <p className="text-[11px] text-[#355175]">
                Paste a public procurement webpage, RSS/Atom feed, or open JSON feed to check for new opportunities.
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="url"
                  required
                  value={inspectUrl}
                  onChange={(e) => setInspectUrl(e.target.value)}
                  placeholder="https://example.org/procurement/rss.xml or public notice URL"
                  className="min-w-[240px] flex-1 rounded-lg border border-[#a9c8e8] bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  aria-label="Source type"
                  value={inspectSourceType}
                  onChange={(e) => setInspectSourceType(e.target.value as ExternalOpportunitySourceType)}
                  className="rounded-lg border border-[#a9c8e8] bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="public-portal">Public Portal</option>
                  <option value="government-tender">Government Tender</option>
                  <option value="institutional-procurement">Institutional Notice</option>
                  <option value="corporate-announcement">Corporate Announcement</option>
                  <option value="public-feed">Public RSS / JSON Feed</option>
                </select>
                <button
                  type="submit"
                  disabled={inspectingUrl}
                  className="rounded-lg bg-[#066862] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#05524d] disabled:opacity-50"
                >
                  {inspectingUrl ? 'Checking…' : ACTIONS.checkWebsite}
                </button>
              </div>
            </form>
          )}

          {/* Source status & honest notice */}
          {(discoveryNotice || sourcesQueried.length > 0) && (
            <div className="rounded-lg border border-[#d6e3f3] bg-[#f4f8ff] px-3 py-2 text-[11px] text-[#2c4a73] space-y-1">
              {discoveryNotice && <div>{discoveryNotice}</div>}
              {sourcesQueried.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {sourcesQueried.map((sq) => (
                    <span
                      key={sq.sourceId}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
                        sq.status === 'live-ok'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : sq.status === 'demo-fixture'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-slate-100 text-slate-700 border border-slate-200'
                      }`}
                    >
                      {sq.sourceName}: {sq.status === 'live-ok' ? `${sq.resultCount} live` : sq.status === 'demo-fixture' ? `${sq.resultCount} demo` : 'unavailable'}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Discovered opportunities list */}
          {loadingDiscover ? (
            <div className="py-6 text-center text-xs text-slate-500">Searching public procurement sources…</div>
          ) : discovered.length === 0 ? (
            <EmptyState>No opportunities matched your current filters. Adjust keywords or inspect a public procurement URL.</EmptyState>
          ) : (
            <div className="grid gap-3">
              {discovered.map((opp) => {
                const assessment = assessments[opp.id];
                const isSaved = savedUrls.has(opp.originalLink);
                const link = safeHref(opp.originalLink);
                return (
                  <article
                    key={opp.id}
                    className="rounded-xl border border-[#c5d7ee] bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={opp.isDemoFixture ? 'warning' : 'success'}>
                            {opp.isDemoFixture ? TERMS.demoDataNotice : 'Live Public Source'}
                          </StatusBadge>
                          <StatusBadge tone="info">{opp.opportunityType}</StatusBadge>
                          {opp.referenceNumber && (
                            <span className="font-mono text-[11px] font-semibold text-[#1748a8]">
                              {opp.referenceNumber}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-bold text-[#0e2647]">{opp.title}</h4>
                        <p className="text-xs text-slate-600">
                          {opp.procuringOrganization}
                          {opp.country ? ` · ${opp.country}` : ''}
                          {opp.region ? ` (${opp.region})` : ''}
                          {opp.publicationDate ? ` · Published: ${opp.publicationDate}` : ''}
                          {opp.deadline ? ` · Deadline: ${opp.deadline}` : ' · Deadline: Not stated'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={analyzingId === opp.id}
                          onClick={() => void handleAnalyze(opp)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#a9c8e8] bg-[#eef5fd] px-2.5 py-1.5 text-[11px] font-semibold text-[#1748a8] hover:bg-[#dfecfc] disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {analyzingId === opp.id ? 'Analyzing…' : assessment ? ACTIONS.analyzeAgain : ACTIONS.analyzeOpportunity}
                        </button>
                        {canManageSaved && (
                          <button
                            type="button"
                            disabled={savingId === opp.id || isSaved}
                            onClick={() => void handleSaveOpportunity(opp)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-60 ${
                              isSaved
                                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'bg-[#066862] text-white hover:bg-[#05524d]'
                            }`}
                          >
                            {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                            {isSaved ? 'Saved' : savingId === opp.id ? 'Saving…' : ACTIONS.saveOpportunity}
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-[#2c4a73]">{opp.description}</p>

                    {opp.extractionWarnings && opp.extractionWarnings.length > 0 && (
                      <div className="text-[10px] text-amber-800">
                        {opp.extractionWarnings.join(' · ')}
                      </div>
                    )}

                    {/* Inline AI Opportunity Intelligence Panel */}
                    {assessment && (
                      <div className="rounded-xl border border-[#b4d6ce] bg-[#f1fbf9] p-3.5 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge tone={relevanceTone(assessment.advisoryRelevance)}>
                              {assessment.advisoryRelevance}
                            </StatusBadge>
                            <span className="text-[10px] font-semibold text-[#066862]">
                              {assessment.analysisMode === 'gemini-live'
                                ? 'Gemini AI Analysis'
                                : 'Deterministic Fallback Analysis (GEMINI_API_KEY not set)'}
                            </span>
                          </div>
                          {onOpenAiWithPrompt && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenAiWithPrompt(
                                  `Help evaluate this external opportunity for AMU: "${opp.title}" (${opp.procuringOrganization}). Key products mentioned: ${assessment.requestedProductsAndServices.join(', ') || 'see description'}.`,
                                )
                              }
                              className="text-[11px] font-semibold text-[#1748a8] hover:underline"
                            >
                              Discuss in Ask AMU →
                            </button>
                          )}
                        </div>

                        <p className="text-[#1f4440]">{assessment.advisoryExplanation}</p>

                        <div className="grid gap-2 md:grid-cols-2">
                          <div className="rounded-lg border border-[#c8e3dc] bg-white p-2.5 space-y-1">
                            <div className="text-[10px] font-bold uppercase tracking-wide text-[#066862]">
                              Catalog Product Matches ({assessment.productMatches.length})
                            </div>
                            {assessment.productMatches.length === 0 ? (
                              <p className="text-[11px] text-slate-500">No automatic SKU matches found.</p>
                            ) : (
                              <ul className="space-y-1 text-[11px]">
                                {assessment.productMatches.map((m) => (
                                  <li key={m.productId} className="flex flex-wrap items-start justify-between gap-1">
                                    <span>
                                      <span className="font-mono font-semibold text-[#1748a8]">{m.sku}</span>{' '}
                                      {m.productName}{' '}
                                      <span className="text-[10px] text-slate-500">({m.catalogSource === 'odoo-live' ? 'Odoo' : 'Demo'})</span>
                                    </span>
                                    <StatusBadge tone={m.fitLevel === 'Strong' ? 'success' : m.fitLevel === 'Partial' ? 'info' : 'warning'}>
                                      {m.fitLevel}
                                    </StatusBadge>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {assessment.complementarySolutions.length > 0 && (
                              <div className="pt-1 text-[10px] text-slate-600">
                                <strong>Complementary:</strong> {assessment.complementarySolutions.join(' · ')}
                              </div>
                            )}
                          </div>

                          <div className="rounded-lg border border-[#c8e3dc] bg-white p-2.5 space-y-1">
                            <div className="text-[10px] font-bold uppercase tracking-wide text-[#1748a8]">
                              Stated Eligibility, Docs &amp; Gaps
                            </div>
                            {assessment.eligibilityRequirements.length > 0 && (
                              <div className="text-[11px] text-[#1e3a5f]">
                                <strong>Eligibility stated:</strong> {assessment.eligibilityRequirements.join(' · ')}
                              </div>
                            )}
                            {assessment.requiredDocuments.length > 0 && (
                              <div className="text-[11px] text-[#1e3a5f]">
                                <strong>Docs requested:</strong> {assessment.requiredDocuments.join(' · ')}
                              </div>
                            )}
                            {assessment.missingProductInfo.length > 0 && (
                              <div className="text-[11px] text-amber-800">
                                <strong>Missing / verify:</strong> {assessment.missingProductInfo.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        {assessment.evidenceSnippets.length > 0 && (
                          <div className="rounded-lg border border-[#d6e7e3] bg-white/80 p-2 text-[10px] text-slate-600">
                            <strong>Supporting source text:</strong>{' '}
                            {assessment.evidenceSnippets.map((ev) => `"${ev.excerpt}"`).join(' · ')}
                          </div>
                        )}

                        <p className="text-[10px] text-slate-500">{assessment.disclaimer}</p>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e1ebf7] pt-2 text-[11px] text-slate-500">
                      <span>
                        Source: {opp.sourceName} · {opp.category}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        {onStartRequirements && (
                          <button
                            type="button"
                            onClick={() =>
                              onStartRequirements({
                                title: opp.title,
                                organization: opp.procuringOrganization,
                                reference: opp.referenceNumber || opp.id,
                                notes: opp.description,
                              })
                            }
                            className="font-semibold text-[#066862] hover:underline"
                          >
                            {ACTIONS.prepareSolution} →
                          </button>
                        )}
                        {link && (
                          <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#1d4ed8] hover:underline"
                          >
                            View Original Source
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {subTab === 'saved' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-[#355175]">
              Internal AMU tracking statuses only — these do not represent official tender registration or submission statuses.
            </p>
            <select
              aria-label="Filter saved status"
              value={savedStatusFilter}
              onChange={(e) => setSavedStatusFilter(e.target.value)}
              className="rounded-lg border border-[#b0c6e3] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="all">All internal statuses</option>
              {SAVED_OPPORTUNITY_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {loadingSaved ? (
            <div className="py-6 text-center text-xs text-slate-500">Loading saved opportunities…</div>
          ) : saved.length === 0 ? (
            <EmptyState>
              No opportunities saved yet. Switch to <strong>Discover</strong> to evaluate and save public tenders or opportunities.
            </EmptyState>
          ) : (
            <div className="grid gap-3">
              {saved.map((item) => {
                const link = safeHref(item.originalLink);
                return (
                  <article
                    key={item.id}
                    className="rounded-xl border border-[#b8d8d0] bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={statusTone(item.internalStatus)}>
                            {item.internalStatus}
                          </StatusBadge>
                          <StatusBadge tone={item.isDemoFixture ? 'warning' : 'success'}>
                            {item.isDemoFixture ? TERMS.demoDataNotice : 'Live Public Source'}
                          </StatusBadge>
                          <span className="text-[10px] font-semibold uppercase text-slate-500">
                            Priority: {item.priority}
                          </span>
                          {item.referenceNumber && (
                            <span className="font-mono text-[11px] font-semibold text-[#1748a8]">
                              {item.referenceNumber}
                            </span>
                          )}
                        </div>
                        <h4 className="mt-1 text-sm font-bold text-[#0e2647]">{item.title}</h4>
                        <p className="text-xs text-slate-600">
                          {item.procuringOrganization}
                          {item.deadline ? ` · Due: ${item.deadline}` : ' · Deadline: Not stated'}
                          {item.assignedOwnerName ? ` · Owner: ${item.assignedOwnerName}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {link && (
                          <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1d4ed8] hover:underline"
                          >
                            Source <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {canManageSaved && (
                          <button
                            type="button"
                            aria-label={`Remove ${item.title}`}
                            onClick={() => void handleDeleteSaved(item.id)}
                            className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-[#2c4a73]">{item.description}</p>

                    {item.relevantProductMatches.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {item.relevantProductMatches.slice(0, 5).map((m) => (
                          <span
                            key={m.productId}
                            className="rounded bg-[#eef5fd] border border-[#c5d7ee] px-2 py-0.5 font-mono text-[#173f7d]"
                          >
                            {m.sku} ({m.fitLevel})
                          </span>
                        ))}
                      </div>
                    )}

                    {canManageSaved && (
                      <div className="grid gap-2 border-t border-[#e1ebf7] pt-3 sm:grid-cols-2 md:grid-cols-4">
                        <label className="space-y-0.5 text-[10px] font-semibold text-slate-600">
                          Internal Status
                          <select
                            value={item.internalStatus}
                            onChange={(e) =>
                              void handleUpdateSaved(item.id, {
                                internalStatus: e.target.value as SavedOpportunityStatus,
                              })
                            }
                            className="w-full rounded border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                          >
                            {SAVED_OPPORTUNITY_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-0.5 text-[10px] font-semibold text-slate-600">
                          Priority
                          <select
                            value={item.priority}
                            onChange={(e) =>
                              void handleUpdateSaved(item.id, {
                                priority: e.target.value as OpportunityPriority,
                              })
                            }
                            className="w-full rounded border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                          >
                            <option value="High">High</option>
                            <option value="Medium">Medium</option>
                            <option value="Low">Low</option>
                          </select>
                        </label>
                        <label className="space-y-0.5 text-[10px] font-semibold text-slate-600">
                          Follow-Up Date
                          <input
                            type="date"
                            value={item.followUpDate || ''}
                            onChange={(e) =>
                              void handleUpdateSaved(item.id, { followUpDate: e.target.value })
                            }
                            className="w-full rounded border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                          />
                        </label>
                        <label className="space-y-0.5 text-[10px] font-semibold text-slate-600">
                          Owner
                          <input
                            type="text"
                            defaultValue={item.assignedOwnerName || ''}
                            onBlur={(e) => {
                              if (e.target.value.trim() !== (item.assignedOwnerName || '')) {
                                void handleUpdateSaved(item.id, { assignedOwnerName: e.target.value });
                              }
                            }}
                            className="w-full rounded border border-[#b0c6e3] bg-[#f8fbff] px-2 py-1 text-xs font-normal"
                          />
                        </label>
                        <label className="space-y-0.5 text-[10px] font-semibold text-slate-600 sm:col-span-2 md:col-span-4">
                          Internal Notes
                          <input
                            type="text"
                            defaultValue={item.followUpNotes || ''}
                            placeholder="Add evaluation notes, next steps, or linked RFP/solution references…"
                            onBlur={(e) => {
                              if (e.target.value !== (item.followUpNotes || '')) {
                                void handleUpdateSaved(item.id, { followUpNotes: e.target.value });
                              }
                            }}
                            className="w-full rounded border border-[#b0c6e3] bg-[#f8fbff] px-2.5 py-1.5 text-xs font-normal"
                          />
                        </label>
                      </div>
                    )}
                    {onStartRequirements && (
                      <div className="flex justify-end border-t border-[#e1ebf7] pt-2">
                        <button
                          type="button"
                          onClick={() =>
                            onStartRequirements({
                              title: item.title,
                              organization: item.procuringOrganization,
                              reference: item.referenceNumber || item.id,
                              notes: [item.description, item.followUpNotes].filter(Boolean).join('\n\n'),
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-[#0ca678] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#098c65]"
                        >
                          {ACTIONS.startSolution} →
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
