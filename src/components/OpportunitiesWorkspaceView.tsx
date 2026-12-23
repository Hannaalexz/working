import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  Clock,
  Globe,
  Mail,
  TrendingUp,
} from 'lucide-react';
import type { SalesCopilotOpportunity } from '../engines/customerIntelligence.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, WORKFLOW_STEPS } from '../lib/terminology.ts';
import type { NavigationKey } from '../navigation.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  RolePermissions,
  SavedOpportunityRecord,
} from '../types/enterprise.ts';
import { OpportunityDiscoveryPanel } from './OpportunityDiscoveryPanel.tsx';
import { OutreachDraftModal } from './OutreachDraftModal.tsx';
import {
  EmptyState,
  FilterSelect,
  KpiCard,
  PageHeader,
  PaginationControls,
  SearchField,
  StatusBadge,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type OpportunitiesSection =
  | 'overview'
  | 'discover'
  | 'pipeline'
  | 'saved'
  | 'followups';

type WorkspaceTab = 'discover' | 'saved' | 'pipeline' | 'followups';

interface OpportunitiesWorkspaceViewProps {
  branchFilter: string;
  permissions: RolePermissions;
  authContext?: AuthContext;
  section?: OpportunitiesSection;
  onSelectSection?: (key: NavigationKey) => void;
  onStartRequirements: (payload: {
    title: string;
    organization: string;
    customerId?: string;
    reference?: string;
    notes?: string;
  }) => void;
  onOpenCustomer: (customerId: string) => void;
  onPrepareQuotationForCustomer: (customerId: string) => void;
  onOpenAiWithPrompt: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

const OPPORTUNITY_TYPES = ['cross-sell', 'up-sell', 'replacement', 'category-expansion'] as const;

function resolveInitialTab(section?: OpportunitiesSection): WorkspaceTab {
  if (section === 'saved') return 'saved';
  if (section === 'pipeline') return 'pipeline';
  if (section === 'followups') return 'followups';
  return 'discover';
}

export const OpportunitiesWorkspaceView: React.FC<OpportunitiesWorkspaceViewProps> = ({
  branchFilter,
  permissions,
  section,
  onStartRequirements,
  onOpenCustomer,
  onPrepareQuotationForCustomer,
  onOpenAiWithPrompt,
}) => {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => resolveInitialTab(section));
  const [signals, setSignals] = useState<SalesCopilotOpportunity[]>([]);
  const [signalsLoading, setSignalsLoading] = useState(false);
  const [signalsError, setSignalsError] = useState('');
  const [savedOpps, setSavedOpps] = useState<SavedOpportunityRecord[]>([]);
  const [savedLoading, setSavedLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [outreachTarget, setOutreachTarget] = useState<{
    customerId: string;
    customerName: string;
    sku?: string;
    contextLabel: string;
  } | null>(null);

  useEffect(() => {
    if (section && section !== 'overview') {
      setActiveTab(resolveInitialTab(section));
    }
  }, [section]);

  const canDraftOutreach = Boolean(
    permissions.viewCustomerPii && (permissions.createQuotations || permissions.approveOutreach),
  );
  const canManageSaved = Boolean(
    permissions.createQuotations ||
      permissions.approveQuotations ||
      permissions.manageUsersAndIntegrations,
  );

  const loadDirectSignals = useCallback(async () => {
    setSignalsLoading(true);
    setSignalsError('');
    try {
      const qs =
        branchFilter && branchFilter.toLowerCase() !== 'all'
          ? `?branchId=${encodeURIComponent(branchFilter)}`
          : '';
      const res = await apiRequestJson<{ opportunities: SalesCopilotOpportunity[] }>(
        `/api/sales-copilot/opportunities${qs}`,
        { method: 'GET' },
      );
      setSignals(Array.isArray(res.opportunities) ? res.opportunities : []);
    } catch (err) {
      setSignals([]);
      setSignalsError(
        err instanceof Error ? err.message : 'Unable to load sales pipeline signals.',
      );
    } finally {
      setSignalsLoading(false);
    }
  }, [branchFilter]);

  const loadSavedOpportunities = useCallback(async () => {
    setSavedLoading(true);
    try {
      const qs =
        branchFilter && branchFilter.toLowerCase() !== 'all'
          ? `?branchId=${encodeURIComponent(branchFilter)}`
          : '';
      const res = await apiRequestJson<{ opportunities: SavedOpportunityRecord[] }>(
        `/api/opportunities/saved${qs}`,
        { method: 'GET' },
      );
      setSavedOpps(Array.isArray(res.opportunities) ? res.opportunities : []);
    } catch {
      setSavedOpps([]);
    } finally {
      setSavedLoading(false);
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadDirectSignals();
    void loadSavedOpportunities();
  }, [loadDirectSignals, loadSavedOpportunities]);

  const filteredSignals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return signals.filter((item) => {
      const matchesQ =
        !q ||
        `${item.customerName} ${item.relevantProductSku} ${item.relevantProductName} ${item.recommendedNextAction}`
          .toLowerCase()
          .includes(q);
      return matchesQ && (typeFilter === 'all' || item.opportunityType === typeFilter);
    });
  }, [signals, search, typeFilter]);

  const followUpOpportunities = useMemo(
    () =>
      savedOpps.filter(
        (o) =>
          Boolean(o.followUpDate) ||
          ['New', 'Under Evaluation', 'Potential Fit', 'Preparing Response'].includes(
            o.internalStatus,
          ),
      ),
    [savedOpps],
  );

  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const opp of savedOpps) {
      counts.set(opp.internalStatus, (counts.get(opp.internalStatus) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [savedOpps]);

  const signalPage = usePaginatedItems(filteredSignals, 8);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Opportunity Workspace"
        subtitle="Discover public tenders and business announcements, track saved opportunities, monitor your sales pipeline, and manage follow-ups in one place."
      />

      <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Saved opportunities" value={savedOpps.length} variant="blue-teal" />
        <KpiCard label="Sales pipeline items" value={signals.length} tone="info" />
        <KpiCard
          label="Follow-ups due"
          value={followUpOpportunities.length}
          tone={followUpOpportunities.length > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="High-priority saved"
          value={savedOpps.filter((o) => o.priority === 'High').length}
          variant="coral"
        />
      </div>

      <ViewTabs
        label="Opportunity Workspace tabs"
        activeId={activeTab}
        onChange={setActiveTab}
        items={[
          {
            id: 'discover',
            label: (
              <>
                <Globe className="h-3.5 w-3.5" />
                Discover
              </>
            ),
            description: 'Find public tenders and potential sales opportunities.',
          },
          {
            id: 'saved',
            label: (
              <>
                <BookmarkCheck className="h-3.5 w-3.5" />
                Saved Opportunities
              </>
            ),
            badge: savedOpps.length,
            description: 'Review and manage opportunities your team has saved.',
          },
          {
            id: 'pipeline',
            label: (
              <>
                <TrendingUp className="h-3.5 w-3.5" />
                Sales Pipeline
              </>
            ),
            badge: signals.length,
            description: 'Track potential sales and their progress.',
          },
          {
            id: 'followups',
            label: (
              <>
                <Clock className="h-3.5 w-3.5" />
                Follow-ups
              </>
            ),
            badge: followUpOpportunities.length,
            description: 'See opportunities that need your attention.',
          },
        ]}
      />

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[#d6e3f3] bg-[#f4f8fd] px-3.5 py-2 text-[11px] text-[#2c4a73]">
        <span className="font-bold text-[#0f2544]">Tender steps:</span>
        {WORKFLOW_STEPS.tender.map((step, idx) => (
          <span key={step} className="inline-flex items-center gap-1">
            <span>
              {idx + 1}. {step}
            </span>
            {idx < WORKFLOW_STEPS.tender.length - 1 && (
              <span className="text-slate-400">→</span>
            )}
          </span>
        ))}
      </div>

      {activeTab === 'discover' && (
        <OpportunityDiscoveryPanel
          branchFilter={branchFilter}
          canManageSaved={canManageSaved}
          initialSubTab="discover"
          hideSubTabs={true}
          onStartRequirements={onStartRequirements}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'External Opportunity Evaluation' })
          }
        />
      )}

      {activeTab === 'saved' && (
        <OpportunityDiscoveryPanel
          branchFilter={branchFilter}
          canManageSaved={canManageSaved}
          initialSubTab="saved"
          hideSubTabs={true}
          onStartRequirements={onStartRequirements}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Saved Opportunity Evaluation' })
          }
        />
      )}

      {activeTab === 'pipeline' && (
        <section className="space-y-4">
          {stageCounts.length > 0 && (
            <div className="flex flex-wrap gap-2 rounded-xl border border-[#c8d8ee] bg-white px-4 py-3 text-xs">
              <span className="font-semibold text-[#0f2544]">Saved opportunity stages:</span>
              {stageCounts.map(([stage, count]) => (
                <StatusBadge key={stage} tone="info">
                  {stage}: {count}
                </StatusBadge>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#c8d8ee] bg-white p-3">
            <SearchField
              label="Search pipeline signals"
              value={search}
              onChange={setSearch}
              placeholder="Search customer, product SKU, or action"
              className="min-w-48 flex-1"
            />
            <FilterSelect
              label="Signal type"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: 'all', label: 'All signal types' },
                ...OPPORTUNITY_TYPES.map((t) => ({ value: t, label: t.replace('-', ' ') })),
              ]}
            />
          </div>

          {signalsError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {signalsError}
            </div>
          )}

          {signalsLoading ? (
            <div className="amu-section-band rounded-xl p-6 text-center text-xs text-slate-500">
              Loading account opportunity signals…
            </div>
          ) : filteredSignals.length === 0 ? (
            <EmptyState title="No pipeline signals found">
              No cross-sell, up-sell, or replacement signals match your current filters.
            </EmptyState>
          ) : (
            <>
              <div className="grid gap-3 lg:grid-cols-2">
                {signalPage.pageItems.map((opp) => (
                  <article
                    key={opp.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#c8d8ee] bg-white p-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenCustomer(opp.customerId)}
                          className="text-left text-sm font-bold text-[#1d4ed8] hover:underline"
                        >
                          {opp.customerName}
                        </button>
                        <StatusBadge tone="info">
                          {opp.opportunityType.replace('-', ' ')}
                        </StatusBadge>
                      </div>
                      <p className="text-xs font-medium text-[#0f2544]">
                        {opp.relevantProductName}{' '}
                        <span className="font-mono text-slate-500">({opp.relevantProductSku})</span>
                      </p>
                      <p className="text-xs text-slate-600">{opp.recommendedNextAction}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 border-t border-[#e8eff9] pt-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          onStartRequirements({
                            title: `${opp.relevantProductName} for ${opp.customerName}`,
                            organization: opp.customerName,
                            customerId: opp.customerId,
                            notes: opp.recommendedNextAction,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-[#0ca678] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#098c65]"
                      >
                        {ACTIONS.prepareSolution}
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      {permissions.createQuotations && (
                        <button
                          type="button"
                          onClick={() => onPrepareQuotationForCustomer(opp.customerId)}
                          className="rounded-md border border-[#b4cae6] bg-[#f4f8fd] px-2.5 py-1.5 text-[11px] font-semibold text-[#173f7d] hover:bg-[#e3edfc]"
                        >
                          {ACTIONS.prepareQuotation}
                        </button>
                      )}
                      {canDraftOutreach && (
                        <button
                          type="button"
                          onClick={() =>
                            setOutreachTarget({
                              customerId: opp.customerId,
                              customerName: opp.customerName,
                              sku: opp.relevantProductSku,
                              contextLabel: `Pipeline (${opp.opportunityType}) · ${opp.relevantProductSku}`,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                        >
                          <Mail className="h-3 w-3" />
                          {ACTIONS.prepareCustomerMessage}
                        </button>
                      )}
                    </div>
                  </article>
                ))}
              </div>
              <PaginationControls
                page={signalPage.page}
                pageCount={signalPage.pageCount}
                pageSize={signalPage.pageSize}
                totalItems={signalPage.totalItems}
                onPageChange={signalPage.setPage}
                label="pipeline signals"
              />
            </>
          )}
        </section>
      )}

      {activeTab === 'followups' && (
        <section className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
          <div className="flex items-center justify-between border-b border-[#e1ebf7] px-5 py-3">
            <h2 className="text-sm font-bold text-[#0f2544]">
              Active Follow-ups ({followUpOpportunities.length})
            </h2>
          </div>
          {savedLoading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading saved opportunities…</div>
          ) : followUpOpportunities.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No follow-ups pending">
                Save an opportunity from Discover to track owners, follow-up dates, and evaluation steps.
              </EmptyState>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-[#dce8f8] text-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Opportunity</th>
                    <th className="px-3 py-2.5 font-semibold">Organization</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                    <th className="px-3 py-2.5 font-semibold">Deadline / Follow-up</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Next Step</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf2f9]">
                  {followUpOpportunities.map((opp) => (
                    <tr key={opp.id} className="hover:bg-[#f4f8fd]">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0f2544]">{opp.title}</div>
                        {opp.referenceNumber && (
                          <div className="font-mono text-[11px] text-slate-500">{opp.referenceNumber}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-700">{opp.procuringOrganization}</td>
                      <td className="px-3 py-3">
                        <StatusBadge tone={opp.priority === 'High' ? 'danger' : 'info'}>
                          {opp.internalStatus}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        {opp.followUpDate || opp.deadline || 'Not scheduled'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            onStartRequirements({
                              title: opp.title,
                              organization: opp.procuringOrganization,
                              reference: opp.referenceNumber,
                              notes: opp.followUpNotes,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-[#0ca678] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#098c65]"
                        >
                          {ACTIONS.prepareSolution}
                          <ArrowRight className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {outreachTarget && (
        <OutreachDraftModal
          open={true}
          customerId={outreachTarget.customerId}
          customerName={outreachTarget.customerName}
          defaultSku={outreachTarget.sku}
          contextLabel={outreachTarget.contextLabel}
          onClose={() => setOutreachTarget(null)}
        />
      )}
    </div>
  );
};
