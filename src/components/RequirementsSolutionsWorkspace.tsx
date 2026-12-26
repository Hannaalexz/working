import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  FileText,
  Layers,
  Search,
} from 'lucide-react';
import { apiRequestJson } from '../lib/firebase.ts';
import { ACTIONS, TERMS, WORKFLOW_STEPS } from '../lib/terminology.ts';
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
} from '../types/enterprise.ts';
import { CustomerIntakePanel } from './CustomerIntakePanel.tsx';
import { ProductIntelligenceView } from './ProductIntelligenceView.tsx';
import {
  ResourceIntelligenceWorkspace,
  type KnowledgeApiPayload,
  type ResourceSearchParams,
} from './ResourceIntelligenceWorkspace.tsx';
import {
  EmptyState,
  KpiCard,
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
  title?: string;
  organization?: string;
  customerId?: string;
  reference?: string;
  notes?: string;
  productId?: string;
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
  const [designTab, setDesignTab] = useState<'design' | 'matching'>(
    section === 'matching' ? 'matching' : 'design',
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
    else if (section === 'matching') setDesignTab('matching');
    else if (section === 'solution-builder' || section === 'compliance') setDesignTab('design');
  }, [section]);

  useEffect(() => {
    if (solutionPrefill) setDesignTab('design');
  }, [solutionPrefill]);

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
    for (const doc of docsSource) {
      for (const req of doc.extractedRequirements ?? []) {
        rows.push({ doc, req });
      }
    }
    return rows;
  }, [docsSource]);

  const pendingReviewCount = useMemo(
    () => extractedRows.filter((r) => r.req.reviewStatus === 'pending-review').length,
    [extractedRows],
  );

  const approvedCount = useMemo(
    () =>
      extractedRows.filter(
        (r) => r.req.reviewStatus === 'approved' || r.req.reviewStatus === 'edited',
      ).length,
    [extractedRows],
  );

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

  const canManageKb = kbData?.canManageKnowledge ?? Boolean(permissions.manageUsersAndIntegrations);

  if (isIntakeMode) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="New Customer Intake & Leads"
          subtitle="Pre-Odoo customer intakes with server-side duplicate checks and explicit confirmation handoffs."
          badge={<StatusBadge tone="info">Advisory workflow · Odoo 18 authoritative</StatusBadge>}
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
    <div className="space-y-5">
      <PageHeader
        title={isRfpWorkspace ? `${TERMS.customerRequestRfp}s` : `${TERMS.buildSolution} & Compliance`}
        subtitle={
          isRfpWorkspace
            ? 'Upload a Customer Request (RFP), review the requirements found, and confirm them before matching products. AI-extracted requirements are never auto-approved.'
            : 'Match products, build compatible multi-product solutions, run a Solution Compliance Check with supporting documents, and complete Technical Reviewer sign-off.'
        }
        badge={<StatusBadge tone="info">Draft workspace · Official quotes stay in Odoo 18</StatusBadge>}
        actions={
          isRfpWorkspace ? (
            <button
              type="button"
              onClick={() => onSelectSection?.('requirements-solution-design')}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0ca678] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#098c65]"
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              {ACTIONS.openSolutionBuilder} →
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSelectSection?.('requirements-rfps')}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#b4cae6] bg-white px-3 py-2 text-xs font-semibold text-[#173f7d] hover:bg-[#edf4fc]"
            >
              <FileText className="h-3.5 w-3.5" />
              {TERMS.customerRequestRfp}s ({rfpDocs.length})
            </button>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-y border-[#d6e2f2] py-2 text-[11px] text-slate-600">
        <span className="font-semibold text-[#102a4e]">Solution workflow:</span>
        {WORKFLOW_STEPS.customerRfp.map((step, idx) => (
          <span key={step} className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span>
              {idx + 1}. {step}
            </span>
            {idx < WORKFLOW_STEPS.customerRfp.length - 1 && (
              <span className="text-slate-300" aria-hidden="true">→</span>
            )}
          </span>
        ))}
      </div>

      {solutionPrefill && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#a2dfc3] bg-[#eafaf3] px-4 py-2.5 text-xs text-[#06574c]">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#0ca678]" />
            Working from: <strong>{solutionPrefill.title || solutionPrefill.organization}</strong>
            {solutionPrefill.reference && (
              <span className="font-mono text-[11px]">({solutionPrefill.reference})</span>
            )}
          </span>
          {onClearSolutionPrefill && (
            <button
              type="button"
              onClick={onClearSolutionPrefill}
              className="text-[11px] font-semibold text-[#06574c] hover:underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {isRfpWorkspace ? (
        <div className="space-y-4">
          <div className="grid gap-3.5 sm:grid-cols-3">
            <KpiCard label="RFP & requirement docs" value={rfpDocs.length} variant="blue-teal" />
            <KpiCard
              label="Pending review"
              value={pendingReviewCount}
              tone={pendingReviewCount > 0 ? 'warning' : 'neutral'}
            />
            <KpiCard label="Approved / edited" value={approvedCount} tone="success" />
          </div>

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
                    `Uploaded "${res.document.title}" (${res.chunksCreated} chunk(s)).${
                      res.warnings?.length ? ` ${res.warnings[0]}` : ''
                    }`,
                  );
                  await fetchRfpDocs();
                  await onRefreshData();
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
                  setKbError(err instanceof Error ? err.message : 'Reindex failed.');
                } finally {
                  setReindexing(false);
                }
              }}
              onRefresh={() => fetchRfpDocs()}
              onAskWithResults={(promptText) =>
                onOpenAiWithPrompt(promptText, { label: 'RFP Requirement Analysis' })
              }
              onSetNotice={setKbNotice}
              onSetError={setKbError}
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#c8d8ee] bg-white">
              <div className="flex flex-wrap items-center gap-3 border-b border-[#e1ebf7] p-4">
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
                  className="rounded-md border border-[#b0c6e3] bg-[#f4f8fd] px-3 py-2 text-xs font-medium text-[#0f2544]"
                >
                  <option value="all">All review statuses</option>
                  <option value="pending-review">Pending review</option>
                  <option value="approved">Approved</option>
                  <option value="edited">Edited</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              {kbLoading && extractedRows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Loading extracted requirements…
                </div>
              ) : filteredExtractedRows.length === 0 ? (
                <div className="p-6">
                  <EmptyState>
                    {extractedRows.length === 0
                      ? 'No extracted requirements found yet. Upload a customer RFP or RFQ in the RFP Documents tab.'
                      : 'No extracted requirements match the current search or filter.'}
                  </EmptyState>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-left text-xs">
                    <thead className="bg-[#dce8f8] text-slate-700">
                      <tr>
                        <th className="px-4 py-3 font-medium">Code</th>
                        <th className="px-3 py-3 font-medium">Requirement</th>
                        <th className="px-3 py-3 font-medium">Category</th>
                        <th className="px-3 py-3 font-medium">Source Document</th>
                        <th className="px-4 py-3 font-medium">Review Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#edf2f9]">
                      {filteredExtractedRows.map(({ doc, req }) => (
                        <tr key={`${doc.id}:${req.id}`} className="hover:bg-[#f4f8fd]">
                          <td className="px-4 py-3 font-mono text-[11px] font-semibold text-[#173f7d]">
                            {req.requirementCode}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-semibold text-[#0f2544]">{req.title}</div>
                            <div className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                              {req.specification}
                            </div>
                          </td>
                          <td className="px-3 py-3 capitalize text-slate-600">
                            {req.category}
                            {req.mandatory && (
                              <span className="ml-1.5 text-[10px] font-semibold text-red-700">
                                Mandatory
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <button
                              type="button"
                              onClick={() => onOpenDocument(doc, req.sourcePage)}
                              className="text-left font-medium text-[#1d4ed8] hover:underline"
                            >
                              {doc.title}
                              {req.sourcePage ? ` · p.${req.sourcePage}` : ''}
                            </button>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge tone={reviewStatusTone(req.reviewStatus)}>
                              {req.reviewStatus.replace('-', ' ')}
                            </StatusBadge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <ViewTabs
            label="Solution Design & Compliance tabs"
            activeId={designTab}
            onChange={setDesignTab}
            items={[
              {
                id: 'design',
                label: (
                  <>
                    <Layers className="h-3.5 w-3.5" />
                    {TERMS.buildSolution} &amp; {TERMS.solutionComplianceCheck}
                  </>
                ),
              },
              {
                id: 'matching',
                label: (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Product Matching ({data.products.length})
                  </>
                ),
              },
            ]}
          />

          {designTab === 'matching' ? (
            <ProductIntelligenceView
              mode="catalog"
              hideHeader={true}
              data={data}
              role={role}
              permissions={permissions}
              authUid={authUid}
              authContext={authContext}
              branchFilter={branchFilter}
              onOpenDocument={onOpenDocument}
              onStartSolutionWithProduct={() => setDesignTab('design')}
              onOpenAiWithPrompt={(prompt) =>
                onOpenAiWithPrompt(prompt, { label: 'Product Matching & Fit' })
              }
            />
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
      )}
    </div>
  );
};
