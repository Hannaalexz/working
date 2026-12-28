import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import { PaginationControls } from './ui/WorkspacePrimitives.tsx';
import { ClipboardList } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  FileText,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS } from '../lib/terminology.ts';
import type { NavigationKey } from '../navigation.ts';
import type { WorkspaceDataset } from '../services/enterpriseData.ts';
import type {
  AiWorkflowLaunchContext,
  AuthContext,
  EnterpriseRole,
  ExtractedRequirementItem,
  KnowledgeDoc,
  RequirementReviewStatus,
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
  EmptyState,
  PageHeader,
  SearchField,
  StatusBadge,
  ViewTabs,
  type BadgeTone,
} from './ui/WorkspacePrimitives.tsx';

export type RequirementsSection =
  | 'overview'
  | 'rfps'
  | 'extracted'
  | 'matching'
  | 'solution-builder'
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

function reviewStatusTone(status: RequirementReviewStatus): BadgeTone {
  switch (status) {
    case 'approved':
      return 'success';
    case 'edited':
      return 'info';
    case 'rejected':
      return 'danger';
    default:
      return 'warning';
  }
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

  const [rfpTab, setRfpTab] = useState<'documents' | 'extracted'>(
    section === 'extracted' ? 'extracted' : 'documents',
  );
  const [kbData, setKbData] = useState<KnowledgeApiPayload | null>(null);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState('');
  const [kbNotice, setKbNotice] = useState('');
  const [reprocessingDocId, setReprocessingDocId] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [reqSearch, setReqSearch] = useState('');
  const [reqStatusFilter, setReqStatusFilter] = useState<string>('all');

  useEffect(() => {
    if (section === 'extracted') setRfpTab('extracted');
    else if (section === 'rfps') setRfpTab('documents');
  }, [section]);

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
        setKbError(err instanceof Error ? err.message : 'Unable to load customer requirements.');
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

  const rfpDocs = useMemo(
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

  const extractedRows = useMemo(() => {
    const rows: Array<{ doc: KnowledgeDoc; req: ExtractedRequirementItem }> = [];
    for (const doc of rfpDocs) {
      for (const req of doc.extractedRequirements ?? []) {
        rows.push({ doc, req });
      }
    }
    return rows;
  }, [rfpDocs]);

  const filteredExtractedRows = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return extractedRows.filter(({ doc, req }) => {
      if (reqStatusFilter !== 'all' && req.reviewStatus !== reqStatusFilter) return false;
      if (!q) return true;
      return `${req.requirementCode} ${req.title} ${req.specification} ${req.category} ${doc.title}`
        .toLowerCase()
        .includes(q);
    });
  }, [extractedRows, reqSearch, reqStatusFilter]);

  const reviewPage = usePaginatedItems(filteredExtractedRows, 6);
  const canManageKb = kbData?.canManageKnowledge ?? Boolean(permissions.manageUsersAndIntegrations);

  function buildPrefillFromRfp(doc: KnowledgeDoc): SolutionPrefillPayload {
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
      sourceType: 'rfp',
      allowQuotation: false,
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

  function handleUseRfpInSolution(doc: KnowledgeDoc) {
    const payload = buildPrefillFromRfp(doc);
    if (onLaunchSolutionWithPrefill) {
      onLaunchSolutionWithPrefill(payload);
    } else {
      onSelectSection?.('requirements-solution-design');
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
        icon={<ClipboardList />}
        title={isRfpWorkspace ? `${TERMS.customerRequestRfp}s` : 'Solution Design & Compliance'}
        actions={
          isRfpWorkspace ? (
            <button
              type="button"
              onClick={() => onSelectSection?.('requirements-solution-design')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {ACTIONS.openSolutionBuilder}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSelectSection?.('requirements-rfps')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-medium text-copy hover:bg-mist"
            >
              <FileText className="h-3.5 w-3.5" />
              {TERMS.customerRequestRfp}s ({rfpDocs.length})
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
            label="RFPs & Customer Requirements tabs"
            activeId={rfpTab}
            onChange={setRfpTab}
            items={[
              {
                id: 'documents',
                label: (
                  <>
                    <FileText className="h-3.5 w-3.5" />
                    RFP Documents ({rfpDocs.length})
                  </>
                ),
              },
              {
                id: 'extracted',
                label: (
                  <>
                    <FileSearch className="h-3.5 w-3.5" />
                    {TERMS.requirementsToReview} ({extractedRows.length})
                  </>
                ),
              },
            ]}
          />

          {rfpTab === 'documents' ? (
            <ResourceIntelligenceWorkspace
              initialTab="customer-requirements"
              allowedTabs={['customer-requirements']}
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
                  const res = await apiRequestJson<{
                    document: KnowledgeDoc;
                    chunksCreated: number;
                    warnings: string[];
                  }>('/api/knowledge/documents', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(body),
                  });
                  setKbNotice(
                    `Uploaded "${res.document.title}".${
                      res.warnings?.length ? ` ${res.warnings[0]}` : ''
                    }`,
                  );
                  await fetchRfpDocs();
                  await onRefreshData();
                  if (onLaunchSolutionWithPrefill) {
                    onLaunchSolutionWithPrefill(buildPrefillFromRfp(res.document));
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
                onOpenAiWithPrompt(promptText, { label: 'RFP Analysis' })
              }
              onBuildSolutionFromRfp={handleUseRfpInSolution}
              onSetNotice={setKbNotice}
              onSetError={setKbError}
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex flex-wrap items-center gap-3 border-b border-mist p-4">
                <SearchField
                  label="Search extracted requirements"
                  value={reqSearch}
                  onChange={setReqSearch}
                  placeholder="Search code, title, specification, or document"
                  className="min-w-52 flex-1"
                />
                <select
                  value={reqStatusFilter}
                  onChange={(e) => setReqStatusFilter(e.target.value)}
                  aria-label="Filter by review status"
                  className="rounded-md border border-edge bg-surface px-3 py-2 text-xs font-medium text-ink"
                >
                  <option value="all">All review statuses</option>
                  <option value="pending-review">Pending review</option>
                  <option value="approved">Approved</option>
                  <option value="edited">Edited</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              {kbLoading && extractedRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted">
                  Loading extracted requirements…
                </div>
              ) : filteredExtractedRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState>
                    {extractedRows.length === 0
                      ? 'No extracted requirements found yet. Upload a customer document first.'
                      : 'No extracted requirements match the current search or filter.'}
                  </EmptyState>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="solution-table w-full min-w-[720px] text-left text-xs">
                    <thead className="bg-wash text-copy">
                      <tr>
                        <th className="px-4 py-3 font-medium">Code</th>
                        <th className="px-3 py-3 font-medium">Requirement</th>
                        <th className="px-3 py-3 font-medium">Category</th>
                        <th className="px-3 py-3 font-medium">Source Document</th>
                        <th className="px-4 py-3 font-medium">Review Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-mist">
                      {reviewPage.pageItems.map(({ doc, req }) => (
                        <tr key={`${doc.id}:${req.id}`} className="hover:bg-wash">
                          <td data-label="Code" className="px-4 py-3 font-mono text-[11px] font-semibold text-ink">
                            {req.requirementCode}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-semibold text-ink">{req.title}</div>
                            <div className="mt-0.5 line-clamp-2 text-[11px] text-muted">
                              {req.specification}
                            </div>
                          </td>
                          <td data-label="Category" className="px-3 py-3 capitalize text-copy">
                            {req.category}
                            {req.mandatory && (
                              <span className="ml-1.5 text-[10px] font-semibold text-danger">
                                Mandatory
                              </span>
                            )}
                          </td>
                          <td data-label="Document" className="px-3 py-3">
                            <button
                              type="button"
                              onClick={() => onOpenDocument(doc, req.sourcePage)}
                              className="text-left font-medium text-brand hover:underline"
                            >
                              {doc.title}
                              {req.sourcePage ? ` · p.${req.sourcePage}` : ''}
                            </button>
                          </td>
                          <td data-label="Status" className="px-4 py-3">
                            <StatusBadge tone={reviewStatusTone(req.reviewStatus)}>
                              {req.reviewStatus.replace('-', ' ')}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {reviewPage.pageCount > 1 && <PaginationControls {...reviewPage} onPageChange={reviewPage.setPage} label="requirements" />}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <ProductIntelligenceView
          mode="solutions"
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
          onSendSolutionToQuotation={onSendSolutionToQuotation}
          onOpenAiWithPrompt={(prompt) =>
            onOpenAiWithPrompt(prompt, { label: 'Solution & Compliance Review' })
          }
        />
      )}
    </div>
  );
};
