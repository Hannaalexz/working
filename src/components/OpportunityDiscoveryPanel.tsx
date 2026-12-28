import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  Globe,
  Link2,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import {
  WORKSPACE_SETTINGS_EVENT,
  loadWorkspaceSettings,
  type WorkspaceSettings,
} from '../lib/workspaceSettings.ts';
import {
  SAVED_OPPORTUNITY_STATUSES,
  type DiscoveredOpportunityRecord,
  type KnowledgeDoc,
  type OpportunityAiAssessment,
  type OpportunityPriority,
  type SavedOpportunityRecord,
  type SavedOpportunityStatus,
  type TenderPreparedSolution,
} from '../types/enterprise.ts';
import {
  EmptyState,
  FilePickerField,
  PaginationControls,
  StatusBadge,
  type BadgeTone,
} from './ui/WorkspacePrimitives.tsx';

interface Props {
  branchFilter: string;
  canManageSaved: boolean;
  initialSubTab?: 'discover' | 'saved';
  defaultSavedFilter?: string;
  hideSubTabs?: boolean;
  onOpenSettings?: () => void;
  onSavedChanged?: () => void;
  onOpenAiWithPrompt?: (prompt: string) => void;
  onStartRequirements?: (payload: {
    sourceType?: 'opportunity' | 'tender';
    opportunityId?: string;
    allowQuotation?: boolean;
    autoPrepareWithAi?: boolean;
    attachedSolution?: TenderPreparedSolution;
    title: string;
    organization: string;
    reference?: string;
    deadline?: string;
    category?: string;
    notes?: string;
    productIds?: Array<{ productId: string; quantity?: number }>;
  }) => void;
}

interface DiscoverApiResponse {
  opportunities: DiscoveredOpportunityRecord[];
  liveCount: number;
  demoCount: number;
  hasLiveData: boolean;
  notice: string;
}

const DOMAIN_KEYWORDS = [
  'printer',
  'printing',
  'mfp',
  'multifunction',
  'scanner',
  'scanning',
  'photocopier',
  'copier',
  'toner',
  'ink',
  'cartridge',
  'fuser',
  'laptop',
  'notebook',
  'desktop',
  'computer',
  'workstation',
  'server',
  'rack',
  'storage',
  'nas',
  'switch',
  'poe',
  'router',
  'wifi',
  'wi-fi',
  'wireless',
  'access point',
  'network',
  'networking',
  'sfp',
  'cabling',
  'ups',
  'power backup',
  'data center',
  'datacenter',
  'it equipment',
  'ict',
  'hardware',
  'office equipment',
  'it infrastructure',
  'digital',
  'technology',
];

function computeRelevanceScore(opp: DiscoveredOpportunityRecord): number {
  const haystack = `${opp.title} ${opp.description} ${opp.category} ${opp.procuringOrganization}`.toLowerCase();
  let score = 0;
  for (const kw of DOMAIN_KEYWORDS) {
    if (haystack.includes(kw)) {
      // Weight exact hardware/product matches higher than generic terms
      score += ['digital', 'technology', 'hardware', 'office equipment'].includes(kw) ? 1 : 3;
    }
  }
  if (opp.deadline) score += 1;
  return score;
}

function cleanDisplayText(text: string): string {
  return text
    .replace(/^Synthetic demo (?:opportunity|RFQ|RFP|notice)\s*/i, '')
    .replace(/\s*\(kb_[a-z0-9_]+\)/gi, '')
    .replace(/^Sample:\s*/i, '')
    .trim();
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
  defaultSavedFilter = 'all',
  hideSubTabs = false,
  onOpenSettings,
  onSavedChanged,
  onOpenAiWithPrompt,
  onStartRequirements,
}) => {
  const [subTab, setSubTab] = useState<'discover' | 'saved'>(initialSubTab);
  const [workspaceSettings, setWorkspaceSettings] = useState<WorkspaceSettings>(() =>
    loadWorkspaceSettings(),
  );

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    const sync = () => setWorkspaceSettings(loadWorkspaceSettings());
    window.addEventListener(WORKSPACE_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(WORKSPACE_SETTINGS_EVENT, sync);
  }, []);

  const enabledWebsites = useMemo(
    () => workspaceSettings.tenderWebsites.filter((w) => w.enabled),
    [workspaceSettings.tenderWebsites],
  );

  const [allDiscovered, setAllDiscovered] = useState<DiscoveredOpportunityRecord[]>([]);
  const [saved, setSaved] = useState<SavedOpportunityRecord[]>([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Search & optional filters
  const [q, setQ] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [websiteFilter, setWebsiteFilter] = useState('all');
  const [category, setCategory] = useState('all');
  const [opportunityType, setOpportunityType] = useState('all');
  const [deadlineBefore, setDeadlineBefore] = useState('');
  const [relevantOnly, setRelevantOnly] = useState(true);

  const activeFilterCount =
    (websiteFilter !== 'all' ? 1 : 0) +
    (category !== 'all' ? 1 : 0) +
    (opportunityType !== 'all' ? 1 : 0) +
    (deadlineBefore ? 1 : 0) +
    (!relevantOnly ? 1 : 0);

  // Fit assessments cache
  const [assessments, setAssessments] = useState<Record<string, OpportunityAiAssessment>>({});
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [preparingSolutionId, setPreparingSolutionId] = useState<string | null>(null);

  // Attached RFP docs & extra tender details inside Saved Tender modal
  const [rfpLibraryDocs, setRfpLibraryDocs] = useState<KnowledgeDoc[]>([]);
  const [rfpLinkDocId, setRfpLinkDocId] = useState('');
  const [uploadingTenderRfp, setUploadingTenderRfp] = useState(false);
  const [tenderRfpError, setTenderRfpError] = useState('');
  const [tenderExtraDetails, setTenderExtraDetails] = useState('');

  // Modals
  const [selectedDiscovered, setSelectedDiscovered] = useState<DiscoveredOpportunityRecord | null>(
    null,
  );
  const [selectedSaved, setSelectedSaved] = useState<SavedOpportunityRecord | null>(null);

  // Saved filter
  const [savedSearch, setSavedSearch] = useState('');
  const [savedStatusFilter, setSavedStatusFilter] = useState(defaultSavedFilter);

  useEffect(() => {
    setSavedStatusFilter(defaultSavedFilter);
  }, [defaultSavedFilter]);

  useEffect(() => {
    if (!selectedDiscovered && !selectedSaved) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedDiscovered(null);
        setSelectedSaved(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedDiscovered, selectedSaved]);

  const runDiscovery = useCallback(async () => {
    setLoadingDiscover(true);
    setError('');
    setNotice('');
    try {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('category', category);
      if (opportunityType !== 'all') params.set('opportunityType', opportunityType);
      if (deadlineBefore) params.set('deadlineBefore', deadlineBefore);
      params.set('includeDemo', String(workspaceSettings.includeDemoListings));

      const results: DiscoveredOpportunityRecord[] = [];
      const seenLinks = new Set<string>();

      const worldBankEnabled = enabledWebsites.some(
        (site) => site.id === 'world-bank-proc' || site.url.includes('worldbank.org'),
      );

      if (worldBankEnabled || workspaceSettings.includeDemoListings) {
        if (!worldBankEnabled) {
          params.set('sourceId', 'demo-fixtures');
        }
        const res = await apiRequestJson<DiscoverApiResponse>(
          `/api/opportunities/discover?${params.toString()}`,
          { method: 'GET' },
        );
        for (const item of Array.isArray(res.opportunities) ? res.opportunities : []) {
          const key = item.originalLink || item.id;
          if (!seenLinks.has(key)) {
            seenLinks.add(key);
            results.push(item);
          }
        }
      }

      // Check additional enabled custom tender websites configured in Settings
      const customSites = enabledWebsites.filter(
        (site) => site.id !== 'world-bank-proc' && !site.url.includes('worldbank.org'),
      );

      if (customSites.length > 0) {
        const extraResponses = await Promise.allSettled(
          customSites.map((site) =>
            apiRequestJson<{ opportunities: DiscoveredOpportunityRecord[] }>(
              '/api/opportunities/discover-url',
              {
                method: 'POST',
                body: JSON.stringify({ url: site.url, sourceType: site.sourceType }),
              },
            ).then((res) => ({ site, res })),
          ),
        );
        let skippedSites = 0;
        for (const settled of extraResponses) {
          if (settled.status === 'fulfilled' && Array.isArray(settled.value.res.opportunities)) {
            const { site, res } = settled.value;
            for (const item of res.opportunities) {
              const key = item.originalLink || item.id;
              if (!seenLinks.has(key)) {
                seenLinks.add(key);
                results.push({
                  ...item,
                  sourceName: site.name || item.sourceName,
                  sourceUrl: site.url,
                });
              }
            }
          } else {
            skippedSites += 1;
          }
        }
        if (skippedSites > 0) {
          setNotice(
            `${skippedSites} saved website${skippedSites === 1 ? '' : 's'} could not be read automatically.`,
          );
        }
      }

      setAllDiscovered(results);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load opportunities.');
      setAllDiscovered([]);
    } finally {
      setLoadingDiscover(false);
    }
  }, [
    category,
    deadlineBefore,
    enabledWebsites,
    opportunityType,
    workspaceSettings.includeDemoListings,
  ]);

  const loadSaved = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const params = new URLSearchParams();
      if (branchFilter && branchFilter !== 'all') params.set('branchId', branchFilter);
      if (savedStatusFilter !== 'all' && savedStatusFilter !== 'follow-up') {
        params.set('status', savedStatusFilter);
      }
      const res = await apiRequestJson<{ opportunities: SavedOpportunityRecord[] }>(
        `/api/opportunities/saved?${params.toString()}`,
        { method: 'GET' },
      );
      setSaved(Array.isArray(res.opportunities) ? res.opportunities : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load saved opportunities.');
      setSaved([]);
    } finally {
      setLoadingSaved(false);
    }
  }, [branchFilter, savedStatusFilter]);

  useEffect(() => {
    void runDiscovery();
    void loadSaved();
  }, [loadSaved, runDiscovery]);

  // Available website names for filter dropdown
  const websiteOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of enabledWebsites) names.add(s.name);
    for (const item of allDiscovered) {
      if (item.sourceName) names.add(item.sourceName);
    }
    return Array.from(names).sort();
  }, [enabledWebsites, allDiscovered]);

  // Client-side search (including site name/URL!), website filter, relevance ranking & filtering
  const filteredDiscovered = useMemo(() => {
    const query = q.trim().toLowerCase();
    const scored = allDiscovered
      .map((opp) => ({ opp, score: computeRelevanceScore(opp) }))
      .filter(({ opp, score }) => {
        if (websiteFilter !== 'all' && opp.sourceName !== websiteFilter) {
          return false;
        }
        if (category !== 'all' && !opp.category.toLowerCase().includes(category.toLowerCase())) {
          return false;
        }
        if (opportunityType !== 'all' && opp.opportunityType !== opportunityType) {
          return false;
        }
        if (deadlineBefore && opp.deadline && opp.deadline > deadlineBefore) {
          return false;
        }
        if (query) {
          const haystack = [
            opp.title,
            opp.description,
            opp.procuringOrganization,
            opp.sourceName,
            opp.sourceUrl,
            opp.originalLink,
            opp.country,
            opp.referenceNumber,
            opp.category,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(query)) return false;
        } else if (relevantOnly && score === 0) {
          // Automatically hide unrelated tenders when no explicit keyword search is entered
          return false;
        }
        return true;
      })
      .sort((a, b) => b.score - a.score);

    return scored.map((entry) => entry.opp);
  }, [allDiscovered, category, deadlineBefore, opportunityType, q, relevantOnly, websiteFilter]);

  const hiddenByRelevanceCount = useMemo(() => {
    if (!relevantOnly || q.trim()) return 0;
    return Math.max(0, allDiscovered.length - filteredDiscovered.length);
  }, [allDiscovered.length, filteredDiscovered.length, q, relevantOnly]);

  const filteredSaved = useMemo(() => {
    const query = savedSearch.trim().toLowerCase();
    return saved.filter((item) => {
      if (
        savedStatusFilter === 'follow-up' &&
        !item.followUpDate &&
        !['New', 'Under Evaluation', 'Potential Fit', 'Preparing Response'].includes(
          item.internalStatus,
        )
      ) {
        return false;
      }
      if (!query) return true;
      return `${item.title} ${item.procuringOrganization} ${item.description} ${item.assignedOwnerName || ''}`
        .toLowerCase()
        .includes(query);
    });
  }, [saved, savedSearch, savedStatusFilter]);

  const discoverPage = usePaginatedItems(filteredDiscovered, 6);
  const savedPage = usePaginatedItems(filteredSaved, 8);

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
      setError(err instanceof Error ? err.message : 'Could not check fit right now.');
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
      setNotice(`Saved "${cleanDisplayText(opp.title)}".`);
      await loadSaved();
      onSavedChanged?.();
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
      aiAssessment?: OpportunityAiAssessment;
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
      setSelectedSaved((prev) => (prev && prev.id === id ? res.opportunity : prev));
      onSavedChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update opportunity.');
    }
  }

  async function handleDeleteSaved(id: string) {
    try {
      await apiRequestJson(`/api/opportunities/saved/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      setSaved((prev) => prev.filter((item) => item.id !== id));
      setSelectedSaved((prev) => (prev && prev.id === id ? null : prev));
      onSavedChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove opportunity.');
    }
  }

  const loadRfpLibraryDocs = useCallback(async () => {
    try {
      const res = await apiRequestJson<{ documents: KnowledgeDoc[] }>(
        '/api/knowledge/documents?resourceGroup=customer-requirements',
        { method: 'GET' },
      );
      setRfpLibraryDocs(Array.isArray(res.documents) ? res.documents.filter((d) => !d.isArchived) : []);
    } catch {
      // Non-fatal: keep existing list
    }
  }, []);

  useEffect(() => {
    if (!selectedSaved) return;
    setTenderExtraDetails(selectedSaved.followUpNotes || '');
    setTenderRfpError('');
    setRfpLinkDocId('');
    void loadRfpLibraryDocs();
  }, [selectedSaved?.id, loadRfpLibraryDocs]);

  function getTenderRefKey(item: SavedOpportunityRecord): string {
    return (item.referenceNumber || item.id).trim();
  }

  function getAttachedRfpDocsForTender(item: SavedOpportunityRecord): KnowledgeDoc[] {
    const refKey = getTenderRefKey(item).toLowerCase();
    const idKey = item.id.toLowerCase();
    return rfpLibraryDocs.filter((d) => {
      const docRef = (d.linkedOpportunityRef || '').trim().toLowerCase();
      return docRef && (docRef === refKey || docRef === idKey);
    });
  }

  async function handleUploadTenderRfpFile(item: SavedOpportunityRecord, file: File) {
    setTenderRfpError('');
    const maxBytes = 5 * 1024 * 1024;
    if (file.size > maxBytes) {
      setTenderRfpError('RFP file exceeds the 5 MB PostgreSQL storage limit.');
      return;
    }
    setUploadingTenderRfp(true);
    try {
      const fileBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Could not read file.'));
        reader.onerror = () => reject(new Error('Could not read file in browser.'));
        reader.readAsDataURL(file);
      });
      const refKey = getTenderRefKey(item);
      const baseTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
      const uploaded = await apiRequestJson<{ document: KnowledgeDoc }>(
        '/api/knowledge/documents',
        {
          method: 'POST',
          body: JSON.stringify({
            title: `${cleanDisplayText(item.title).slice(0, 50)} — ${baseTitle || 'RFP'}`,
            category: 'Customer RFP',
            resourceGroup: 'customer-requirements',
            linkedOpportunityRef: refKey,
            sourceFilename: file.name,
            mimeType: file.type || 'application/pdf',
            fileBase64,
          }),
        },
      );
      setRfpLibraryDocs((prev) => [uploaded.document, ...prev.filter((d) => d.id !== uploaded.document.id)]);
      setNotice(`Attached RFP "${uploaded.document.title}" to this tender. Click Regenerate with Attached RFP to update the solution.`);
    } catch (err) {
      setTenderRfpError(err instanceof Error ? err.message : 'Failed to upload RFP document.');
    } finally {
      setUploadingTenderRfp(false);
    }
  }

  async function handleLinkExistingRfp(item: SavedOpportunityRecord, docId: string) {
    if (!docId) return;
    setTenderRfpError('');
    try {
      const refKey = getTenderRefKey(item);
      const res = await apiRequestJson<{ document: KnowledgeDoc }>(
        `/api/knowledge/documents/${encodeURIComponent(docId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ linkedOpportunityRef: refKey }),
        },
      );
      setRfpLibraryDocs((prev) => prev.map((d) => (d.id === docId ? res.document : d)));
      setRfpLinkDocId('');
      setNotice(`Linked RFP "${res.document.title}" to this tender.`);
    } catch (err) {
      setTenderRfpError(err instanceof Error ? err.message : 'Could not link existing RFP document.');
    }
  }

  async function handleUnlinkRfp(docId: string) {
    setTenderRfpError('');
    try {
      const res = await apiRequestJson<{ document: KnowledgeDoc }>(
        `/api/knowledge/documents/${encodeURIComponent(docId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ linkedOpportunityRef: '' }),
        },
      );
      setRfpLibraryDocs((prev) => prev.map((d) => (d.id === docId ? res.document : d)));
    } catch (err) {
      setTenderRfpError(err instanceof Error ? err.message : 'Could not unlink RFP document.');
    }
  }

  async function handlePrepareAndAttachSolutionForSaved(
    item: SavedOpportunityRecord,
    options?: { extraDetails?: string; extraDocIds?: string[] },
  ) {
    setPreparingSolutionId(item.id);
    setError('');
    setTenderRfpError('');
    setNotice('');
    try {
      const effectiveNotes =
        options?.extraDetails !== undefined ? options.extraDetails : item.followUpNotes || '';
      if (options?.extraDetails !== undefined && options.extraDetails !== (item.followUpNotes || '')) {
        await handleUpdateSaved(item.id, { followUpNotes: options.extraDetails });
      }
      const attachedDocs = getAttachedRfpDocsForTender(item);
      const sourceDocumentIds = Array.from(
        new Set([...attachedDocs.map((d) => d.id), ...(options?.extraDocIds ?? [])]),
      );
      const requestText = [
        cleanDisplayText(item.title),
        cleanDisplayText(item.description),
        item.extractedRequirements.length > 0 ? `Requirements:\n${item.extractedRequirements.join('\n')}` : '',
        effectiveNotes ? `Additional RFP / Tender Details:\n${effectiveNotes}` : '',
        item.category ? `Category: ${item.category}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      const res = await apiRequestJson<{
        solution: { tenderPreparedSolution?: TenderPreparedSolution };
        opportunity: SavedOpportunityRecord | null;
      }>('/api/solutions/prepare-with-ai', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'tender',
          opportunityId: item.id,
          title: cleanDisplayText(item.title),
          organization: item.procuringOrganization,
          reference: getTenderRefKey(item),
          deadline: item.deadline,
          requestText,
          sourceDocumentIds: sourceDocumentIds.length > 0 ? sourceDocumentIds : undefined,
          branchId: item.branchId || branchFilter,
        }),
      });
      if (res.opportunity) {
        setSaved((prev) => prev.map((s) => (s.id === res.opportunity!.id ? res.opportunity! : s)));
        setSelectedSaved(res.opportunity);
        onSavedChanged?.();
        setNotice(
          sourceDocumentIds.length > 0
            ? `Regenerated tender solution using ${sourceDocumentIds.length} attached RFP document(s) (no quotation created).`
            : `Solution prepared and attached to "${cleanDisplayText(item.title)}" (documented only — no quotation created).`,
        );
      } else {
        setNotice('Solution prepared for tender.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare solution for tender.');
    } finally {
      setPreparingSolutionId(null);
    }
  }

  async function handlePrepareAndAttachSolutionForDiscovered(opp: DiscoveredOpportunityRecord) {
    if (!canManageSaved) {
      launchSolutionFromDiscovered(opp);
      return;
    }
    setPreparingSolutionId(opp.id);
    setError('');
    setNotice('');
    try {
      // Find existing saved record for this tender URL or save it first so the solution persists in PostgreSQL
      let savedRecord = saved.find((s) => s.originalLink === opp.originalLink);
      if (!savedRecord) {
        const saveRes = await apiRequestJson<{ opportunity: SavedOpportunityRecord }>(
          '/api/opportunities/saved',
          {
            method: 'POST',
            body: JSON.stringify({
              opportunity: opp,
              branchId: branchFilter && branchFilter.toLowerCase() !== 'all' ? branchFilter : undefined,
              aiAssessment: assessments[opp.id],
              internalStatus: 'Preparing Response',
              priority: 'Medium',
            }),
          },
        );
        savedRecord = saveRes.opportunity;
        setSaved((prev) => [savedRecord!, ...prev.filter((s) => s.id !== savedRecord!.id)]);
      }

      const requestText = [
        cleanDisplayText(opp.title),
        cleanDisplayText(opp.description),
        opp.rawSourceText ? opp.rawSourceText.slice(0, 2500) : '',
        opp.category ? `Category: ${opp.category}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const res = await apiRequestJson<{
        opportunity: SavedOpportunityRecord | null;
      }>('/api/solutions/prepare-with-ai', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'tender',
          opportunityId: savedRecord.id,
          title: cleanDisplayText(opp.title),
          organization: opp.procuringOrganization,
          reference: opp.referenceNumber || savedRecord.id,
          deadline: opp.deadline,
          requestText,
          branchId: savedRecord.branchId || branchFilter,
        }),
      });
      const updated = res.opportunity ?? savedRecord;
      setSaved((prev) => [updated, ...prev.filter((s) => s.id !== updated.id)]);
      onSavedChanged?.();
      setSelectedDiscovered(null);
      setSelectedSaved(updated);
      setSubTab('saved');
      setNotice(
        `Tender saved with AI-prepared solution attached to "${cleanDisplayText(updated.title)}" (documented only — no quotation created).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not prepare and attach tender solution.');
    } finally {
      setPreparingSolutionId(null);
    }
  }

  async function handleApproveTenderSolution(item: SavedOpportunityRecord) {
    const attached = item.aiAssessment?.attachedSolution;
    if (!attached || !item.aiAssessment) return;
    const nextAssessment: OpportunityAiAssessment = {
      ...item.aiAssessment,
      attachedSolution: {
        ...attached,
        approvalStatus: 'approved',
        approvedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };
    await handleUpdateSaved(item.id, { aiAssessment: nextAssessment });
    setNotice(`Approved attached solution for "${cleanDisplayText(item.title)}" (no quotation generated).`);
  }

  function launchSolutionFromDiscovered(opp: DiscoveredOpportunityRecord) {
    if (!onStartRequirements) return;
    const assessment = assessments[opp.id];
    const noteParts = [
      opp.description,
      opp.category ? `Category: ${opp.category}` : '',
      opp.deadline ? `Deadline: ${opp.deadline}` : '',
      assessment?.advisoryExplanation ? `Assessment: ${assessment.advisoryExplanation}` : '',
      assessment?.requestedProductsAndServices?.length
        ? `Requested items: ${assessment.requestedProductsAndServices.join(', ')}`
        : '',
    ].filter(Boolean);
    setSelectedDiscovered(null);
    onStartRequirements({
      sourceType: 'tender',
      allowQuotation: false,
      autoPrepareWithAi: !assessment?.productMatches?.length,
      title: cleanDisplayText(opp.title),
      organization: opp.procuringOrganization,
      reference: opp.referenceNumber || opp.id,
      deadline: opp.deadline,
      category: opp.category,
      notes: noteParts.join('\n\n'),
      productIds: assessment?.productMatches?.slice(0, 6).map((m) => ({
        productId: m.productId,
        quantity: 1,
      })),
    });
  }

  function launchSolutionFromSaved(item: SavedOpportunityRecord) {
    if (!onStartRequirements) return;
    const attached = item.aiAssessment?.attachedSolution;
    const noteParts = [
      cleanDisplayText(item.description),
      attached?.summary ? `Prepared Solution Summary: ${attached.summary}` : '',
      item.followUpNotes ? `Notes: ${item.followUpNotes}` : '',
      item.category ? `Category: ${item.category}` : '',
      item.deadline ? `Deadline: ${item.deadline}` : '',
    ].filter(Boolean);
    setSelectedSaved(null);
    onStartRequirements({
      sourceType: 'tender',
      opportunityId: item.id,
      allowQuotation: false,
      autoPrepareWithAi: !attached,
      attachedSolution: attached,
      title: attached?.title || cleanDisplayText(item.title),
      organization: item.procuringOrganization,
      reference: item.referenceNumber || item.id,
      deadline: item.deadline,
      category: item.category,
      notes: noteParts.join('\n\n'),
      productIds: attached
        ? attached.recommendedItems.map((m) => ({ productId: m.productId, quantity: m.quantity }))
        : item.relevantProductMatches?.slice(0, 6).map((m) => ({
            productId: m.productId,
            quantity: 1,
          })),
    });
  }

  const savedUrls = new Set(saved.map((s) => s.originalLink));

  return (
    <div className="space-y-4">
      {!hideSubTabs && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('discover')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'discover'
                ? 'bg-ink text-white'
                : 'border border-edge bg-surface text-copy hover:bg-mist'
            }`}
          >
            Discover ({filteredDiscovered.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('saved');
              void loadSaved();
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              subTab === 'saved'
                ? 'bg-brand text-white'
                : 'border border-edge bg-surface text-copy hover:bg-mist'
            }`}
          >
            Saved ({saved.length})
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-line bg-surface px-3.5 py-2 text-xs text-copy">
          {notice}
        </div>
      )}

      {/* DISCOVER TAB */}
      {subTab === 'discover' && (
        <div className="space-y-4">
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-quiet" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search by tender, organization, or website (e.g. printer, world, UN)…"
                  className="w-full rounded-lg border border-edge bg-surface py-2 pl-9 pr-3 text-xs text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
                />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowFilters((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    showFilters || activeFilterCount > 0
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-edge bg-surface text-copy hover:bg-mist'
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" />
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </button>
                <button
                  type="button"
                  disabled={loadingDiscover}
                  onClick={() => void runDiscovery()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingDiscover ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {showFilters && (
              <div className="space-y-3 border-t border-mist pt-3">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  <select
                    aria-label="Website"
                    value={websiteFilter}
                    onChange={(e) => setWebsiteFilter(e.target.value)}
                    className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="all">All websites</option>
                    {websiteOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="all">All categories</option>
                    <option value="Printing">Printing &amp; Imaging</option>
                    <option value="Hardware">IT Hardware &amp; Power</option>
                    <option value="Infrastructure">Infrastructure &amp; Networking</option>
                    <option value="Institutional">Institutional</option>
                  </select>
                  <select
                    aria-label="Type"
                    value={opportunityType}
                    onChange={(e) => setOpportunityType(e.target.value)}
                    className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="all">All types</option>
                    <option value="Public Tender">Public Tender</option>
                    <option value="RFP">RFP</option>
                    <option value="RFQ">RFQ</option>
                    <option value="Expression of Interest">Expression of Interest</option>
                    <option value="Framework Agreement">Framework Agreement</option>
                    <option value="Corporate Procurement">Corporate</option>
                  </select>
                  <input
                    type="date"
                    aria-label="Deadline before"
                    value={deadlineBefore}
                    onChange={(e) => setDeadlineBefore(e.target.value)}
                    className="rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-xs text-ink"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-copy">
                    <input
                      type="checkbox"
                      checked={relevantOnly}
                      onChange={(e) => setRelevantOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-edge text-brand focus:ring-brand"
                    />
                    Only show tenders relevant to our products
                  </label>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setWebsiteFilter('all');
                        setCategory('all');
                        setOpportunityType('all');
                        setDeadlineBefore('');
                        setRelevantOnly(true);
                      }}
                      className="font-medium text-brand hover:underline"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mist pt-2.5 text-xs text-muted">
              <div className="flex flex-wrap items-center gap-1.5">
                <Globe className="h-3.5 w-3.5 text-quiet" />
                <span>
                  {enabledWebsites.length === 0
                    ? 'No tender websites enabled.'
                    : enabledWebsites.map((w) => w.name).join(' · ')}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span>
                  {filteredDiscovered.length} matching
                  {hiddenByRelevanceCount > 0 ? ` (${hiddenByRelevanceCount} unrelated hidden)` : ''}
                </span>
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                  >
                    <Settings className="h-3 w-3" />
                    Manage websites
                  </button>
                )}
              </div>
            </div>
          </div>

          {loadingDiscover ? (
            <div className="rounded-xl border border-line bg-surface py-10 text-center text-xs text-muted">
              Checking your saved websites…
            </div>
          ) : filteredDiscovered.length === 0 ? (
            <EmptyState title="No matching tenders">
              Try a different search, turn off “Only show tenders relevant to our products” in Filters, or enable more websites in Settings.
            </EmptyState>
          ) : (
            <>
              <div className="grid gap-3">
                {discoverPage.pageItems.map((opp) => {
                  const assessment = assessments[opp.id];
                  const isSaved = savedUrls.has(opp.originalLink);
                  const link = safeHref(opp.originalLink);
                  return (
                    <article
                      key={opp.id}
                      className="space-y-2.5 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-edge"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                            <span className="font-medium text-copy">{opp.sourceName}</span>
                            <span>·</span>
                            <span>{opp.opportunityType}</span>
                            {opp.deadline && (
                              <>
                                <span>·</span>
                                <span>Due {opp.deadline}</span>
                              </>
                            )}
                            {assessment && (
                              <StatusBadge tone={relevanceTone(assessment.advisoryRelevance)}>
                                {assessment.advisoryRelevance}
                              </StatusBadge>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedDiscovered(opp)}
                            className="text-left text-sm font-semibold text-ink hover:text-brand hover:underline"
                          >
                            {cleanDisplayText(opp.title)}
                          </button>
                          <p className="text-xs text-muted">
                            {opp.procuringOrganization}
                            {opp.country ? ` · ${opp.country}` : ''}
                          </p>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedDiscovered(opp)}
                            title="View details"
                            aria-label={`View ${cleanDisplayText(opp.title)}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={analyzingId === opp.id}
                            onClick={() => void handleAnalyze(opp)}
                            className="inline-flex items-center gap-1 rounded-lg border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-medium text-copy hover:bg-mist disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-brand" />
                            {analyzingId === opp.id ? 'Checking…' : 'Check Fit'}
                          </button>
                          {canManageSaved && (
                            <button
                              type="button"
                              disabled={savingId === opp.id || isSaved}
                              onClick={() => void handleSaveOpportunity(opp)}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-70 ${
                                isSaved
                                  ? 'border border-brand/40 bg-brand-soft text-brand'
                                  : 'bg-ink text-white hover:bg-ink'
                              }`}
                            >
                              {isSaved ? (
                                <BookmarkCheck className="h-3.5 w-3.5" />
                              ) : (
                                <Bookmark className="h-3.5 w-3.5" />
                              )}
                              {isSaved ? 'Saved' : 'Save'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mist pt-2 text-[11px]">
                        <span className="line-clamp-1 max-w-2xl text-muted">
                          {cleanDisplayText(opp.description)}
                        </span>
                        <div className="flex shrink-0 items-center gap-3">
                          {link && (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-copy hover:text-ink hover:underline"
                            >
                              Open Tender
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={preparingSolutionId === opp.id}
                            onClick={() => void handlePrepareAndAttachSolutionForDiscovered(opp)}
                            className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                          >
                            <Sparkles className="h-3 w-3" />
                            {preparingSolutionId === opp.id ? 'Preparing…' : 'AI Solution & Attach'}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              <PaginationControls
                page={discoverPage.page}
                pageCount={discoverPage.pageCount}
                pageSize={discoverPage.pageSize}
                totalItems={discoverPage.totalItems}
                onPageChange={discoverPage.setPage}
                label="tenders"
              />
            </>
          )}
        </div>
      )}

      {/* SAVED TAB — clean scannable list with View/Edit pop-up */}
      {subTab === 'saved' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-quiet" />
              <input
                type="text"
                value={savedSearch}
                onChange={(e) => setSavedSearch(e.target.value)}
                placeholder="Search saved opportunities…"
                className="w-full rounded-lg border border-edge bg-surface py-1.5 pl-8 pr-3 text-xs text-ink focus:border-brand focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter status"
              value={savedStatusFilter}
              onChange={(e) => setSavedStatusFilter(e.target.value)}
              className="rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs text-ink"
            >
              <option value="all">All statuses</option>
              <option value="follow-up">Needs follow-up</option>
              {SAVED_OPPORTUNITY_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          {loadingSaved ? (
            <div className="rounded-xl border border-line bg-surface py-10 text-center text-xs text-muted">
              Loading saved opportunities…
            </div>
          ) : filteredSaved.length === 0 ? (
            <EmptyState title="No saved opportunities yet">
              Save tenders from Discover to review and track them here.
            </EmptyState>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[660px] text-left text-xs">
                    <thead className="border-b border-line bg-wash text-muted">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Opportunity</th>
                        <th className="px-3 py-2.5 font-medium">Due</th>
                        <th className="px-3 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-mist">
                      {savedPage.pageItems.map((item) => {
                        const link = safeHref(item.originalLink);
                        return (
                          <tr key={item.id} className="hover:bg-wash">
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedSaved(item)}
                                  className="text-left font-semibold text-ink hover:text-brand hover:underline"
                                >
                                  {cleanDisplayText(item.title)}
                                </button>
                                {item.aiAssessment?.attachedSolution && (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedSaved(item)}
                                    className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-dark hover:opacity-90"
                                  >
                                    <Sparkles className="h-2.5 w-2.5 text-brand" />
                                    Solution Attached ·{' '}
                                    {item.aiAssessment.attachedSolution.approvalStatus === 'approved'
                                      ? 'Approved'
                                      : 'Needs Review'}{' '}
                                    ({item.aiAssessment.attachedSolution.recommendedItems.length})
                                  </button>
                                )}
                              </div>
                              <div className="mt-0.5 text-[11px] text-muted">
                                {item.procuringOrganization}
                                {item.assignedOwnerName ? ` · ${item.assignedOwnerName}` : ''}
                                {item.aiAssessment?.attachedSolution ? ' · Documented only (no quotation)' : ''}
                              </div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap text-muted">
                              {item.deadline || item.followUpDate || '—'}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <StatusBadge tone={statusTone(item.internalStatus)}>
                                {item.internalStatus}
                              </StatusBadge>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedSaved(item)}
                                  title="View / Edit"
                                  aria-label={`View ${cleanDisplayText(item.title)}`}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-edge bg-surface text-muted hover:bg-mist hover:text-ink"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={preparingSolutionId === item.id}
                                  onClick={() =>
                                    item.aiAssessment?.attachedSolution
                                      ? setSelectedSaved(item)
                                      : void handlePrepareAndAttachSolutionForSaved(item)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                                >
                                  {item.aiAssessment?.attachedSolution ? (
                                    <>
                                      View Solution
                                      <ArrowRight className="h-3 w-3" />
                                    </>
                                  ) : (
                                    <>
                                      <Sparkles className="h-3 w-3" />
                                      {preparingSolutionId === item.id ? 'Preparing…' : 'AI Solution'}
                                    </>
                                  )}
                                </button>
                                {link && (
                                  <a
                                    href={link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label="Open original tender"
                                    title="Open original tender"
                                    className="rounded-md border border-edge bg-surface p-1.5 text-muted hover:bg-mist hover:text-ink"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                                {canManageSaved && (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${item.title}`}
                                    title="Remove"
                                    onClick={() => void handleDeleteSaved(item.id)}
                                    className="rounded-md p-1.5 text-quiet hover:bg-danger-soft hover:text-danger"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <PaginationControls
                page={savedPage.page}
                pageCount={savedPage.pageCount}
                pageSize={savedPage.pageSize}
                totalItems={savedPage.totalItems}
                onPageChange={savedPage.setPage}
                label="saved opportunities"
              />
            </>
          )}
        </div>
      )}

      {/* DISCOVER TENDER DETAIL POP-UP */}
      {selectedDiscovered && (() => {
        const opp = selectedDiscovered;
        const assessment = assessments[opp.id];
        const isSaved = savedUrls.has(opp.originalLink);
        const link = safeHref(opp.originalLink);
        return (
          <div
            className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedDiscovered(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Tender details"
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4 border-b border-line bg-wash px-6 py-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                    <span className="font-medium text-copy">{opp.sourceName}</span>
                    <span>·</span>
                    <span>{opp.opportunityType}</span>
                    {opp.referenceNumber && (
                      <>
                        <span>·</span>
                        <span className="font-mono">{opp.referenceNumber}</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-ink">
                    {cleanDisplayText(opp.title)}
                  </h3>
                  <p className="text-xs text-muted">
                    {opp.procuringOrganization}
                    {opp.country ? ` · ${opp.country}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setSelectedDiscovered(null)}
                  className="rounded-lg p-1.5 text-muted hover:bg-line/60 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
                <dl className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-wash p-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-[11px] text-muted">Published</dt>
                    <dd className="mt-0.5 font-medium text-ink">
                      {opp.publicationDate || 'Not stated'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Deadline</dt>
                    <dd className="mt-0.5 font-medium text-ink">
                      {opp.deadline || 'Not stated'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Category</dt>
                    <dd className="mt-0.5 font-medium text-ink">{opp.category}</dd>
                  </div>
                </dl>

                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-ink">Summary</h4>
                  <p className="leading-relaxed text-copy">
                    {cleanDisplayText(opp.description)}
                  </p>
                </div>

                {assessment ? (
                  <div className="space-y-3 rounded-xl border border-line bg-wash p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-ink">Fit Assessment</span>
                        <StatusBadge tone={relevanceTone(assessment.advisoryRelevance)}>
                          {assessment.advisoryRelevance}
                        </StatusBadge>
                      </div>
                      {onOpenAiWithPrompt && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDiscovered(null);
                            onOpenAiWithPrompt(
                              `Help evaluate this opportunity: "${opp.title}" (${opp.procuringOrganization}). Key items: ${assessment.requestedProductsAndServices.join(', ') || 'see description'}.`,
                            );
                          }}
                          className="font-medium text-brand hover:underline"
                        >
                          Ask AMU →
                        </button>
                      )}
                    </div>
                    <p className="text-copy">{assessment.advisoryExplanation}</p>
                    {assessment.productMatches.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted">
                          Matching products
                        </div>
                        <ul className="space-y-1">
                          {assessment.productMatches.map((m) => (
                            <li
                              key={m.productId}
                              className="flex items-center justify-between rounded-lg border border-line bg-surface px-3 py-1.5"
                            >
                              <span className="text-ink">
                                {m.productName}{' '}
                                <span className="font-mono text-[11px] text-muted">
                                  ({m.sku})
                                </span>
                              </span>
                              <StatusBadge tone={m.fitLevel === 'Strong' ? 'success' : 'neutral'}>
                                {m.fitLevel}
                              </StatusBadge>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {assessment.missingProductInfo.length > 0 && (
                      <p className="text-[11px] text-warning">
                        To verify: {assessment.missingProductInfo.join(' · ')}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-edge px-4 py-3">
                    <span className="text-muted">
                      Check how well this tender matches your product catalogue.
                    </span>
                    <button
                      type="button"
                      disabled={analyzingId === opp.id}
                      onClick={() => void handleAnalyze(opp)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 font-medium text-ink hover:bg-mist disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5 text-brand" />
                      {analyzingId === opp.id ? 'Checking…' : 'Check Fit'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-wash px-6 py-3">
                <div>
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                    >
                      Open Original Tender
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManageSaved && (
                    <button
                      type="button"
                      disabled={savingId === opp.id || isSaved}
                      onClick={() => void handleSaveOpportunity(opp)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-70 ${
                        isSaved
                          ? 'border border-brand/40 bg-brand-soft text-brand'
                          : 'bg-ink text-white hover:bg-ink'
                      }`}
                    >
                      {isSaved ? (
                        <BookmarkCheck className="h-3.5 w-3.5" />
                      ) : (
                        <Bookmark className="h-3.5 w-3.5" />
                      )}
                      {isSaved ? 'Saved' : 'Save'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={preparingSolutionId === opp.id}
                    onClick={() => void handlePrepareAndAttachSolutionForDiscovered(opp)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {preparingSolutionId === opp.id ? 'Preparing & Attaching…' : 'AI Prepare & Attach Solution'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* SAVED OPPORTUNITY VIEW / EDIT POP-UP */}
      {selectedSaved && (() => {
        const item = selectedSaved;
        const link = safeHref(item.originalLink);
        return (
          <div
            className="amu-overlay fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedSaved(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Saved opportunity details"
              onClick={(e) => e.stopPropagation()}
              className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4 border-b border-line bg-wash px-6 py-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
                    <StatusBadge tone={statusTone(item.internalStatus)}>
                      {item.internalStatus}
                    </StatusBadge>
                    {item.deadline && <span>Due {item.deadline}</span>}
                  </div>
                  <h3 className="text-base font-semibold text-ink">
                    {cleanDisplayText(item.title)}
                  </h3>
                  <p className="text-xs text-muted">{item.procuringOrganization}</p>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setSelectedSaved(null)}
                  className="rounded-lg p-1.5 text-muted hover:bg-line/60 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
                {/* NOTICEABLE ATTACHED PREPARED SOLUTION CARD (DOCUMENTED ONLY — NO QUOTATION) */}
                {(() => {
                  const attached = item.aiAssessment?.attachedSolution;
                  return (
                    <section className="rounded-xl border-2 border-brand/35 bg-brand-soft/45 p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-brand-dark">
                              <Sparkles className="h-3.5 w-3.5 text-brand" />
                              Attached Tender Solution
                            </span>
                            {attached && (
                              <StatusBadge
                                tone={attached.approvalStatus === 'approved' ? 'success' : 'warning'}
                              >
                                {attached.approvalStatus === 'approved' ? 'Approved' : 'Needs Review'}
                              </StatusBadge>
                            )}
                            <StatusBadge tone="neutral">Documented only · No quotation</StatusBadge>
                          </div>
                          {attached ? (
                            <p className="text-[11px] text-copy">
                              {attached.summary}
                            </p>
                          ) : (
                            <p className="text-[11px] text-muted">
                              No solution is attached to this tender yet. Generate an AI-prepared solution documented directly on this tender (no quotation is created).
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={preparingSolutionId === item.id}
                            onClick={() =>
                              void handlePrepareAndAttachSolutionForSaved(item, {
                                extraDetails: tenderExtraDetails,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-brand/40 bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-brand hover:bg-brand-soft disabled:opacity-60"
                          >
                            <RefreshCw className={`h-3 w-3 ${preparingSolutionId === item.id ? 'animate-spin' : ''}`} />
                            {attached ? 'Regenerate with AI' : 'AI Prepare & Attach'}
                          </button>
                          {attached && attached.approvalStatus !== 'approved' && canManageSaved && (
                            <button
                              type="button"
                              onClick={() => void handleApproveTenderSolution(item)}
                              className="inline-flex items-center gap-1 rounded-md bg-success px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-success-dark"
                            >
                              Approve Solution
                            </button>
                          )}
                        </div>
                      </div>

                      {/* ATTACH RFP DOCUMENT & EXTRA TENDER DETAILS */}
                      {(() => {
                        const attachedDocs = getAttachedRfpDocsForTender(item);
                        const attachedIds = new Set(attachedDocs.map((d) => d.id));
                        const linkableDocs = rfpLibraryDocs.filter((d) => !attachedIds.has(d.id));
                        return (
                          <div className="rounded-lg border border-line bg-surface p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink">
                                <FileText className="h-3.5 w-3.5 text-brand" />
                                Attached Tender RFP &amp; Extra Details ({attachedDocs.length})
                              </span>
                              <span className="text-[10px] text-muted">
                                Ref: <span className="font-mono">{getTenderRefKey(item)}</span>
                              </span>
                            </div>

                            {tenderRfpError && (
                              <div className="rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-[11px] text-danger">
                                {tenderRfpError}
                              </div>
                            )}

                            {attachedDocs.length > 0 && (
                              <ul className="divide-y divide-mist rounded-md border border-line bg-wash/60">
                                {attachedDocs.map((doc) => (
                                  <li
                                    key={doc.id}
                                    className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-medium text-ink">{doc.title}</span>
                                      <span className="ml-1.5 text-[10px] text-muted">
                                        {doc.pageCount ? `${doc.pageCount}p · ` : ''}
                                        {doc.extractedRequirements?.length ?? 0} checklist item(s)
                                      </span>
                                    </div>
                                    {canManageSaved && (
                                      <button
                                        type="button"
                                        onClick={() => void handleUnlinkRfp(doc.id)}
                                        className="inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-danger"
                                      >
                                        <Unlink className="h-3 w-3" />
                                        Unlink
                                      </button>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}

                            {canManageSaved && (
                              <div className="grid gap-2 sm:grid-cols-2">
                                <FilePickerField
                                  accept=".pdf,.txt,.md,.markdown,.html,.htm"
                                  disabled={uploadingTenderRfp}
                                  hint={
                                    uploadingTenderRfp
                                      ? 'Uploading & extracting RFP…'
                                      : 'Upload RFP (PDF, TXT, MD, HTML · max 5 MB)'
                                  }
                                  onFileSelect={(file) => {
                                    void handleUploadTenderRfpFile(item, file);
                                  }}
                                />
                                <div className="flex items-end gap-1.5">
                                  <select
                                    value={rfpLinkDocId}
                                    onChange={(e) => setRfpLinkDocId(e.target.value)}
                                    aria-label="Link existing RFP document"
                                    className="min-w-0 flex-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] text-ink"
                                  >
                                    <option value="">Or link existing RFP…</option>
                                    {linkableDocs.map((doc) => (
                                      <option key={doc.id} value={doc.id}>
                                        {doc.title}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    disabled={!rfpLinkDocId}
                                    onClick={() => void handleLinkExistingRfp(item, rfpLinkDocId)}
                                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-mist disabled:opacity-50"
                                  >
                                    <Link2 className="h-3 w-3" />
                                    Link
                                  </button>
                                </div>
                              </div>
                            )}

                            <label className="block space-y-1 text-[11px] font-medium text-muted">
                              Additional RFP specs, quantities, or clarifications
                              <textarea
                                rows={2}
                                value={tenderExtraDetails}
                                onChange={(e) => setTenderExtraDetails(e.target.value)}
                                placeholder="Paste extra tender requirements, quantities, specs, or amendments here before regenerating…"
                                className="w-full rounded-md border border-edge bg-surface px-2.5 py-1.5 text-[11px] font-normal text-ink"
                              />
                            </label>

                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={preparingSolutionId === item.id || uploadingTenderRfp}
                                onClick={() =>
                                  void handlePrepareAndAttachSolutionForSaved(item, {
                                    extraDetails: tenderExtraDetails,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-dark disabled:opacity-60"
                              >
                                <Sparkles className="h-3 w-3" />
                                {preparingSolutionId === item.id
                                  ? 'Regenerating from RFP & Details…'
                                  : attachedDocs.length > 0
                                    ? `Regenerate Solution with ${attachedDocs.length} RFP(s)`
                                    : 'Save Details & Regenerate Solution'}
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {attached && (
                        <>
                          <div className="text-[10px] font-medium text-muted">
                            Prepared via {attached.analysisMode === 'gemini-live' ? 'Gemini AI' : 'Catalog-grounded match'} ·{' '}
                            {new Date(attached.updatedAt).toLocaleString()}
                            {attached.approvedAt ? ` · Approved ${new Date(attached.approvedAt).toLocaleDateString()}` : ''}
                          </div>

                          {attached.recommendedItems.length > 0 && (
                            <div className="overflow-hidden rounded-lg border border-line bg-surface">
                              <table className="w-full text-left text-[11px]">
                                <thead className="bg-wash text-muted">
                                  <tr>
                                    <th className="px-3 py-1.5 font-medium">Product</th>
                                    <th className="px-2 py-1.5 font-medium">SKU</th>
                                    <th className="px-2 py-1.5 font-medium">Qty</th>
                                    <th className="px-3 py-1.5 font-medium">Reason</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-mist">
                                  {attached.recommendedItems.map((it) => (
                                    <tr key={it.productId}>
                                      <td className="px-3 py-1.5 font-medium text-ink">
                                        {it.productName}
                                        {it.stockStatus && (
                                          <span className="ml-1.5 text-[10px] font-normal text-muted">
                                            ({it.stockStatus})
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-2 py-1.5 font-mono text-muted">{it.sku}</td>
                                      <td className="px-2 py-1.5 font-semibold text-ink tabular-nums">{it.quantity}</td>
                                      <td className="px-3 py-1.5 text-copy">{it.reason}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}

                          {attached.compatibilityNotes.length > 0 && (
                            <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-copy">
                              {attached.compatibilityNotes.map((n, i) => (
                                <li key={i}>{n}</li>
                              ))}
                            </ul>
                          )}
                          {attached.missingInfo.length > 0 && (
                            <div className="rounded-md border border-warning/30 bg-warning-soft/70 px-3 py-2 text-[11px] text-warning">
                              <strong className="font-semibold">Needs review: </strong>
                              {attached.missingInfo.join(' · ')}
                            </div>
                          )}
                        </>
                      )}
                    </section>
                  );
                })()}

                <div className="space-y-1.5">
                  <h4 className="font-semibold text-ink">Summary</h4>
                  <p className="leading-relaxed text-copy">
                    {cleanDisplayText(item.description)}
                  </p>
                </div>

                {item.relevantProductMatches.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="font-semibold text-ink">Matched Products</h4>
                    <div className="flex flex-wrap gap-1.5">
                      {item.relevantProductMatches.map((m) => (
                        <span
                          key={m.productId}
                          className="rounded-md border border-line bg-wash px-2.5 py-1 text-[11px] text-copy"
                        >
                          {m.productName}{' '}
                          <span className="font-mono text-muted">({m.sku})</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {canManageSaved && (
                  <div className="grid gap-3 border-t border-mist pt-4 sm:grid-cols-2">
                    <label className="space-y-1 text-[11px] font-medium text-muted">
                      Status
                      <select
                        value={item.internalStatus}
                        onChange={(e) =>
                          void handleUpdateSaved(item.id, {
                            internalStatus: e.target.value as SavedOpportunityStatus,
                          })
                        }
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                      >
                        {SAVED_OPPORTUNITY_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-[11px] font-medium text-muted">
                      Priority
                      <select
                        value={item.priority}
                        onChange={(e) =>
                          void handleUpdateSaved(item.id, {
                            priority: e.target.value as OpportunityPriority,
                          })
                        }
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                      >
                        <option value="High">High</option>
                        <option value="Medium">Medium</option>
                        <option value="Low">Low</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-[11px] font-medium text-muted">
                      Follow-up Date
                      <input
                        type="date"
                        value={item.followUpDate || ''}
                        onChange={(e) =>
                          void handleUpdateSaved(item.id, { followUpDate: e.target.value })
                        }
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] font-medium text-muted">
                      Owner
                      <input
                        type="text"
                        defaultValue={item.assignedOwnerName || ''}
                        placeholder="Assign owner…"
                        onBlur={(e) => {
                          if (e.target.value.trim() !== (item.assignedOwnerName || '')) {
                            void handleUpdateSaved(item.id, { assignedOwnerName: e.target.value });
                          }
                        }}
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                      />
                    </label>
                    <label className="space-y-1 text-[11px] font-medium text-muted sm:col-span-2">
                      Notes
                      <textarea
                        rows={3}
                        defaultValue={item.followUpNotes || ''}
                        placeholder="Add notes or next steps…"
                        onBlur={(e) => {
                          if (e.target.value !== (item.followUpNotes || '')) {
                            void handleUpdateSaved(item.id, { followUpNotes: e.target.value });
                          }
                        }}
                        className="w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-wash px-6 py-3">
                <div className="flex items-center gap-2">
                  {link && (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                    >
                      Open Tender
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  {canManageSaved && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSaved(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-danger hover:bg-danger-soft"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedSaved(null)}
                    className="rounded-lg border border-edge bg-surface px-3.5 py-1.5 text-xs font-medium text-copy hover:bg-mist"
                  >
                    Done
                  </button>
                  {onStartRequirements && (
                    <button
                      type="button"
                      onClick={() => launchSolutionFromSaved(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                    >
                      {item.aiAssessment?.attachedSolution ? 'Edit Solution in Builder' : 'Open in Solutions'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
