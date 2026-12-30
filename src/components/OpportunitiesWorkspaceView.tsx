import { BriefcaseBusiness } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { BookmarkCheck, Globe, Settings } from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { NavigationKey } from '../navigation.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  RolePermissions,
  SavedOpportunityRecord,
  TenderPreparedSolution,
} from '../types/enterprise.ts';
import { OpportunityDiscoveryPanel } from './OpportunityDiscoveryPanel.tsx';
import { KpiCard, PageHeader, ViewTabs } from './ui/WorkspacePrimitives.tsx';

export type OpportunitiesSection =
  | 'overview'
  | 'discover'
  | 'pipeline'
  | 'saved'
  | 'followups';

type WorkspaceTab = 'discover' | 'saved';

interface OpportunitiesWorkspaceViewProps {
  branchFilter: string;
  permissions: RolePermissions;
  authContext?: AuthContext;
  section?: OpportunitiesSection;
  onSelectSection?: (key: NavigationKey) => void;
  onOpenSettings?: (tab?: 'company' | 'websites' | 'notifications' | 'preferences') => void;
  onStartRequirements: (payload: {
    sourceType?: 'opportunity' | 'tender';
    opportunityId?: string;
    allowQuotation?: boolean;
    autoPrepareWithAi?: boolean;
    attachedSolution?: TenderPreparedSolution;
    title: string;
    organization: string;
    customerId?: string;
    reference?: string;
    deadline?: string;
    category?: string;
    notes?: string;
    productSku?: string;
    productIds?: Array<{ productId: string; quantity?: number }>;
  }) => void;
  onOpenCustomer: (customerId: string) => void;
  onPrepareQuotationForCustomer: (customerId: string) => void;
  onOpenAiWithPrompt: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

function resolveInitialTab(section?: OpportunitiesSection): WorkspaceTab {
  if (section === 'saved' || section === 'followups') return 'saved';
  return 'discover';
}

export const OpportunitiesWorkspaceView: React.FC<OpportunitiesWorkspaceViewProps> = ({
  branchFilter,
  permissions,
  authContext,
  section,
  onOpenSettings,
  onStartRequirements,
  onOpenAiWithPrompt,
}) => {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() => resolveInitialTab(section));
  const [savedOpps, setSavedOpps] = useState<SavedOpportunityRecord[]>([]);

  useEffect(() => {
    if (section === 'saved' || section === 'followups') setActiveTab('saved');
    else if (section === 'discover') setActiveTab('discover');
  }, [section]);

  const canManageSaved = Boolean(
    permissions.createQuotations ||
      permissions.approveQuotations ||
      permissions.manageUsersAndIntegrations,
  );

  const loadSavedOpportunities = useCallback(async () => {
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
    }
  }, [branchFilter]);

  useEffect(() => {
    void loadSavedOpportunities();
  }, [loadSavedOpportunities]);

  const followUpCount = savedOpps.filter(
    (o) =>
      Boolean(o.followUpDate) ||
      ['New', 'Under Evaluation', 'Potential Fit', 'Preparing Response'].includes(o.internalStatus),
  ).length;

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<BriefcaseBusiness />}
        title="Opportunities"
        subtitle="Explore public tenders from your saved websites and track the ones you save."
        actions={
          onOpenSettings ? (
            <button
              type="button"
              onClick={() => onOpenSettings('websites')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-medium text-copy transition-colors hover:bg-mist hover:text-ink"
            >
              <Settings className="h-3.5 w-3.5" />
              Tender Websites
            </button>
          ) : undefined
        }
      />

      <div className="grid gap-3.5 sm:grid-cols-3">
        <KpiCard label="Saved" value={savedOpps.length} tone="neutral" />
        <KpiCard
          label="Need follow-up"
          value={followUpCount}
          tone={followUpCount > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="High priority"
          value={savedOpps.filter((o) => o.priority === 'High').length}
          tone="neutral"
        />
      </div>

      <ViewTabs
        label="Opportunities sections"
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
          },
          {
            id: 'saved',
            label: (
              <>
                <BookmarkCheck className="h-3.5 w-3.5" />
                Saved
              </>
            ),
            badge: savedOpps.length,
          },
        ]}
      />

      {activeTab === 'discover' && (
        <OpportunityDiscoveryPanel
          branchFilter={branchFilter}
          canManageSaved={canManageSaved}
          currentUserName={authContext?.displayName || authContext?.email || ''}
          initialSubTab="discover"
          hideSubTabs={true}
          onOpenSettings={onOpenSettings ? () => onOpenSettings('websites') : undefined}
          onSavedChanged={() => void loadSavedOpportunities()}
          onStartRequirements={onStartRequirements}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Opportunity Evaluation' })
          }
        />
      )}

      {activeTab === 'saved' && (
        <OpportunityDiscoveryPanel
          branchFilter={branchFilter}
          canManageSaved={canManageSaved}
          currentUserName={authContext?.displayName || authContext?.email || ''}
          initialSubTab="saved"
          hideSubTabs={true}
          defaultSavedFilter={section === 'followups' ? 'follow-up' : 'all'}
          onOpenSettings={onOpenSettings ? () => onOpenSettings('websites') : undefined}
          onSavedChanged={() => void loadSavedOpportunities()}
          onStartRequirements={onStartRequirements}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Saved Opportunity Evaluation' })
          }
        />
      )}
    </div>
  );
};
