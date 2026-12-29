import { ClipboardList } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Globe,
  Sparkles,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import type { NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  EnterpriseRole,
  KnowledgeDoc,
  RolePermissions,
  SolutionQuotationHandoff,
  TenderPreparedSolution,
} from '../types/enterprise.ts';
import type { SolutionRequirementEntry } from '../engines/productIntelligence.ts';
import { CustomerIntakePanel } from './CustomerIntakePanel.tsx';
import { ProductIntelligenceView } from './ProductIntelligenceView.tsx';
import {
  ResourceIntelligenceWorkspace,
  type KnowledgeApiPayload,
  type ResourceSearchParams,
} from './ResourceIntelligenceWorkspace.tsx';
import {
  PageHeader,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

export type RequirementsSection =
  | 'overview'
  | 'rfps'
  | 'extracted'
  | 'matching'
  | 'solution-builder'
  | 'rfp-solutions'
  | 'tender-solutions'
  | 'rfq-solutions'
  | 'compliance'
  | 'intakes';

export interface SolutionPrefillPayload {
  sourceType?: 'opportunity' | 'tender' | 'rfp' | 'text-request' | 'product' | 'customer' | 'compatibility' | 'cart';
  opportunityId?: string;
  allowQuotation?: boolean;
  autoPrepareWithAi?: boolean;
  attachedSolution?: TenderPreparedSolution;
  title?: string;
  organization?: string;
  customerId?: string;
  reference?: string;
  deadline?: string;
  category?: string;
  notes?: string;
  productId?: string;
  productSku?: string;
  productIds?: Array<{ productId: string; quantity?: number }>;
  sourceDocumentIds?: string[];
  requirements?: SolutionRequirementEntry[];
}

interface RequirementsSolutionsWorkspaceProps {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions: RolePermissions;
  authUid?: string;
  authContext?: AuthContext;
  branchFilter: string;
  section?: RequirementsSection;
  hideStepper?: boolean;
  onSelectSection?: (key: NavigationKey) => void;
  initialStep?: 'requirements' | 'intakes' | 'solution';
  solutionPrefill?: SolutionPrefillPayload | null;
  onClearSolutionPrefill?: () => void;
  onLaunchSolutionWithPrefill?: (payload: SolutionPrefillPayload) => void;
  onOpenDocument: (doc: KnowledgeDoc, page?: number) => void;
  onSendSolutionToQuotation: (handoff: SolutionQuotationHandoff) => void;
  onPrepareQuotationForIntake: (intakeId: string) => void;
  onRefreshData: () => Promise<void>;
  onOpenAiWithPrompt: (prompt: string, context?: AiWorkflowLaunchContext) => void;
}

export const RequirementsSolutionsWorkspace: React.FC<RequirementsSolutionsWorkspaceProps> = ({
  data,
  role,
  permissions,
  authUid,
  authContext,
  branchFilter,
  section,
  onSelectSection,
  initialStep = 'solution',
  solutionPrefill,
  onClearSolutionPrefill,
  onLaunchSolutionWithPrefill,
  onOpenDocument,
  onSendSolutionToQuotation,
  onPrepareQuotationForIntake,
  onRefreshData,
  onOpenAiWithPrompt,
}) => {
  const isRfpWorkspace =
    section === 'rfps' || section === 'extracted' || (!section && initialStep === 'requirements');
  const isIntakeMode = section === 'intakes' || (!section && initialStep === 'intakes');
  const solutionMode: 'rfp' | 'tender' | 'rfq' | undefined =
    section === 'rfp-solutions'
      ? 'rfp'
      : section === 'tender-solutions'
        ? 'tender'
        : section === 'rfq-solutions'
          ? 'rfq'
          : undefined;

  const [docTab, setDocTab] = useState<'rfp' | 'rfq'>('rfp');
  const [kbData, setKbData] = useState<KnowledgeApiPayload | null>(null);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState('');
  const [kbNotice, setKbNotice] = useState('');
  const [reprocessingDocId, setReprocessingDocId] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const fetchRfpDocs = useCallback(
    async (params?: Partial<ResourceSearchParams>) => {
      setKbLoading(true);
      setKbError('');
      try {
        const qs = new URLSearchParams();
        if (branchFilter && branchFilter.toLowerCase() !== 'all') qs.set('branchFilter', branchFilter);
        if (params?.q?.trim()) qs.set('q', params.q.trim());
        if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
        if (params?.sku?.trim()) qs.set('sku', params.sku.trim());
        if (params?.productName?.trim()) qs.set('productName', params.productName.trim());
        qs.set('resourceGroup', params?.resourceGroup || 'customer-requirements');
        if (params?.linkedRef?.trim()) qs.set('linkedOpportunityRef', params.linkedRef.trim());
        if (params?.manufacturer?.trim()) qs.set('manufacturer', params.manufacturer.trim());
        if (params?.documentScope && params.documentScope !== 'ALL') {
          qs.set('documentScope', params.documentScope);
        }
        if (params?.embeddingStatus && params.embeddingStatus !== 'ALL') {
          qs.set('embeddingStatus', params.embeddingStatus);
        }
        if (params?.associationStatus && params.associationStatus !== 'ALL') {
          qs.set('associationStatus', params.associationStatus);
        }
        if (params?.includeArchived) qs.set('includeArchived', 'true');

        const payload = await apiRequestJson<KnowledgeApiPayload>(
          `/api/knowledge/documents?${qs.toString()}`,
          { method: 'GET' },
        );
        setKbData(payload);
      } catch (err) {
        setKbError(err instanceof Error ? err.message : 'Unable to load RFP & RFQ documents.');
      } finally {
        setKbLoading(false);
      }
    },
    [branchFilter],
  );

  useEffect(() => {
    if (isRfpWorkspace && !kbData && !kbLoading) {
      void fetchRfpDocs();
    }
  }, [isRfpWorkspace, kbData, kbLoading, fetchRfpDocs]);

  const docsSource = kbData?.documents ?? data.knowledgeDocs;

  const customerReqDocs = useMemo(
    () =>
      docsSource.filter(
        (d) =>
          d.resourceGroup === 'customer-requirements' ||
          ['Customer RFP', 'Customer RFQ', 'Customer Requirements', 'Clarification Document'].includes(
            d.category,
          ),
      ),
    [docsSource],
  );

  const isRfqDoc = useCallback((d: KnowledgeDoc) => d.category === 'Customer RFQ', []);
  const rfpDocs = useMemo(() => customerReqDocs.filter((d) => !isRfqDoc(d)), [customerReqDocs, isRfqDoc]);
  const rfqDocs = useMemo(() => customerReqDocs.filter(isRfqDoc), [customerReqDocs, isRfqDoc]);

  const canManageKb = kbData?.canManageKnowledge ?? Boolean(permissions.manageUsersAndIntegrations);

  function buildPrefillFromDoc(doc: KnowledgeDoc, mode: 'rfp' | 'rfq'): SolutionPrefillPayload {
    const matchedCustomer = doc.linkedCustomerId
      ? data.customers.find((c) => c.id === doc.linkedCustomerId)
      : undefined;
    const mappedReqs: SolutionRequirementEntry[] = (doc.extractedRequirements ?? []).map((r) => ({
      id: r.id,
      requirementCode: r.requirementCode,
      title: r.title,
      specification: r.specification,
      category: r.category,
      mandatory: r.mandatory,
      source: 'extracted-document',
      reviewStatus: r.reviewStatus === 'approved' ? 'confirmed' : 'needs-review',
      sourceDocumentId: doc.id,
      sourceDocumentTitle: doc.title,
      sourcePage: r.sourcePage,
    }));
    const fallbackNote =
      mappedReqs.length === 0 && doc.contentText
        ? doc.contentText.replace(/\s+/g, ' ').trim().slice(0, 600)
        : undefined;
    return {
      sourceType: mode === 'rfq' ? 'text-request' : 'rfp',
      allowQuotation: mode === 'rfq',
      autoPrepareWithAi: true,
      title: doc.title,
      customerId: doc.linkedCustomerId,
      organization: matchedCustomer?.name,
      reference: doc.linkedOpportunityRef,
      sourceDocumentIds: [doc.id],
      requirements: mappedReqs,
      notes: fallbackNote,
    };
  }

  function handleUseDocInSolution(doc: KnowledgeDoc) {
    const mode = doc.category === 'Customer RFQ' ? 'rfq' : 'rfp';
    const payload = buildPrefillFromDoc(doc, mode);
    if (onLaunchSolutionWithPrefill) {
      onLaunchSolutionWithPrefill(payload);
    } else {
      onSelectSection?.(mode === 'rfq' ? 'requirements-rfq-solutions' : 'requirements-rfp-solutions');
    }
  }

  if (isIntakeMode) {
    return (
      <div className="space-y-4">
        <PageHeader
          icon={<ClipboardList />}
          title="New Customer Intake & Leads"
          subtitle="Track incoming customer leads, check for duplicates, and prepare them for quotation."
        />
        <CustomerIntakePanel
          branchFilter={branchFilter}
          defaultBranchId={authContext?.branchId || data.branches[0]?.id || 'branch_addis_hq'}
          availableBranches={data.branches.map((b) => ({ id: b.id, name: b.name }))}
          onPrepareQuotationForIntake={onPrepareQuotationForIntake}
          onOpenAiWithPrompt={onOpenAiWithPrompt}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        icon={
          solutionMode === 'tender' ? (
            <Globe />
          ) : solutionMode === 'rfq' ? (
            <FileSpreadsheet />
          ) : solutionMode === 'rfp' ? (
            <ClipboardCheck />
          ) : (
            <ClipboardList />
          )
        }
        title={
          isRfpWorkspace
            ? 'RFP & RFQ Documents'
            : solutionMode === 'rfp'
              ? 'RFP Solutions'
              : solutionMode === 'tender'
                ? 'Tender Solutions'
                : solutionMode === 'rfq'
                  ? 'RFQ Solutions'
                  : 'Solutions'
        }
        subtitle={
          isRfpWorkspace
            ? 'Upload customer RFPs (checklist & bid documents, no quotation). For RFQs, attach the file in Ask AMU chat and it will be saved automatically under RFQ Documents.'
            : solutionMode === 'rfp'
              ? 'Uploaded RFP documents — review the checklist, check compliance, and download bid submission documents (no quotation).'
              : solutionMode === 'tender'
                ? 'Live tenders from Opportunities — check compliance and attach bid submission documents back to the tender (no quotation).'
                : solutionMode === 'rfq'
                  ? 'Customer requests & RFQs — pick products in your solution cart and prepare an editable ETB quotation.'
                  : 'Manage your saved solutions by source: RFP Documents, Live Tenders, or Customer RFQs.'
        }
        actions={
          isRfpWorkspace ? (
            <button
              type="button"
              onClick={() =>
                onSelectSection?.(
                  docTab === 'rfq' ? 'requirements-rfq-solutions' : 'requirements-rfp-solutions',
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {docTab === 'rfq' ? 'Open RFQ Solutions' : 'Open RFP Solutions'}
            </button>
          ) : solutionMode === 'tender' ? (
            <button
              type="button"
              onClick={() => onSelectSection?.('opportunities')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-copy hover:bg-mist"
            >
              <Globe className="h-3.5 w-3.5" />
              Open Opportunities
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDocTab(solutionMode === 'rfq' ? 'rfq' : 'rfp');
                onSelectSection?.('requirements-rfps');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-copy hover:bg-mist"
            >
              <FileText className="h-3.5 w-3.5" />
              {solutionMode === 'rfq'
                ? `RFQ Documents (${rfqDocs.length})`
                : `RFP Documents (${rfpDocs.length})`}
            </button>
          )
        }
      />

      {solutionPrefill && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-brand-soft px-4 py-2.5 text-xs text-brand-dark">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-brand" />
            Working from: <strong>{solutionPrefill.title || solutionPrefill.organization}</strong>
            {solutionPrefill.reference && (
              <span className="font-mono text-[11px]">({solutionPrefill.reference})</span>
            )}
          </span>
          {onClearSolutionPrefill && (
            <button
              type="button"
              onClick={onClearSolutionPrefill}
              className="text-[11px] font-semibold text-brand hover:underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {isRfpWorkspace ? (
        <div className="space-y-4">
          <ViewTabs
            label="RFP & RFQ Document tabs"
            activeId={docTab}
            onChange={setDocTab}
            items={[
              {
                id: 'rfp',
                label: (
                  <>
                    <FileText className="h-3.5 w-3.5" />
                    RFP Documents ({rfpDocs.length})
                  </>
                ),
              },
              {
                id: 'rfq',
                label: (
                  <>
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    RFQ Documents ({rfqDocs.length})
                  </>
                ),
              },
            ]}
          />

          {docTab === 'rfq' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/25 bg-brand-soft/45 px-4 py-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-bold text-brand-dark">Customer price request (RFQ)?</div>
                <p className="text-copy">
                  Attach the RFQ file in <strong>Ask AMU</strong> chat and it will be saved here automatically. From there you can review its checklist or build an editable <strong>ETB</strong> quotation.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenAiWithPrompt('I have a customer RFQ. Please help me pick what to sell and prepare an editable ETB quotation.', {
                    label: 'RFQ & Quote Help',
                  })
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Open in Ask AMU Chat
              </button>
            </div>
          )}

          <ResourceIntelligenceWorkspace
            key={docTab}
            initialTab="customer-requirements"
            allowedTabs={['customer-requirements']}
            documentFilter={docTab === 'rfq' ? isRfqDoc : (d) => !isRfqDoc(d)}
            uploadCategoryDefault={docTab === 'rfq' ? 'Customer RFQ' : 'Customer RFP'}
            hideUploadButton={docTab === 'rfq'}
            hideHeaderSummary={docTab === 'rfq'}
            hideFilters={true}
            simplifiedUploadForm={true}
            uploadButtonLabel={docTab === 'rfq' ? undefined : 'Upload RFP Document'}
            headerSummaryLabel={
              docTab === 'rfq'
                ? undefined
                : 'RFP & tender files (open Checklist inside each file to review & approve)'
            }
            buildSolutionButtonLabel={docTab === 'rfq' ? 'Build Solution & Quote' : 'Build Bid Solution'}
            products={data.products}
            customers={data.customers.map((c) => ({ id: c.id, name: c.name }))}
            branchFilter={branchFilter}
            canManageKb={Boolean(canManageKb)}
            canViewCostsAndMargins={Boolean(permissions.viewCostsAndMargins)}
            kbData={kbData}
            kbLoading={kbLoading}
            kbError={kbError}
            kbNotice={kbNotice}
            fallbackDocs={data.knowledgeDocs}
            reprocessingDocId={reprocessingDocId}
            reindexing={reindexing}
            uploadingDoc={uploadingDoc}
            onSearch={fetchRfpDocs}
            onUploadDoc={async (body) => {
              setUploadingDoc(true);
              setKbError('');
              setKbNotice('');
              try {
                const payloadBody = {
                  ...body,
                  category: body.category || (docTab === 'rfq' ? 'Customer RFQ' : 'Customer RFP'),
                };
                const res = await apiRequestJson<{
                  document: KnowledgeDoc;
                  chunksCreated: number;
                  warnings: string[];
                }>('/api/knowledge/documents', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payloadBody),
                });
                setKbNotice(
                  `Uploaded "${res.document.title}".${
                    res.warnings?.length ? ` ${res.warnings[0]}` : ''
                  }`,
                );
                await fetchRfpDocs();
                await onRefreshData();
                if (onLaunchSolutionWithPrefill) {
                  const targetMode = res.document.category === 'Customer RFQ' ? 'rfq' : 'rfp';
                  onLaunchSolutionWithPrefill(buildPrefillFromDoc(res.document, targetMode));
                }
                return true;
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Upload failed.');
                return false;
              } finally {
                setUploadingDoc(false);
              }
            }}
            onReprocessDoc={async (docId) => {
              setReprocessingDocId(docId);
              try {
                await apiRequestJson(
                  `/api/knowledge/documents/${encodeURIComponent(docId)}/reprocess`,
                  { method: 'POST' },
                );
                await fetchRfpDocs();
                await onRefreshData();
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Reprocess failed.');
              } finally {
                setReprocessingDocId(null);
              }
            }}
            onDeleteDoc={async (docId) => {
              try {
                await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(docId)}`, {
                  method: 'DELETE',
                });
                await fetchRfpDocs();
                await onRefreshData();
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Delete failed.');
              }
            }}
            onReindex={async () => {
              setReindexing(true);
              try {
                await apiRequestJson('/api/knowledge/reindex', { method: 'POST' });
                await fetchRfpDocs();
              } catch (err) {
                setKbError(err instanceof Error ? err.message : 'Could not update search.');
              } finally {
                setReindexing(false);
              }
            }}
            onRefresh={() => fetchRfpDocs()}
            onAskWithResults={(promptText) =>
              onOpenAiWithPrompt(promptText, { label: docTab === 'rfq' ? 'RFQ Analysis' : 'RFP Analysis' })
            }
            onBuildSolutionFromRfp={handleUseDocInSolution}
            onSetNotice={setKbNotice}
            onSetError={setKbError}
          />
        </div>
      ) : (
        <ProductIntelligenceView
          mode="solutions"
          solutionMode={solutionMode}
          hideHeader={true}
          data={data}
          role={role}
          permissions={permissions}
          authUid={authUid}
          authContext={authContext}
          branchFilter={branchFilter}
          solutionPrefill={solutionPrefill}
          onClearSolutionPrefill={onClearSolutionPrefill}
          onOpenDocument={onOpenDocument}
          onOpenOpportunities={onSelectSection ? () => onSelectSection('opportunities') : undefined}
          onSendSolutionToQuotation={onSendSolutionToQuotation}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Solution & Compliance Review' })
          }
        />
      )}
    </div>
  );
};
