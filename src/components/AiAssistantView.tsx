import { useAgents } from './AgentSettings.tsx';
import {
  actionLabels,
  detectRecommendedAgent,
  formatAgentIntro,
  SPECIALISTS,
  isAgentKey,
  questionOwner,
  type AgentProfile,
} from '../lib/agents.ts';
import { toast } from './ui/ToastProvider.tsx';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Copy,
  Download,
  FileUp,
  Loader2,
  PanelLeft,
  Paperclip,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequestJson, auth } from '../lib/firebase.ts';
import { classifyRfpOrRfq, detectProductDatasheet } from '../lib/documentMetadata.ts';
import { usePaginatedItems } from '../hooks/usePaginatedItems.ts';
import {
  appendAiConversationMessage,
  loadConversationMessages,
  loadUserConversations,
  makeId,
  type WorkspaceDataset,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AiConversation,
  type AiMessage,
  type AiWorkflowLaunchContext,
  type FilteredQuotation,
  type KnowledgeCategory,
  type KnowledgeDoc,
  type PendingAiProposal,
  type RolePermissions,
} from '../types/enterprise.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';
import {
  FilterSelect,
  PaginationControls,
  SearchField,
  SystemNotice,
  ViewTabs,
} from './ui/WorkspacePrimitives.tsx';

import {
  ResourceIntelligenceWorkspace,
  type KnowledgeApiPayload,
  type ResourceWorkspaceTab,
} from './ResourceIntelligenceWorkspace.tsx';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter?: string;
  initialTab?: 'assistant' | 'knowledge';
  initialResourceTab?: ResourceWorkspaceTab;
  initialPrompt?: string;
  workflowContext?: AiWorkflowLaunchContext | null;
  onClearWorkflowContext?: () => void;
  onClearInitialPrompt: () => void;
  onRefreshData: () => Promise<void>;
  onBack?: () => void;
  backLabel?: string;
  onOpenProductsReferences?: () => void;
  onBuildSolutionFromChat?: (payload: {
    title: string;
    notes: string;
    documentCategory?: 'Customer RFP' | 'Customer RFQ';
    sourceDocumentIds?: string[];
    requirements?: Array<{
      id: string;
      requirementCode: string;
      title: string;
      specification: string;
      category: string;
      mandatory: boolean;
      source: 'extracted-document';
      reviewStatus: 'needs-review';
      sourceDocumentId?: string;
      sourceDocumentTitle?: string;
      sourcePage?: number;
    }>;
  }) => void;
}


// KnowledgeApiPayload and KnowledgeSearchCitation imported from ResourceIntelligenceWorkspace.tsx

type AttachedDocCategory = 'Customer RFP' | 'Customer RFQ' | 'Product Datasheet';
type AttachedTargetMenu = 'RFP Documents' | 'RFQ Documents' | 'Product Datasheets';

interface AttachedRfqState {
  filename: string;
  title: string;
  docId?: string;
  docCategory: AttachedDocCategory;
  targetMenu: AttachedTargetMenu;
  classificationReason?: string;
  extractedText: string;
  extractedRequirements?: Array<{
    id: string;
    requirementCode: string;
    title: string;
    specification: string;
    category: string;
    mandatory: boolean;
    sourcePage?: number;
  }>;
}

const KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  'Product Datasheet',
  'Product Manual',
  'Installation Guide',
  'Troubleshooting Guide',
  'Product Catalogue',
  'Warranty Policy',
  'Pricing Policy',
  'Service SOP',
  'Sales Playbook',
];

function renderInlineFormatting(text: string, keyPrefix: string): React.ReactNode[] {
  // Split only on real markdown tokens so underscores inside words (e.g. branch_addis_hq) stay intact
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|(?<![\w])_[^_\n]+_(?![\w])|\*[^*\n]+\*)/g).filter(Boolean);
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={key} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code key={key} className="rounded bg-brand-soft px-1.5 py-0.5 font-mono text-[12px] text-brand-dark">
          {token.slice(1, -1)}
        </code>
      );
    }
    if (
      ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) &&
      token.length > 2
    ) {
      return (
        <span key={key} className="italic text-slate-600">
          {token.slice(1, -1)}
        </span>
      );
    }
    return <React.Fragment key={key}>{token}</React.Fragment>;
  });
}

function FormattedAssistantMessage({ content }: { content: string }) {
  const rawLines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keySuffix: number) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`list-${keySuffix}`} className="my-1.5 space-y-1.5 pl-1">
        {listItems.map((item, idx) => (
          <li key={`li-${keySuffix}-${idx}`} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-copy">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-success" aria-hidden="true" />
            <span className="min-w-0 flex-1">{renderInlineFormatting(item, `li-${keySuffix}-${idx}`)}</span>
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  rawLines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(idx);
      return;
    }
    if (line.startsWith('### ') || line.startsWith('## ')) {
      flushList(idx);
      const heading = line.replace(/^#{2,3}\s+/, '');
      blocks.push(
        <h3
          key={`h-${idx}`}
          className="mt-3.5 first:mt-0 border-b border-line pb-1 text-[13px] font-bold uppercase tracking-wide text-brand-dark"
        >
          {heading}
        </h3>,
      );
      return;
    }
    if (/^[-*]\s+/.test(line)) {
      listItems.push(line.replace(/^[-*]\s+/, ''));
      return;
    }
    if (line.startsWith('> ')) {
      flushList(idx);
      const quoteText = line.replace(/^>\s+/, '');
      blocks.push(
        <div
          key={`q-${idx}`}
          className="my-1.5 rounded-lg border border-edge bg-success-soft px-3.5 py-2 text-[13px] font-medium leading-relaxed text-success-dark"
        >
          {renderInlineFormatting(quoteText, `q-${idx}`)}
        </div>,
      );
      return;
    }
    flushList(idx);
    const isFooterNote = (line.startsWith('_') && line.endsWith('_')) || (line.startsWith('*') && line.endsWith('*') && !line.startsWith('**'));
    blocks.push(
      <p
        key={`p-${idx}`}
        className={
          isFooterNote
            ? 'mt-3 rounded-lg bg-line px-3 py-2 text-xs leading-relaxed text-slate-600'
            : 'text-[14px] leading-relaxed text-copy'
        }
      >
        {renderInlineFormatting(line, `p-${idx}`)}
      </p>,
    );
  });
  flushList(rawLines.length);

  return <div className="space-y-2">{blocks}</div>;
}

export const AiAssistantView: React.FC<Props> = ({
  data,
  role,
  permissions,
  branchFilter,
  initialTab = 'assistant',
  initialResourceTab = 'product-docs',
  initialPrompt,
  workflowContext,
  onClearWorkflowContext,
  onClearInitialPrompt,
  onRefreshData,
  onBack,
  backLabel,
  onOpenProductsReferences,
  onBuildSolutionFromChat,
}) => {
  const perms = permissions ?? ROLE_PERMISSIONS[role];
  const [activeTab, setActiveTab] = useState<'assistant' | 'knowledge'>(initialTab);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>(() => makeId('conv'));
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [loadingConversationId, setLoadingConversationId] = useState('');
  const conversationLoadSeq = useRef(0);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [proposals, setProposals] = useState<PendingAiProposal[]>([]);
  const {agents, agentError} = useAgents();
  const available = agents.filter(a => a.enabled && a.assigned);
  const [agentKey, setAgentKey] = useState<AgentProfile['key'] | ''>('');
  const specialist = available.find(a => a.key === agentKey);
  const scope = (agent: AgentProfile) => {
    const spec = SPECIALISTS[agent.key];
    if (!agent.disabledTools?.length) return formatAgentIntro(agent.key, agent.name);
    const availableTools = spec.tools.filter(tool => !agent.disabledTools?.includes(tool));
    const list = availableTools.map(tool => actionLabels[tool]).join(', ') || 'sales totals and quotation status';
    return `Selam! I'm ${agent.name} — I can help you with ${list.toLowerCase()}.`;
  };
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [aiStatus, setAiStatus] = useState<{ aiConfigured: boolean; aiModel: string } | null>(null);
  const [showHistory, setShowHistory] = useState(true);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const rfqInputRef = useRef<HTMLInputElement | null>(null);
  const [attachedRfq, setAttachedRfq] = useState<AttachedRfqState | null>(null);
  const [messageMetaById, setMessageMetaById] = useState<
    Record<
      string,
      {
        agentKey?: AgentProfile['key'];
        userPrompt?: string;
        attachedRfq?: AttachedRfqState | null;
      }
    >
  >({});
  const [uploadingRfq, setUploadingRfq] = useState(false);
  const [lastChatRequest, setLastChatRequest] = useState<{
    prompt: string;
    title: string;
    docId?: string;
    docCategory?: AttachedDocCategory;
    requirements?: Array<{
      id: string;
      requirementCode: string;
      title: string;
      specification: string;
      category: string;
      mandatory: boolean;
      sourcePage?: number;
    }>;
  } | null>(null);

  // RAG Knowledge Intelligence state (backed by server /api/knowledge/documents)
  const [kbQuery, setKbQuery] = useState('');
  const [kbCategory, setKbCategory] = useState<string>('ALL');
  const [kbSkuFilter, setKbSkuFilter] = useState('');
  const [kbData, setKbData] = useState<KnowledgeApiPayload | null>(null);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState('');
  const [kbNotice, setKbNotice] = useState('');
  const [reprocessingDocId, setReprocessingDocId] = useState<string | null>(null);
  const [reindexing, setReindexing] = useState(false);

  // Authorized ingestion form state
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState<KnowledgeCategory>('Product Datasheet');
  const [uploadManufacturer, setUploadManufacturer] = useState('');
  const [uploadSku, setUploadSku] = useState('');
  const [uploadModel, setUploadModel] = useState('');
  const [uploadVersion, setUploadVersion] = useState('1.0');
  const [uploadBranchScope, setUploadBranchScope] = useState('');
  const [uploadFilename, setUploadFilename] = useState('');
  const [uploadSourceUrl, setUploadSourceUrl] = useState('');
  const [uploadMimeType, setUploadMimeType] = useState('text/plain');
  const [uploadFileBase64, setUploadFileBase64] = useState('');
  const [uploadTextContent, setUploadTextContent] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  const uid = auth.currentUser?.uid || '';
  const authorizedDocuments = kbData?.documents ?? data.knowledgeDocs;
  const historyPage = usePaginatedItems(conversations, 8);
  const documentPage = usePaginatedItems(authorizedDocuments, 8);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { aiConfigured?: boolean; aiModel?: string } | null) => {
        if (!cancelled && payload && typeof payload.aiConfigured === 'boolean') {
          setAiStatus({
            aiConfigured: payload.aiConfigured,
            aiModel: payload.aiModel || 'not-configured',
          });
        }
      })
      .catch(() => {
        // Non-fatal UI status probe
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setConversations([]);
    setMessages([]);
    setProposals([]);
    setActiveConvId(makeId('conv'));
    setHistoryError('');

    if (!uid) {
      setHistoryLoading(false);
      return;
    }
    setHistoryLoading(true);
    void loadUserConversations(uid)
      .then((list) => {
        if (!cancelled && auth.currentUser?.uid === uid) {
          setConversations(list);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled && auth.currentUser?.uid === uid) {
          setHistoryError(
            loadError instanceof Error ? loadError.message : 'Unable to load saved conversations.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [uid]);

  useEffect(() => {
    if (initialPrompt && initialPrompt.trim()) {
      setInput(initialPrompt);
      onClearInitialPrompt();
    }
  }, [initialPrompt, onClearInitialPrompt]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending]);

  async function fetchKnowledgeBase(
    override?: {
      q?: string;
      category?: string;
      sku?: string;
      productName?: string;
      resourceGroup?: string;
      linkedRef?: string;
    },
  ) {
    setKbLoading(true);
    setKbError('');
    try {
      const qs = new URLSearchParams();
      const qVal = (override?.q !== undefined ? override.q : kbQuery).trim();
      const catVal = override?.category !== undefined ? override.category : kbCategory;
      const skuVal = (override?.sku !== undefined ? override.sku : kbSkuFilter).trim();
      if (qVal) qs.set('q', qVal);
      if (catVal && catVal !== 'ALL') qs.set('category', catVal);
      if (skuVal) qs.set('sku', skuVal);
      if (override?.productName?.trim()) qs.set('productName', override.productName.trim());
      if (override?.resourceGroup && override.resourceGroup !== 'ALL') {
        qs.set('resourceGroup', override.resourceGroup);
      }
      if (override?.linkedRef?.trim()) qs.set('linkedOpportunityRef', override.linkedRef.trim());
      if (branchFilter && branchFilter !== 'ALL') qs.set('branchFilter', branchFilter);
      const url = `/api/knowledge/documents${qs.toString() ? `?${qs.toString()}` : ''}`;
      const payload = await apiRequestJson<KnowledgeApiPayload>(url);
      setKbData(payload);
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Failed to load knowledge documents.');
    } finally {
      setKbLoading(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'knowledge') {
      void fetchKnowledgeBase();
    }
  }, [activeTab, branchFilter]);

  function handleSelectKnowledgeFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFilename(file.name);
    setUploadMimeType(file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'));
    if (!uploadTitle.trim()) {
      setUploadTitle(file.name.replace(/\.[^/.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadFileBase64(reader.result);
        setUploadTextContent('');
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleIngestKnowledgeDoc(e: React.FormEvent) {
    e.preventDefault();
    setUploadingDoc(true);
    setKbError('');
    setKbNotice('');
    try {
      const effectiveFilename =
        uploadFilename.trim() || `${uploadTitle.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'document'}.txt`;
      const body: Record<string, unknown> = {
        title: uploadTitle.trim(),
        category: uploadCategory,
        sourceFilename: effectiveFilename,
        mimeType: uploadFileBase64 ? uploadMimeType : 'text/plain',
      };
      if (uploadFileBase64) body.fileBase64 = uploadFileBase64;
      else body.textContent = uploadTextContent;
      if (uploadManufacturer.trim()) body.manufacturer = uploadManufacturer.trim();
      if (uploadSku.trim()) body.productSku = uploadSku.trim();
      if (uploadModel.trim()) body.model = uploadModel.trim();
      if (uploadVersion.trim()) body.version = uploadVersion.trim();
      if (uploadSourceUrl.trim()) {
        body.sourceUrl = uploadSourceUrl.trim();
        body.retrievedAt = new Date().toISOString();
      }
      if (uploadBranchScope.trim()) {
        body.allowedBranchIds = uploadBranchScope
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }

      const res = await apiRequestJson<{
        document: KnowledgeDoc;
        chunksCreated: number;
        warnings: string[];
      }>('/api/knowledge/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const msg = `Indexed "${res.document.title}" (${res.chunksCreated} chunks, status=${res.document.status}).${res.warnings.length > 0 ? ` ${res.warnings[0]}` : ''}`;
      setKbNotice(msg);
      toast.success(`Saved "${res.document.title}" to references.`);
      setUploadTitle('');
      setUploadFilename('');
      setUploadSourceUrl('');
      setUploadFileBase64('');
      setUploadTextContent('');
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document ingestion failed.';
      setKbError(msg);
      toast.error(msg);
      await fetchKnowledgeBase();
    } finally {
      setUploadingDoc(false);
    }
  }

  async function handleReprocessDoc(docId: string) {
    setReprocessingDocId(docId);
    setKbError('');
    setKbNotice('');
    try {
      const res = await apiRequestJson<{ document: KnowledgeDoc; chunksCreated: number }>(
        `/api/knowledge/documents/${encodeURIComponent(docId)}/reprocess`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      );
      const msg = `Reprocessed "${res.document.title}" (${res.chunksCreated} chunks).`;
      setKbNotice(msg);
      toast.success(msg);
      await fetchKnowledgeBase();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reprocess failed.';
      setKbError(msg);
      toast.error(msg);
    } finally {
      setReprocessingDocId(null);
    }
  }

  async function handleDeleteDoc(docId: string) {
    setKbError('');
    setKbNotice('');
    try {
      await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(docId)}`, {
        method: 'DELETE',
      });
      setKbNotice(`Deleted knowledge document '${docId}' and its chunks/vectors.`);
      toast.success('Document deleted.');
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delete failed.';
      setKbError(msg);
      toast.error(msg);
    }
  }

  async function handleReindexKnowledgeBase() {
    setReindexing(true);
    setKbError('');
    setKbNotice('');
    try {
      const res = await apiRequestJson<{
        reindexedDocs: number;
        totalVectors: number;
        indexConfig?: { modelId?: string; dimensions?: number; indexVersion?: number };
      }>('/api/knowledge/reindex', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      setKbNotice(
        `Rebuilt knowledge vector index: ${res.reindexedDocs} document(s) processed, ${res.totalVectors} vector(s) indexed${
          res.indexConfig?.modelId ? ` (${res.indexConfig.modelId})` : ''
        }.`,
      );
      toast.success(`Search index rebuilt (${res.reindexedDocs} documents).`);
      await fetchKnowledgeBase();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vector index rebuild failed.';
      setKbError(msg);
      toast.error(msg);
    } finally {
      setReindexing(false);
    }
  }

  async function selectConversation(convId: string) {
    const request = ++conversationLoadSeq.current;
    const context = conversations.find(c => c.id === convId)?.moduleContext;
    setAgentKey(isAgentKey(context) ? context : '');
    setMessages([]);
    onClearWorkflowContext?.();
    setActiveConvId(convId);
    setProposals([]);
    if (!uid) return;
    setLoadingConversationId(convId);
    setHistoryError('');
    try {
      const msgs = await loadConversationMessages(convId, uid);
      if (request === conversationLoadSeq.current && auth.currentUser?.uid === uid) {
        setMessages(msgs);
      }
    } catch (loadError) {
      if (request === conversationLoadSeq.current && auth.currentUser?.uid === uid) {
        setHistoryError(
          loadError instanceof Error ? loadError.message : 'Unable to load this conversation.',
        );
      }
    } finally {
      if (request === conversationLoadSeq.current) setLoadingConversationId('');
    }
  }

  function startNewConversation() {
    setAgentKey('');
    onClearWorkflowContext?.();
    conversationLoadSeq.current += 1;
    setActiveConvId(makeId('conv'));
    setMessages([]);
    setMessageMetaById({});
    setProposals([]);
    setAttachedRfq(null);
    setLastChatRequest(null);
    setError('');
    setDraftNotice('');
    setHistoryError('');
    setLoadingConversationId('');
  }

  async function findExistingDocumentForDuplicateError(
    errMsg: string,
    fileName: string,
    cleanTitle: string,
  ): Promise<KnowledgeDoc | null> {
    if (!/duplicate document|already exists/i.test(errMsg)) return null;
    const idMatch = errMsg.match(/\(([^()\s]+)\)\s*\.?(?:\s*Use\s+reprocess.*)?$/i);
    const parsedId = idMatch?.[1] || '';
    const lowerName = fileName.trim().toLowerCase();
    const lowerTitle = cleanTitle.trim().toLowerCase();

    const pickMatch = (docs: KnowledgeDoc[]): KnowledgeDoc | null => {
      if (parsedId) {
        const byId = docs.find((d) => d.id === parsedId);
        if (byId) return byId;
      }
      return (
        docs.find((d) => d.sourceFilename?.trim().toLowerCase() === lowerName) ||
        docs.find((d) => d.title?.trim().toLowerCase() === lowerTitle) ||
        null
      );
    };

    const localDocs = [...(kbData?.documents ?? []), ...data.knowledgeDocs];
    const localHit = pickMatch(localDocs);
    if (localHit) return localHit;

    try {
      const fresh = await apiRequestJson<KnowledgeApiPayload>('/api/knowledge/documents');
      setKbData(fresh);
      return pickMatch(fresh.documents ?? []);
    } catch {
      return null;
    }
  }

  async function handleAttachRfqFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const lower = file.name.toLowerCase();
    const isPdf = lower.endsWith('.pdf');
    const isText = lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv');
    if (!isPdf && !isText) {
      const msg = 'Attach a PDF, TXT, MD, or CSV RFP/RFQ file.';
      setError(msg);
      toast.error(msg);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      const msg = 'File is too large (max 10 MB).';
      setError(msg);
      toast.error(msg);
      return;
    }
    setUploadingRfq(true);
    setError('');
    setDraftNotice('');
    try {
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Document';
      let resolvedCategory: AttachedDocCategory = 'Customer RFQ';
      let resolvedMenu: AttachedTargetMenu = 'RFQ Documents';
      let resolvedReason = '';

      if (isText) {
        const text = (await file.text()).slice(0, 12000);
        const dsCheck = detectProductDatasheet(text, file.name);
        const preClass = classifyRfpOrRfq(text, file.name);
        const isDatasheet = dsCheck.isDatasheet;
        resolvedCategory = isDatasheet ? 'Product Datasheet' : preClass.category;
        resolvedMenu = isDatasheet ? 'Product Datasheets' : preClass.targetMenu;
        resolvedReason = isDatasheet ? dsCheck.reason : preClass.reason;
        let savedDocId: string | undefined;
        let savedReqs: AttachedRfqState['extractedRequirements'];
        let saveWarning = '';
        let reusedExisting = false;
        let resolvedTitle = cleanTitle;
        try {
          const uploaded = await apiRequestJson<{
            document: KnowledgeDoc;
            classification?: { category: 'Customer RFP' | 'Customer RFQ'; targetMenu: 'RFP Documents' | 'RFQ Documents'; reason: string };
          }>('/api/knowledge/documents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              isDatasheet
                ? {
                    title: cleanTitle,
                    category: 'Product Datasheet',
                    resourceGroup: 'product-docs',
                    sourceFilename: file.name,
                    mimeType: 'text/plain',
                    textContent: text,
                  }
                : {
                    title: cleanTitle,
                    category: preClass.category,
                    resourceGroup: 'customer-requirements',
                    autoClassifyRfpOrRfq: true,
                    sourceFilename: file.name,
                    mimeType: 'text/plain',
                    textContent: text,
                  },
            ),
          });
          savedDocId = uploaded.document.id;
          resolvedTitle = uploaded.document.title || cleanTitle;
          savedReqs = uploaded.document.extractedRequirements;
          if (!isDatasheet) {
            if (uploaded.classification) {
              resolvedCategory = uploaded.classification.category;
              resolvedMenu = uploaded.classification.targetMenu;
              resolvedReason = uploaded.classification.reason;
            } else if (uploaded.document.category === 'Customer RFP') {
              resolvedCategory = 'Customer RFP';
              resolvedMenu = 'RFP Documents';
            }
          }
          void onRefreshData();
        } catch (saveErr) {
          const errMsg = saveErr instanceof Error ? saveErr.message : `Could not save to ${resolvedMenu}.`;
          const existing = await findExistingDocumentForDuplicateError(errMsg, file.name, cleanTitle);
          if (existing) {
            savedDocId = existing.id;
            resolvedTitle = existing.title || cleanTitle;
            savedReqs = existing.extractedRequirements;
            if (existing.category === 'Product Datasheet' || existing.resourceGroup === 'product-docs') {
              resolvedCategory = 'Product Datasheet';
              resolvedMenu = 'Product Datasheets';
            } else if (existing.category === 'Customer RFP') {
              resolvedCategory = 'Customer RFP';
              resolvedMenu = 'RFP Documents';
            } else if (existing.category === 'Customer RFQ') {
              resolvedCategory = 'Customer RFQ';
              resolvedMenu = 'RFQ Documents';
            }
            resolvedReason = 'already saved in your library';
            reusedExisting = true;
          } else {
            saveWarning = errMsg;
          }
        }
        setAttachedRfq({
          filename: file.name,
          title: resolvedTitle,
          docId: savedDocId,
          docCategory: resolvedCategory,
          targetMenu: resolvedMenu,
          classificationReason: resolvedReason,
          extractedText: text,
          extractedRequirements: savedReqs,
        });
        if (reusedExisting) {
          const msg = `This file is already uploaded — attached the existing document ("${resolvedTitle}") from ${resolvedMenu}.`;
          setDraftNotice(msg);
          toast.info(msg);
        } else if (savedDocId) {
          const shortLabel =
            resolvedCategory === 'Product Datasheet'
              ? 'Datasheet'
              : resolvedCategory === 'Customer RFP'
                ? 'RFP'
                : 'RFQ';
          const msg = `Detected ${shortLabel} — saved "${file.name}" to ${resolvedMenu}.`;
          setDraftNotice(msg);
          toast.success(msg);
        } else {
          const msg = `Attached "${file.name}" for this chat (${saveWarning || `not saved to ${resolvedMenu}`}).`;
          setDraftNotice(msg);
          toast.warning(msg);
        }
      } else {
        const dsCheck = detectProductDatasheet('', file.name);
        const isDatasheetByName = dsCheck.isDatasheet;
        const preClass = classifyRfpOrRfq('', file.name);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read PDF file.')));
          reader.onerror = () => reject(new Error('Could not read PDF file.'));
          reader.readAsDataURL(file);
        });
        let docRecord: KnowledgeDoc | null = null;
        let classification:
          | { category: 'Customer RFP' | 'Customer RFQ'; targetMenu: 'RFP Documents' | 'RFQ Documents'; reason: string }
          | undefined;
        let reusedExisting = false;
        try {
          const uploaded = await apiRequestJson<{
            document: KnowledgeDoc;
            classification?: { category: 'Customer RFP' | 'Customer RFQ'; targetMenu: 'RFP Documents' | 'RFQ Documents'; reason: string };
          }>('/api/knowledge/documents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              isDatasheetByName
                ? {
                    title: cleanTitle,
                    category: 'Product Datasheet',
                    resourceGroup: 'product-docs',
                    sourceFilename: file.name,
                    mimeType: 'application/pdf',
                    fileBase64: dataUrl,
                  }
                : {
                    title: cleanTitle,
                    category: preClass.category,
                    resourceGroup: 'customer-requirements',
                    autoClassifyRfpOrRfq: true,
                    sourceFilename: file.name,
                    mimeType: 'application/pdf',
                    fileBase64: dataUrl,
                  },
            ),
          });
          docRecord = uploaded.document;
          classification = uploaded.classification;
          void onRefreshData();
        } catch (pdfErr) {
          const errMsg = pdfErr instanceof Error ? pdfErr.message : 'Could not attach PDF file.';
          const existing = await findExistingDocumentForDuplicateError(errMsg, file.name, cleanTitle);
          if (existing) {
            docRecord = existing;
            reusedExisting = true;
          } else {
            throw pdfErr;
          }
        }
        // If extracted PDF text turns out to be a product datasheet, reclassify into product-docs automatically
        const extractedBody = (docRecord.contentText || '').slice(0, 8000);
        const isDetectedDatasheet =
          isDatasheetByName ||
          docRecord.category === 'Product Datasheet' ||
          docRecord.resourceGroup === 'product-docs' ||
          (!reusedExisting && detectProductDatasheet(extractedBody, file.name).isDatasheet);

        if (isDetectedDatasheet && !reusedExisting && docRecord.resourceGroup !== 'product-docs') {
          try {
            await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(docRecord.id)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                category: 'Product Datasheet',
                resourceGroup: 'product-docs',
              }),
            });
            void onRefreshData();
          } catch {
            // Keep UI state consistent even if metadata patch fails
          }
        }

        if (isDetectedDatasheet) {
          resolvedCategory = 'Product Datasheet';
          resolvedMenu = 'Product Datasheets';
          resolvedReason = reusedExisting ? 'already saved in your library' : dsCheck.reason || 'detected from PDF specifications';
        } else {
          resolvedCategory =
            classification?.category ??
            (docRecord.category === 'Customer RFP' ? 'Customer RFP' : 'Customer RFQ');
          resolvedMenu = resolvedCategory === 'Customer RFP' ? 'RFP Documents' : 'RFQ Documents';
          resolvedReason = reusedExisting
            ? 'already saved in your library'
            : classification?.reason || 'classified from extracted PDF text';
        }
        const reqs = docRecord.extractedRequirements ?? [];
        const summary =
          !isDetectedDatasheet && reqs.length > 0
            ? reqs.map((r) => `${r.requirementCode}: ${r.specification}`).join('\n')
            : (docRecord.contentText || '').slice(0, 6000);
        setAttachedRfq({
          filename: file.name,
          title: docRecord.title || cleanTitle,
          docId: docRecord.id,
          docCategory: resolvedCategory,
          targetMenu: resolvedMenu,
          classificationReason: resolvedReason,
          extractedText: summary,
          extractedRequirements: isDetectedDatasheet ? undefined : reqs,
        });
        if (reusedExisting) {
          const msg = `This file is already uploaded — attached the existing document ("${docRecord.title || cleanTitle}") from ${resolvedMenu}.`;
          setDraftNotice(msg);
          toast.info(msg);
        } else if (isDetectedDatasheet) {
          const msg = `Saved datasheet "${file.name}" to Product Catalogue Datasheets.`;
          setDraftNotice(msg);
          toast.success(msg);
        } else {
          const msg = `Detected ${resolvedCategory === 'Customer RFP' ? 'RFP' : 'RFQ'} — saved "${file.name}" to ${resolvedMenu} and extracted ${reqs.length} item(s).`;
          setDraftNotice(msg);
          toast.success(msg);
        }
      }

      // Immediately steer the active specialist to match the attached file type
      const preferredKey: AgentProfile['key'] =
        resolvedCategory === 'Customer RFQ' ? 'sales' : 'product';
      const preferredAgent = available.find((a) => a.key === preferredKey);
      if (preferredAgent && agentKey !== preferredAgent.key) {
        setAgentKey(preferredAgent.key);
        toast.info(
          `Switched to ${preferredAgent.name} for your ${
            resolvedCategory === 'Product Datasheet'
              ? 'datasheet'
              : resolvedCategory === 'Customer RFP'
                ? 'RFP'
                : 'RFQ'
          }.`,
        );
      }

      if (!input.trim()) {
        setInput(
          resolvedCategory === 'Product Datasheet'
            ? 'Please summarize this product datasheet and highlight the key specifications.'
            : resolvedCategory === 'Customer RFP'
              ? 'Here is a customer RFP. Please review the checklist requirements and build a bid solution (no quotation).'
              : 'Here is a customer RFQ. What products should I sell, and please help me prepare an editable ETB quotation.',
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not attach document.';
      setError(msg);
      toast.error(msg);
    } finally {
      setUploadingRfq(false);
    }
  }

  async function handleToggleAttachedDocType() {
    if (!attachedRfq) return;
    const cycle: Array<{
      category: AttachedDocCategory;
      menu: AttachedTargetMenu;
      resourceGroup: 'customer-requirements' | 'product-docs';
      agent: AgentProfile['key'];
    }> = [
      { category: 'Customer RFP', menu: 'RFP Documents', resourceGroup: 'customer-requirements', agent: 'product' },
      { category: 'Customer RFQ', menu: 'RFQ Documents', resourceGroup: 'customer-requirements', agent: 'sales' },
      { category: 'Product Datasheet', menu: 'Product Datasheets', resourceGroup: 'product-docs', agent: 'product' },
    ];
    const currentIdx = cycle.findIndex((c) => c.category === attachedRfq.docCategory);
    const next = cycle[(currentIdx + 1) % cycle.length];

    if (attachedRfq.docId) {
      try {
        await apiRequestJson(`/api/knowledge/documents/${encodeURIComponent(attachedRfq.docId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: next.category,
            resourceGroup: next.resourceGroup,
          }),
        });
        void onRefreshData();
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Could not move document to ${next.menu}.`;
        setError(msg);
        toast.error(msg);
        return;
      }
    }
    setAttachedRfq({
      ...attachedRfq,
      docCategory: next.category,
      targetMenu: next.menu,
      classificationReason: 'manually selected',
    });
    const nextAgent = available.find((a) => a.key === next.agent);
    if (nextAgent) setAgentKey(nextAgent.key);
    const msg = `Moved "${attachedRfq.filename}" to ${next.menu}.`;
    setDraftNotice(msg);
    toast.success(msg);
  }

  async function handleSend(
    promptOverride?: string,
    suggestedAgent?: AgentProfile['key'],
    options?: {
      attachedOverride?: AttachedRfqState | null;
      forceNewConversation?: boolean;
    },
  ) {
    const isRedirect = Boolean(options?.forceNewConversation);
    const rawUserText = (promptOverride ?? input).trim();
    const currentRfq =
      options?.attachedOverride !== undefined
        ? options.attachedOverride
        : promptOverride
          ? null
          : attachedRfq;
    if ((!rawUserText && !currentRfq) || sending || loadingConversationId || !uid) return;

    const docShortLabel =
      currentRfq?.docCategory === 'Product Datasheet'
        ? 'Datasheet'
        : currentRfq?.docCategory === 'Customer RFP'
          ? 'RFP'
          : 'RFQ';
    const baseText =
      rawUserText ||
      (docShortLabel === 'Datasheet'
        ? 'Please summarize this product datasheet and highlight the key specifications.'
        : docShortLabel === 'RFP'
          ? 'Please review this customer RFP, extract checklist items, and build a bid solution (no quotation).'
          : 'Please review this customer RFQ, recommend what I should sell from the catalog, and help prepare an editable ETB quotation.');
    const promptText = currentRfq
      ? `${baseText}\n\n[Attached ${
          docShortLabel === 'Datasheet' ? 'Product Datasheet' : `Customer ${docShortLabel}`
        }: ${currentRfq.filename}]\n${currentRfq.extractedText.slice(0, 6000)}`
      : baseText;

    // Route on the user's explicit request first; if an RFP, RFQ, or Datasheet is attached,
    // steer automatically to the owning teammate even if another agent was open.
    const docOwnerKey: AgentProfile['key'] | undefined = currentRfq
      ? currentRfq.docCategory === 'Customer RFQ'
        ? 'sales'
        : 'product'
      : undefined;
    const owner = suggestedAgent ?? docOwnerKey ?? questionOwner(baseText) ?? questionOwner(promptText);
    const requestedAgent = suggestedAgent ? available.find(a => a.key === suggestedAgent) : undefined;
    const docOwnerAgent = docOwnerKey && !suggestedAgent ? available.find(a => a.key === docOwnerKey) : undefined;
    const shouldAutoRedirect = Boolean(
      !isRedirect &&
        docOwnerAgent &&
        specialist &&
        specialist.key !== docOwnerAgent.key,
    );
    const selected = isRedirect
      ? requestedAgent
      : shouldAutoRedirect
        ? docOwnerAgent
        : specialist ?? (owner ? available.find(a => a.key === owner) : available[0]);
    if (!selected || (!isRedirect && !shouldAutoRedirect && agentKey && !specialist)) {
      const msg = 'This specialist is unavailable for your account.';
      setError(msg);
      toast.error(msg);
      return;
    }

    if (shouldAutoRedirect && selected) {
      toast.info(
        `Redirected to ${selected.name} to continue with your ${docShortLabel}.`,
      );
    }

    const capturedUid = uid;
    const effectiveNewConv = isRedirect || shouldAutoRedirect;
    const targetConvId = effectiveNewConv ? makeId('conv') : activeConvId;
    if (effectiveNewConv) {
      onClearWorkflowContext?.();
      conversationLoadSeq.current += 1;
      setActiveConvId(targetConvId);
      setProposals([]);
      setMessageMetaById({});
      setLoadingConversationId('');
    }
    setAgentKey(selected.key);
    setSending(true);
    setError('');
    setDraftNotice('');
    if (!promptOverride) {
      setInput('');
      setAttachedRfq(null);
    }
    setLastChatRequest({
      prompt: baseText,
      title: currentRfq?.title || baseText.slice(0, 64),
      docId: currentRfq?.docId,
      docCategory: currentRfq?.docCategory,
      requirements: currentRfq?.extractedRequirements,
    });

    const userMsg: AiMessage = {
      id: makeId('msg'),
      ownerUid: capturedUid,
      role: 'user',
      content: currentRfq
        ? `${baseText}\n\n📎 Attached ${docShortLabel}: ${currentRfq.filename} (saved to ${currentRfq.targetMenu})`
        : promptText,
    };
    const baseMessages = effectiveNewConv ? [] : messages;
    const nextHistory = [...baseMessages, userMsg];
    setMessages(nextHistory);

    try {
      const title =
        baseMessages.length === 0
          ? baseText.slice(0, 60)
          : conversations.find((c) => c.id === targetConvId)?.title || baseText.slice(0, 60);

      try {
        await appendAiConversationMessage({
          convId: targetConvId,
          title,
          moduleContext: selected.key,
          message: { role: 'user', content: promptText },
        });
      } catch (persistErr) {
        setHistoryError(
          persistErr instanceof Error
            ? `Conversation history could not be saved to Firestore (${persistErr.message}). Continuing in session memory.`
            : 'Conversation history could not be saved to Firestore. Continuing in session memory.',
        );
      }

      const json = await apiRequestJson<{
        reply: string;
        toolCalls?: string[];
        citations?: string[];
        pendingProposals?: PendingAiProposal[];
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          agent: selected.key,
          prompt: promptText,
          history:
            effectiveNewConv || !specialist
              ? []
              : messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          ...(branchFilter ? { branchFilter } : {}),
          ...(workflowContext?.activeCustomerId ? { activeCustomerId: workflowContext.activeCustomerId } : {}),
          ...(workflowContext?.activeIntakeId ? { activeIntakeId: workflowContext.activeIntakeId } : {}),
          ...(workflowContext?.activeDraftId ? { activeDraftId: workflowContext.activeDraftId } : {}),
        }),
      });

      if (auth.currentUser?.uid !== capturedUid) {
        return;
      }

      const assistantMsg: AiMessage = {
        id: makeId('msg'),
        ownerUid: capturedUid,
        role: 'assistant',
        content: json.reply,
        toolCalls: json.toolCalls ?? [],
        citations: json.citations ?? [],
      };
      setMessageMetaById((prev) => ({
        ...prev,
        [assistantMsg.id]: {
          agentKey: selected.key,
          userPrompt: baseText,
          attachedRfq: currentRfq,
        },
      }));
      setMessages([...nextHistory, assistantMsg]);
      if (Array.isArray(json.pendingProposals) && json.pendingProposals.length > 0) {
        const incomingProposals = json.pendingProposals;
        setProposals((prev) => [...prev, ...incomingProposals]);
      }

      // If the specialist says another teammate should handle this turn (and we weren't already redirected),
      // automatically continue on the right teammate with the attached file carried over!
      if (!options?.forceNewConversation) {
        const suggested = detectRecommendedAgent(json.reply, selected.key, available);
        if (suggested && currentRfq) {
          toast.info(`Continuing with ${suggested.name} for "${currentRfq.filename}"…`);
          void handleSend(baseText, suggested.key, {
            attachedOverride: currentRfq,
            forceNewConversation: true,
          });
          return;
        }
      }

      try {
        await appendAiConversationMessage({
          convId: targetConvId,
          title,
          moduleContext: selected.key,
          message: {
            role: 'assistant',
            content: json.reply,
            toolCalls: json.toolCalls ?? [],
            citations: json.citations ?? [],
          },
        });

        const refreshedConvs = await loadUserConversations(capturedUid);
        if (auth.currentUser?.uid === capturedUid) {
          setConversations(refreshedConvs);
        }
      } catch {
        // Keep session response visible even if Firestore history write/list is restricted.
      }
    } catch (err) {
      if (auth.currentUser?.uid === capturedUid) {
        const msg = err instanceof Error ? err.message : 'Unable to reach AI Gateway.';
        setError(msg);
        toast.error(msg);
      }
    } finally {
      if (auth.currentUser?.uid === capturedUid) {
        setSending(false);
      }
    }
  }

  function handleExportDraftProposalPdf(proposal: PendingAiProposal) {
    if (proposal.proposalType !== 'quotation_draft') return;
    const p = proposal.payload as Record<string, unknown>;
    const draftQuote: FilteredQuotation = {
      id: `ai_draft_${Date.now()}`,
      quoteNumber: `AI-DRAFT-${new Date().getFullYear()}`,
      version: 1,
      customerId: String(p.customerId || ''),
      customerName: String(p.customerName || 'Customer'),
      branchId: String(p.branchId || branchFilter || 'dept_ict'),
      status: 'Draft',
      items: Array.isArray(p.items) ? (p.items as FilteredQuotation['items']) : [],
      subtotal: Number(p.subtotal ?? 0),
      discountPct: Number(p.discountPct ?? 0),
      taxAmount: Number(p.taxAmount ?? 0),
      deliveryFee: 0,
      totalAmount: Number(p.totalAmount ?? 0),
      paymentTerms: 'Net 30 Corporate',
      notes: '',
      createdByUid: uid || 'session',
    };
    exportQuotationPdf(draftQuote, {
      isDraftProposal: true,
      isSynthetic: data.provenance?.isSynthetic,
    });
    const msg = 'Exported AI Draft Proposal PDF (Draft Only — not committed to Odoo 18).';
    setDraftNotice(msg);
    toast.success('Draft proposal PDF downloaded.');
  }

  const canManageKb = kbData?.canManageKnowledge ?? perms.manageUsersAndIntegrations;

  return (
    <div className="space-y-3">
      {/* Compact tinted header band */}
      <div className="amu-page-header amu-chat-heading">
        <div className="flex min-w-0 items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-edge bg-wash px-2.5 py-1.5 text-xs font-semibold text-brand-dark transition-colors hover:bg-brand-soft"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{backLabel ? `Back to ${backLabel}` : 'Back'}</span>
            </button>
          )}
          <div className="min-w-0">
          <div className="amu-chat-copy flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-white">
              {activeTab === 'assistant' ? 'Sales Assistant' : 'Resources & Product Intelligence'}
            </h1>
            {aiStatus && activeTab === 'assistant' && (
              <span className="text-xs font-medium text-brand-dark">
                {aiStatus.aiConfigured
                  ? `Gemini · ${aiStatus.aiModel}`
                  : 'Quick mode · add GEMINI_API_KEY in .env for full AI chat'}
              </span>
            )}
            {activeTab === 'knowledge' && (
              <span className="text-xs font-medium text-success-dark tabular-nums">
                {authorizedDocuments.length} document{authorizedDocuments.length === 1 ? '' : 's'}
                {kbData?.indexStatus
                  ? kbData.indexStatus.embeddingConfigured
                    ? ` · Hybrid (${kbData.indexStatus.vectorCount} vectors)`
                    : ' · Lexical search'
                  : ''}
              </span>
            )}
          </div>
          </div>
        </div>
        <div className="amu-page-actions flex flex-wrap items-center gap-2">
          {onOpenProductsReferences && (
            <button
              type="button"
              onClick={onOpenProductsReferences}
              className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-surface px-3 py-1.5 text-xs font-semibold text-brand-dark transition-colors hover:bg-mist whitespace-nowrap"
            >
              <BookOpen className="h-3.5 w-3.5 text-brand-dark" />
              Browse Products &amp; References
            </button>
          )}
          <ViewTabs
            label="Sales Assistant views"
            activeId={activeTab}
            onChange={setActiveTab}
            items={[
              { id: 'assistant', label: 'Chat' },
              { id: 'knowledge', label: `References (${authorizedDocuments.length})` },
            ]}
          />
        </div>
      </div>

      {error && (
        <SystemNotice tone="error" title="Could not get a response">
          {error}
        </SystemNotice>
      )}
      {draftNotice && <SystemNotice tone="info">{draftNotice}</SystemNotice>}

      {activeTab === 'assistant' ? (
        <div className="amu-section-band flex h-[calc(100vh-11rem)] min-h-[520px] max-h-[820px] overflow-hidden rounded-xl">
          {/* Collapsible history rail */}
          {showHistory && (
            <aside
              className="hidden w-60 shrink-0 flex-col border-r border-edge bg-brand-soft md:flex"
              aria-label="Recent conversations"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <button
                  type="button"
                  disabled={sending} onClick={startNewConversation}
                  className="inline-flex flex-1 items-center gap-1.5 rounded-lg bg-success px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-success-dark"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>New chat</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  title="Hide sidebar"
                  aria-label="Hide conversation sidebar"
                  className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-200/60 hover:text-slate-800"
                >
                  <PanelLeft className="h-4 w-4" />
                </button>
              </div>

              {historyError && (
                <p className="mx-3 mb-2 rounded-md border border-danger/25 bg-danger-soft px-2.5 py-1.5 text-[11px] text-danger">
                  {historyError}
                </p>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                {historyLoading ? (
                  <p className="px-2 py-3 text-xs text-slate-500" role="status">
                    Loading…
                  </p>
                ) : conversations.length === 0 ? (
                  <p className="px-2.5 py-4 text-xs text-slate-400">No saved chats yet.</p>
                ) : (
                  <div className="space-y-0.5">
                    {historyPage.pageItems.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => selectConversation(c.id)}
                        disabled={sending || (loadingConversationId !== '' && loadingConversationId !== c.id)}
                        className={`w-full rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                          c.id === activeConvId
                            ? 'bg-brand-soft font-medium text-brand-dark'
                            : 'text-slate-700 hover:bg-slate-200/50'
                        }`}
                      >
                        <span className="block truncate">
                          {loadingConversationId === c.id ? 'Loading…' : c.title}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {!historyLoading && historyPage.pageCount > 1 && (
                <div className="border-t border-edge px-2 py-1.5">
                  <PaginationControls
                    page={historyPage.page}
                    pageCount={historyPage.pageCount}
                    pageSize={historyPage.pageSize}
                    totalItems={historyPage.totalItems}
                    onPageChange={historyPage.setPage}
                    label="chats"
                    compact
                  />
                </div>
              )}
            </aside>
          )}

          {/* Main open chat canvas */}
          <section className="flex min-w-0 flex-1 flex-col bg-wash" aria-label="Sales Assistant conversation">
            <div className="flex flex-wrap items-center gap-2.5 border-b border-line bg-surface px-4 py-3 text-xs">
              <label className="flex max-w-full items-center gap-2 font-semibold text-ink">Agent
                <select value={agentKey} disabled={sending || !!loadingConversationId}
                  className="min-w-0 max-w-full rounded-lg border border-edge bg-surface px-2 py-1.5 text-brand"
                  onChange={event => {
                    const value = event.target.value;
                    startNewConversation();
                    setAgentKey(isAgentKey(value) ? value : '');
                  }}>
                  <option value="">Choose automatically</option>
                  {available.map(a => <option key={a.key} value={a.key}>{SPECIALISTS[a.key].emoji} {a.name}</option>)}
                  {agentKey && !specialist && <option value={agentKey}>Unavailable</option>}
                </select>
              </label>
              <span className="text-muted">{agentError || (specialist ? SPECIALISTS[specialist.key].title :
                agents.length && !available.length ? 'No agents assigned. Contact your administrator.' : 'Pick a teammate or let the assistant route your question.')}</span>
            </div>
            {/* Slim toolbar shown when sidebar is collapsed or on mobile */}
            <div
              className={`flex items-center justify-between gap-2 px-4 py-2 ${
                showHistory ? 'md:hidden' : 'flex'
              } ${messages.length > 0 ? 'border-b border-edge' : ''}`}
            >
              <div className="flex items-center gap-1.5">
                {!showHistory && (
                  <button
                    type="button"
                    onClick={() => setShowHistory(true)}
                    title="Show sidebar"
                    aria-label="Show conversation sidebar"
                    className="hidden rounded-md p-1.5 text-slate-600 transition-colors hover:bg-brand-soft hover:text-ink md:inline-flex"
                  >
                    <PanelLeft className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={sending} onClick={startNewConversation}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-success-dark transition-colors hover:bg-success-soft"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New chat
                </button>
              </div>
            </div>

            {/* Scrollable conversation thread */}
            <div
              className="min-h-0 flex-1 overflow-y-auto"
              role="log"
              aria-label="Conversation messages"
              aria-live="polite"
            >
              {messages.length === 0 ? (
                <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-6 py-10">
                  <h2 className="text-xl font-bold tracking-tight text-ink">
                    {specialist ? `${SPECIALISTS[specialist.key].emoji} Hey, I'm ${specialist.name}!` : 'Meet your Sales Intelligence team'}
                  </h2>
                  <p className="mt-1.5 max-w-lg text-center text-sm text-copy">
                    {specialist ? scope(specialist) : 'Pick anyone below to chat, or just ask a question and the right teammate will jump in.'}
                  </p>
                  <div className="mt-5 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                    {(specialist ? [specialist] : available).map((agent, idx) => {
                      const spec = SPECIALISTS[agent.key];
                      const prompt = agent.disabledTools?.length ? 'What can you do?' : spec.example;
                      const cardThemes = [
                        'amu-card-coral hover:shadow-sm',
                        'amu-card-sky hover:shadow-sm',
                        'amu-card-teal hover:shadow-sm',
                        'amu-card-amber hover:shadow-sm',
                      ];
                      const titleColors = [
                        'text-success-dark',
                        'text-brand-dark',
                        'text-success-dark',
                        'text-warning',
                      ];
                      return (
                        <button
                          key={agent.key}
                          type="button"
                          onClick={() => {
                            setAgentKey(agent.key);
                            void handleSend(prompt, agent.key);
                          }}
                          disabled={sending}
                          className={`group rounded-xl px-4 py-3.5 text-left transition hover:-translate-y-0.5 disabled:opacity-50 ${cardThemes[idx % cardThemes.length]}`}
                        >
                          <div className={`flex items-center gap-1.5 text-[13px] font-bold ${titleColors[idx % titleColors.length]}`}>
                            <span aria-hidden="true" className="text-base leading-none">{spec.emoji}</span>
                            <span>{agent.name}</span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-copy">
                            {scope(agent)}
                          </p>
                          <div className="mt-2 text-[11px] font-medium text-muted group-hover:text-ink">
                            Try: “{prompt}”
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-6 px-5 py-6 sm:px-6">
                  {messages.map((msg) => {
                    const msgMeta = messageMetaById[msg.id];
                    const msgAgentKey = msgMeta?.agentKey ?? specialist?.key;
                    const msgAgent = msgAgentKey ? available.find((a) => a.key === msgAgentKey) : undefined;
                    const recommendedAgent =
                      msg.role === 'assistant'
                        ? detectRecommendedAgent(msg.content, msgAgentKey, available)
                        : null;
                    const redirectRfq = msgMeta?.attachedRfq ?? null;
                    const redirectPrompt =
                      msgMeta?.userPrompt ||
                      lastChatRequest?.prompt ||
                      (redirectRfq
                        ? redirectRfq.docCategory === 'Customer RFP'
                          ? 'Please review this customer RFP, extract checklist items, and build a bid solution (no quotation).'
                          : 'Please review this customer RFQ, recommend what I should sell from the catalog, and help prepare an editable ETB quotation.'
                        : '');

                    return (
                    <div
                      key={msg.id}
                      className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[82%] whitespace-pre-wrap rounded-lg bg-brand px-4 py-2.5 text-[14px] leading-relaxed text-white">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full space-y-2 rounded-2xl border border-line bg-wash px-5 py-4 shadow-xs">
                          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-success-dark">
                            {msgAgent && <span aria-hidden="true" className="text-sm leading-none">{SPECIALISTS[msgAgent.key].emoji}</span>}
                            <span>{msgAgent?.name || 'Assistant'}</span>
                          </div>
                          <FormattedAssistantMessage content={msg.content} />
                          {((msg.toolCalls?.length ?? 0) > 0 || (msg.citations?.length ?? 0) > 0) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs text-slate-500">
                              {msg.toolCalls && msg.toolCalls.length > 0 && (
                                <span>Authorized department data</span>
                              )}
                              {msg.toolCalls &&
                                msg.toolCalls.length > 0 &&
                                msg.citations &&
                                msg.citations.length > 0 && <span aria-hidden="true">·</span>}
                              {msg.citations && msg.citations.length > 0 && (
                                <span>Citations: {msg.citations.join(' · ')}</span>
                              )}
                            </div>
                          )}
                          {recommendedAgent && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/25 bg-brand-soft/60 px-3 py-2">
                              <span className="text-xs text-ink">
                                <strong className="font-semibold">
                                  {SPECIALISTS[recommendedAgent.key].emoji} {recommendedAgent.name}
                                </strong>{' '}
                                can help with this{redirectRfq ? ` using "${redirectRfq.filename}"` : ''}.
                              </span>
                              <button
                                type="button"
                                disabled={sending}
                                onClick={() => {
                                  toast.info(
                                    redirectRfq
                                      ? `Switching to ${recommendedAgent.name} with "${redirectRfq.filename}"…`
                                      : `Switching to ${recommendedAgent.name}…`,
                                  );
                                  void handleSend(redirectPrompt, recommendedAgent.key, {
                                    attachedOverride: redirectRfq,
                                    forceNewConversation: true,
                                  });
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-dark disabled:opacity-50"
                              >
                                <span>
                                  {redirectRfq
                                    ? `Send to ${SPECIALISTS[recommendedAgent.key].emoji} ${recommendedAgent.name} with ${redirectRfq.docCategory === 'Customer RFP' ? 'RFP' : 'RFQ'}`
                                    : `Switch to ${SPECIALISTS[recommendedAgent.key].emoji} ${recommendedAgent.name}`}
                                </span>
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                          {redirectRfq?.docCategory === 'Product Datasheet' && onOpenProductsReferences && (
                            <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] text-muted">
                                Stored in <strong>Products → Datasheets &amp; Docs</strong>.
                              </span>
                              <button
                                type="button"
                                onClick={onOpenProductsReferences}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                              >
                                <BookOpen className="h-3.5 w-3.5" />
                                Open in Products &amp; Datasheets
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                          {onBuildSolutionFromChat &&
                            lastChatRequest &&
                            lastChatRequest.docCategory !== 'Product Datasheet' &&
                            msg.id === messages[messages.length - 1]?.id &&
                            /rfq|rfp|quote|quotation|sell|sale|buy|office|infrastructure|laptop|printer|server|switch|ups|solution/i.test(
                              `${lastChatRequest.prompt} ${msg.content}`,
                            ) && (
                              <div className="pt-2 border-t border-line flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] text-muted">
                                  {lastChatRequest.docCategory === 'Customer RFP'
                                    ? 'Detected as RFP — turn this into a Checklist & bid solution (no quotation).'
                                    : 'Like these recommendations? Turn them into a solution and editable ETB quotation.'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onBuildSolutionFromChat({
                                      title: lastChatRequest.title,
                                      notes: lastChatRequest.prompt,
                                      documentCategory:
                                        lastChatRequest.docCategory === 'Customer RFP'
                                          ? 'Customer RFP'
                                          : 'Customer RFQ',
                                      sourceDocumentIds: lastChatRequest.docId ? [lastChatRequest.docId] : undefined,
                                      requirements: lastChatRequest.requirements?.map((r) => ({
                                        id: r.id,
                                        requirementCode: r.requirementCode,
                                        title: r.title,
                                        specification: r.specification,
                                        category: r.category,
                                        mandatory: r.mandatory,
                                        source: 'extracted-document',
                                        reviewStatus: 'needs-review',
                                        sourceDocumentId: lastChatRequest.docId,
                                        sourceDocumentTitle: lastChatRequest.title,
                                        sourcePage: r.sourcePage,
                                      })),
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
                                >
                                  Build Solution
                                  <ArrowRight className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  );})}

                  {sending && (
                    <div className="space-y-1" role="status">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-brand">
                        {specialist && <span aria-hidden="true" className="text-sm leading-none">{SPECIALISTS[specialist.key].emoji}</span>}
                        <span>{specialist?.name || 'Assistant'}</span>
                      </div>
                      <p className="text-sm text-muted">Looking that up for you…</p>
                    </div>
                  )}

                  {/* Advisory Draft Proposals */}
                  {proposals.map((prop, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col gap-3 rounded-lg border border-warning/25 bg-warning-soft/70 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-warning">
                          Draft proposal ·{' '}
                          {prop.proposalType === 'quotation_draft' ? 'Quotation' : 'Recommendation'}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-ink">
                          {prop.title}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600">{prop.summary}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {prop.proposalType === 'quotation_draft' && (
                          <button
                            type="button"
                            onClick={() => handleExportDraftProposalPdf(prop)}
                            className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-brand-dark whitespace-nowrap"
                          >
                            <Download className="h-3.5 w-3.5" />
                            PDF
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(`${prop.title}\n${prop.summary}`);
                            setDraftNotice('Copied draft summary to clipboard.');
                            toast.success('Copied draft summary to clipboard.');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-edge bg-line px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-brand-soft whitespace-nowrap"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => setProposals((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg border border-edge bg-line px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-brand-soft"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Clean centered composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="border-t border-edge bg-brand-soft px-4 pb-4 pt-3 sm:px-6"
            >
              <div className="mx-auto max-w-3xl">
                {workflowContext &&
                  (workflowContext.activeCustomerId ||
                    workflowContext.activeIntakeId ||
                    workflowContext.activeDraftId) && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-edge bg-success-soft px-3 py-1.5 text-xs text-success-dark">
                      <span className="truncate">
                        Context:{' '}
                        <strong className="font-semibold">
                          {workflowContext.label ||
                            workflowContext.activeDraftId ||
                            workflowContext.activeIntakeId ||
                            workflowContext.activeCustomerId}
                        </strong>
                      </span>
                      {onClearWorkflowContext && (
                        <button
                          type="button"
                          onClick={onClearWorkflowContext}
                          className="inline-flex shrink-0 items-center gap-1 text-success-dark hover:text-success-dark"
                          aria-label="Clear active workflow context"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                {attachedRfq && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/30 bg-surface px-3 py-1.5 text-xs text-ink">
                    <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-brand" />
                      <strong className="truncate">{attachedRfq.filename}</strong>
                      <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand-dark">
                        {attachedRfq.docCategory === 'Product Datasheet'
                          ? 'Datasheet → Products'
                          : `${attachedRfq.docCategory === 'Customer RFP' ? 'RFP' : 'RFQ'} → ${attachedRfq.targetMenu}`}
                      </span>
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {attachedRfq.docCategory === 'Product Datasheet' && onOpenProductsReferences && (
                        <button
                          type="button"
                          onClick={onOpenProductsReferences}
                          className="text-[11px] font-semibold text-success-dark hover:underline"
                        >
                          Open Products
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleAttachedDocType()}
                        className="text-[11px] font-semibold text-brand hover:underline"
                      >
                        Change type
                      </button>
                      <button
                        type="button"
                        onClick={() => setAttachedRfq(null)}
                        aria-label="Remove attached document"
                        className="text-muted hover:text-ink"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                <input
                  ref={rfqInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,.csv"
                  onChange={(e) => void handleAttachRfqFile(e)}
                  className="sr-only"
                />
                <div className="flex items-end gap-2 rounded-xl border border-edge bg-wash px-3 py-2 shadow-xs transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
                  <button
                    type="button"
                    disabled={uploadingRfq || sending}
                    onClick={() => rfqInputRef.current?.click()}
                    title="Attach customer RFP or RFQ (auto-sorted to the right menu)"
                    aria-label="Attach RFP or RFQ document"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-edge bg-surface text-copy transition-colors hover:bg-mist hover:text-brand disabled:opacity-50"
                  >
                    {uploadingRfq ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Paperclip className="h-4 w-4" />
                    )}
                  </button>
                  <textarea
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey) {
                        event.preventDefault();
                        void handleSend();
                      }
                    }}
                    aria-label="Ask the Sales Assistant a question"
                    placeholder='Ask what to sell or attach an RFP / RFQ (auto-saved to the right menu)…'
                    className="max-h-36 min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent py-1.5 text-sm text-ink placeholder:text-slate-400 focus:outline-none focus:ring-0"
                  />
                  <button
                    type="submit"
                    disabled={sending || uploadingRfq || !!loadingConversationId || !available.length || (!input.trim() && !attachedRfq)}
                    aria-label={sending ? 'Sending question' : 'Send message'}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-success text-white shadow-xs transition-colors hover:bg-success-dark disabled:bg-brand-soft disabled:text-slate-500"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-center text-[11px] text-slate-600">
                  Attach an RFP (saved to RFP Documents, no quote) or RFQ (saved to RFQ Documents, editable ETB quote) · Enter to send
                </p>
              </div>
            </form>
          </section>
        </div>
      ) : (
        <ResourceIntelligenceWorkspace
          initialTab={initialResourceTab}
          products={data.products}
          customers={data.customers.map((c) => ({ id: c.id, name: c.name }))}
          branchFilter={branchFilter}
          canManageKb={Boolean(canManageKb)}
          canViewCostsAndMargins={Boolean(perms.viewCostsAndMargins)}
          kbData={kbData}
          kbLoading={kbLoading}
          kbError={kbError}
          kbNotice={kbNotice}
          fallbackDocs={data.knowledgeDocs}
          reprocessingDocId={reprocessingDocId}
          reindexing={reindexing}
          uploadingDoc={uploadingDoc}
          onSearch={async (params) => {
            setKbQuery(params.q);
            setKbCategory(params.category);
            setKbSkuFilter(params.sku);
            await fetchKnowledgeBase(params);
          }}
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
              const notice = `Indexed "${res.document.title}" (${res.chunksCreated} chunk(s), status=${res.document.status}).${
                res.warnings.length > 0 ? ` ${res.warnings[0]}` : ''
              }`;
              setKbNotice(notice);
              toast.success(`Saved "${res.document.title}" to references.`);
              await fetchKnowledgeBase();
              await onRefreshData();
              return true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Document ingestion failed.';
              setKbError(msg);
              toast.error(msg);
              await fetchKnowledgeBase();
              return false;
            } finally {
              setUploadingDoc(false);
            }
          }}
          onReprocessDoc={handleReprocessDoc}
          onDeleteDoc={handleDeleteDoc}
          onReindex={handleReindexKnowledgeBase}
          onRefresh={() => fetchKnowledgeBase()}
          onAskWithResults={(promptText) => {
            setInput(promptText);
            setActiveTab('assistant');
          }}
          onSetNotice={(msg) => {
            setKbNotice(msg);
            if (msg) toast.success(msg);
          }}
          onSetError={(msg) => {
            setKbError(msg);
            if (msg) toast.error(msg);
          }}
        />
      )}
    </div>
  );
};
