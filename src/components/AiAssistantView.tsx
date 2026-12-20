import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  Copy,
  Download,
  FileUp,
  PanelLeft,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequestJson, auth } from '../lib/firebase.ts';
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

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter?: string;
  initialTab?: 'assistant' | 'knowledge';
  initialPrompt?: string;
  workflowContext?: AiWorkflowLaunchContext | null;
  onClearWorkflowContext?: () => void;
  onClearInitialPrompt: () => void;
  onRefreshData: () => Promise<void>;
  onBack?: () => void;
  backLabel?: string;
}

const SCENARIO_PROMPTS = [
  {
    title: 'Stockout risks this week',
    prompt: 'Which products are at risk of stockout and should be reordered this week?',
  },
  {
    title: 'Recommend a bank MFP',
    prompt: 'Recommend a multifunction printer with duplex and network support for a bank branch handling 10,000 pages monthly.',
  },
  {
    title: 'Customers needing follow-up',
    prompt: 'Which customers are due for consumables replenishment or marked At-Risk?',
  },
  {
    title: 'Installed devices & refresh',
    prompt: 'Show all devices installed at Demo Tech Institute and identify hardware refresh opportunities.',
  },
];

interface KnowledgeSearchCitation {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  category: KnowledgeCategory;
  pageNumber: number;
  section?: string;
  provenance: string;
  productSku?: string;
  manufacturer?: string;
  model?: string;
  version?: string;
  sourceFilename?: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeDoc['sourceUrlType'];
  retrievedAt?: string;
  score: number;
  retrievalMethod: 'hybrid' | 'lexical' | 'vector';
  excerpt: string;
}

interface KnowledgeApiPayload {
  documents: KnowledgeDoc[];
  retrieval: {
    retrievalMode: 'hybrid' | 'lexical-only';
    embeddingConfigured: boolean;
    insufficientEvidence: boolean;
    insufficientEvidenceReason?: string;
    notices: string[];
    citations: KnowledgeSearchCitation[];
  } | null;
  indexStatus: {
    embeddingConfigured: boolean;
    embeddingModel: string | null;
    embeddingDimensions: number | null;
    embeddingIndexVersion?: number;
    vectorCount: number;
  };
  canManageKnowledge: boolean;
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
        <strong key={key} className="font-semibold text-[#0f2544]">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code key={key} className="rounded bg-[#e3edfc] px-1.5 py-0.5 font-mono text-[12px] text-[#173f7d]">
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
          <li key={`li-${keySuffix}-${idx}`} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[#1b3152]">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#0ca678]" aria-hidden="true" />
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
          className="mt-3.5 first:mt-0 border-b border-[#d5e2f3] pb-1 text-[13px] font-bold uppercase tracking-wide text-[#173f7d]"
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
          className="my-1.5 rounded-lg border border-[#9be0c1] bg-[#eefbf5] px-3.5 py-2 text-[13px] font-medium leading-relaxed text-[#0a4d3c]"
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
            ? 'mt-3 rounded-lg bg-[#e6eef8] px-3 py-2 text-xs leading-relaxed text-slate-600'
            : 'text-[14px] leading-relaxed text-[#1b3152]'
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
  initialPrompt,
  workflowContext,
  onClearWorkflowContext,
  onClearInitialPrompt,
  onRefreshData,
  onBack,
  backLabel,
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
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');
  const [aiStatus, setAiStatus] = useState<{ aiConfigured: boolean; aiModel: string } | null>(null);
  const [showHistory, setShowHistory] = useState(true);
  const [showUploadForm, setShowUploadForm] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // RAG Knowledge Intelligence state (backed by server /api/knowledge/documents)
  const [kbQuery, setKbQuery] = useState('');
  const [kbCategory, setKbCategory] = useState<string>('ALL');
  const [kbSkuFilter, setKbSkuFilter] = useState('');
  const [kbData, setKbData] = useState<KnowledgeApiPayload | null>(null);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbError, setKbError] = useState('');
  const [kbNotice, setKbNotice] = useState('');
  const [inspectedCitation, setInspectedCitation] = useState<KnowledgeSearchCitation | null>(null);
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

  async function fetchKnowledgeBase(overrideQuery?: string) {
    setKbLoading(true);
    setKbError('');
    try {
      const qs = new URLSearchParams();
      const qVal = (overrideQuery !== undefined ? overrideQuery : kbQuery).trim();
      if (qVal) qs.set('q', qVal);
      if (kbCategory && kbCategory !== 'ALL') qs.set('category', kbCategory);
      if (kbSkuFilter.trim()) qs.set('sku', kbSkuFilter.trim());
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

      setKbNotice(
        `Indexed "${res.document.title}" (${res.chunksCreated} chunks, status=${res.document.status}).${res.warnings.length > 0 ? ` ${res.warnings[0]}` : ''}`,
      );
      setUploadTitle('');
      setUploadFilename('');
      setUploadSourceUrl('');
      setUploadFileBase64('');
      setUploadTextContent('');
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Document ingestion failed.');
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
      setKbNotice(`Reprocessed "${res.document.title}" (${res.chunksCreated} chunks).`);
      await fetchKnowledgeBase();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Reprocess failed.');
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
      await fetchKnowledgeBase();
      await onRefreshData();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Delete failed.');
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
      await fetchKnowledgeBase();
    } catch (err) {
      setKbError(err instanceof Error ? err.message : 'Vector index rebuild failed.');
    } finally {
      setReindexing(false);
    }
  }

  async function selectConversation(convId: string) {
    const request = ++conversationLoadSeq.current;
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
    conversationLoadSeq.current += 1;
    setActiveConvId(makeId('conv'));
    setMessages([]);
    setProposals([]);
    setError('');
    setDraftNotice('');
    setHistoryError('');
    setLoadingConversationId('');
  }

  async function handleSend(promptOverride?: string) {
    const promptText = (promptOverride ?? input).trim();
    if (!promptText || sending || !uid) return;

    const capturedUid = uid;
    setSending(true);
    setError('');
    setDraftNotice('');
    if (!promptOverride) setInput('');

    const userMsg: AiMessage = {
      id: makeId('msg'),
      ownerUid: capturedUid,
      role: 'user',
      content: promptText,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);

    try {
      const title =
        messages.length === 0
          ? promptText.slice(0, 60)
          : conversations.find((c) => c.id === activeConvId)?.title || promptText.slice(0, 60);

      try {
        await appendAiConversationMessage({
          convId: activeConvId,
          title,
          moduleContext: 'unified',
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
          prompt: promptText,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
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
      setMessages([...nextHistory, assistantMsg]);
      if (Array.isArray(json.pendingProposals) && json.pendingProposals.length > 0) {
        const incomingProposals = json.pendingProposals;
        setProposals((prev) => [...prev, ...incomingProposals]);
      }

      try {
        await appendAiConversationMessage({
          convId: activeConvId,
          title,
          moduleContext: 'unified',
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
        setError(err instanceof Error ? err.message : 'Unable to reach AI Gateway.');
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
      branchId: String(p.branchId || branchFilter || 'branch_addis_hq'),
      status: 'Draft',
      items: Array.isArray(p.items) ? (p.items as FilteredQuotation['items']) : [],
      subtotal: Number(p.subtotal ?? 0),
      discountPct: Number(p.discountPct ?? 0),
      taxAmount: Number(p.taxAmount ?? 0),
      deliveryFee: 0,
      totalAmount: Number(p.totalAmount ?? 0),
      paymentTerms: 'Net 30 Corporate',
      notes: 'Prepared from AMU AI Copilot advisory draft (Draft Only — Execute in Odoo 18).',
      createdByUid: uid || 'session',
    };
    exportQuotationPdf(draftQuote, {
      isDraftProposal: true,
      isSynthetic: data.provenance?.isSynthetic,
    });
    setDraftNotice('Exported AI Draft Proposal PDF (Draft Only — not committed to Odoo 18).');
  }

  const canManageKb = kbData?.canManageKnowledge ?? perms.manageUsersAndIntegrations;

  return (
    <div className="space-y-3">
      {/* Compact tinted header band */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#b6cef0] bg-gradient-to-r from-[#e3edfc] via-[#edf4fc] to-[#dcf3ef] px-4 py-3 shadow-xs">
        <div className="flex min-w-0 items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#a8c6f4] bg-[#f7fafe] px-2.5 py-1.5 text-xs font-semibold text-[#173f7d] transition-colors hover:bg-[#dceaff]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{backLabel ? `Back to ${backLabel}` : 'Back'}</span>
            </button>
          )}
          <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-[#0f2544]">
              {activeTab === 'assistant' ? 'Ask AMU' : 'Knowledge Library'}
            </h1>
            {aiStatus && activeTab === 'assistant' && (
              <span className="text-xs font-medium text-[#1d4ed8]">
                {aiStatus.aiConfigured
                  ? `Gemini · ${aiStatus.aiModel}`
                  : 'Quick mode · add GEMINI_API_KEY in .env for full AI chat'}
              </span>
            )}
            {activeTab === 'knowledge' && (
              <span className="text-xs font-medium text-[#087a72] tabular-nums">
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
        <ViewTabs
          label="Ask AMU views"
          activeId={activeTab}
          onChange={setActiveTab}
          items={[
            { id: 'assistant', label: 'Chat' },
            { id: 'knowledge', label: `Knowledge (${authorizedDocuments.length})` },
          ]}
        />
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
              className="hidden w-60 shrink-0 flex-col border-r border-[#b9cde8] bg-[#e1ebf8] md:flex"
              aria-label="Recent conversations"
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={startNewConversation}
                  className="inline-flex flex-1 items-center gap-1.5 rounded-lg bg-[#0ca678] px-2.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#098c65]"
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
                <p className="mx-3 mb-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-700">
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
                        disabled={loadingConversationId !== '' && loadingConversationId !== c.id}
                        className={`w-full rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                          c.id === activeConvId
                            ? 'bg-blue-50 font-medium text-[#1d4ed8]'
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
                <div className="border-t border-[#bfd1ea] px-2 py-1.5">
                  <PaginationControls
                    page={historyPage.page}
                    pageCount={historyPage.pageCount}
                    pageSize={historyPage.pageSize}
                    totalItems={historyPage.totalItems}
                    onPageChange={historyPage.setPage}
                    label="chats"
                  />
                </div>
              )}
            </aside>
          )}

          {/* Main open chat canvas */}
          <section className="flex min-w-0 flex-1 flex-col bg-[#f1f6fc]" aria-label="Ask AMU conversation">
            {/* Slim toolbar shown when sidebar is collapsed or on mobile */}
            <div
              className={`flex items-center justify-between gap-2 px-4 py-2 ${
                showHistory ? 'md:hidden' : 'flex'
              } ${messages.length > 0 ? 'border-b border-[#b9cde8]' : ''}`}
            >
              <div className="flex items-center gap-1.5">
                {!showHistory && (
                  <button
                    type="button"
                    onClick={() => setShowHistory(true)}
                    title="Show sidebar"
                    aria-label="Show conversation sidebar"
                    className="hidden rounded-md p-1.5 text-slate-600 transition-colors hover:bg-[#d5e4f7] hover:text-[#0f2544] md:inline-flex"
                  >
                    <PanelLeft className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={startNewConversation}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-[#087a58] transition-colors hover:bg-[#dcf6ea]"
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
                <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-6 py-10">
                  <h2 className="text-xl font-bold tracking-tight text-[#0f2544]">
                    How can I help?
                  </h2>
                  <p className="mt-1.5 text-center text-sm text-slate-600">
                    Ask about customers, products, stock risks, or installed equipment.
                  </p>
                  <div className="mt-7 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
                    {SCENARIO_PROMPTS.map((item, idx) => {
                      const cardThemes = [
                        'amu-card-coral hover:shadow-sm',
                        'amu-card-sky hover:shadow-sm',
                        'amu-card-teal hover:shadow-sm',
                        'amu-card-amber hover:shadow-sm',
                      ];
                      const titleColors = [
                        'text-[#0b5340]',
                        'text-[#153e80]',
                        'text-[#085c56]',
                        'text-[#8a4d00]',
                      ];
                      return (
                        <button
                          key={item.title}
                          type="button"
                          onClick={() => void handleSend(item.prompt)}
                          disabled={sending}
                          className={`group rounded-xl px-4 py-3.5 text-left transition hover:-translate-y-0.5 disabled:opacity-50 ${cardThemes[idx % cardThemes.length]}`}
                        >
                          <div className={`text-[13px] font-bold ${titleColors[idx % titleColors.length]}`}>
                            {item.title}
                          </div>
                          <div className="mt-0.5 line-clamp-2 text-xs text-slate-700">
                            {item.prompt}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-6 px-5 py-6 sm:px-6">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={msg.role === 'user' ? 'flex justify-end' : 'flex justify-start'}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[82%] whitespace-pre-wrap rounded-lg bg-[#2563eb] px-4 py-2.5 text-[14px] leading-relaxed text-white">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full space-y-2 rounded-2xl border border-[#cbdaee] bg-[#fafcff] px-5 py-4 shadow-xs">
                          <div className="text-xs font-bold uppercase tracking-wide text-[#087a58]">AMU</div>
                          <FormattedAssistantMessage content={msg.content} />
                          {((msg.toolCalls?.length ?? 0) > 0 || (msg.citations?.length ?? 0) > 0) && (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs text-slate-500">
                              {msg.toolCalls && msg.toolCalls.length > 0 && (
                                <span>Authorized AMU data</span>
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
                        </div>
                      )}
                    </div>
                  ))}

                  {sending && (
                    <div className="space-y-1" role="status">
                      <div className="text-xs font-semibold text-[#2563eb]">AMU</div>
                      <p className="text-sm text-slate-500">Checking authorized data…</p>
                    </div>
                  )}

                  {/* Advisory Draft Proposals */}
                  {proposals.map((prop, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50/70 p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-amber-800">
                          Draft proposal ·{' '}
                          {prop.proposalType === 'quotation_draft' ? 'Quotation' : 'Recommendation'}
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-[#0f2544]">
                          {prop.title}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-600">{prop.summary}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {prop.proposalType === 'quotation_draft' && (
                          <button
                            type="button"
                            onClick={() => handleExportDraftProposalPdf(prop)}
                            className="inline-flex items-center gap-1 rounded-md bg-[#2563eb] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1d4ed8] whitespace-nowrap"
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
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-blue-50 whitespace-nowrap"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Copy
                        </button>
                        <button
                          type="button"
                          onClick={() => setProposals((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-blue-50"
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
              className="border-t border-[#b9cde8] bg-[#e5eef9] px-4 pb-4 pt-3 sm:px-6"
            >
              <div className="mx-auto max-w-3xl">
                {workflowContext &&
                  (workflowContext.activeCustomerId ||
                    workflowContext.activeIntakeId ||
                    workflowContext.activeDraftId) && (
                    <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-[#a7dad4] bg-[#dcf3ef] px-3 py-1.5 text-xs text-[#085c56]">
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
                          className="inline-flex shrink-0 items-center gap-1 text-[#087a72] hover:text-[#085c56]"
                          aria-label="Clear active workflow context"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                <div className="flex items-end gap-2 rounded-xl border border-[#b0c6e3] bg-[#f7fafe] px-3 py-2 shadow-xs transition-colors focus-within:border-[#2563eb] focus-within:ring-2 focus-within:ring-[#2563eb]/20">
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
                    aria-label="Ask AMU a question"
                    placeholder="Ask AMU anything about your authorized records…"
                    className="max-h-36 min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent py-1.5 text-sm text-[#0f2544] placeholder:text-slate-400 focus:outline-none focus:ring-0"
                  />
                  <button
                    type="submit"
                    disabled={sending || !input.trim()}
                    aria-label={sending ? 'Sending question' : 'Send message to AMU'}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0ca678] text-white shadow-xs transition-colors hover:bg-[#098c65] disabled:bg-[#cbd8ea] disabled:text-slate-500"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-center text-[11px] text-slate-600">
                  Enter to send · Shift+Enter for new line · Advisory only, official records stay in Odoo 18
                </p>
              </div>
            </form>
          </section>
        </div>
      ) : (
        <div className="space-y-4">
          {kbError && (
            <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{kbError}</span>
            </div>
          )}
          {kbNotice && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
              {kbNotice}
            </div>
          )}

          {/* Streamlined search bar + collapsible add action */}
          <div className="amu-section-band overflow-hidden rounded-xl">
            <div className="border-b border-[#b9cde8] bg-[#e3edfc] px-5 py-3">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#173f7d]">Search Knowledge Base</h2>
            </div>
            <div className="space-y-3 p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchKnowledgeBase();
              }}
              className="flex flex-wrap items-center gap-2"
            >
              <SearchField
                label="Search authorized knowledge"
                value={kbQuery}
                onChange={setKbQuery}
                placeholder="Search datasheets, warranties, install guides, error codes…"
                className="min-w-[220px] flex-1"
              />
              <FilterSelect
                label="Filter knowledge category"
                value={kbCategory}
                onChange={setKbCategory}
                className="w-44"
                options={[
                  { value: 'ALL', label: 'All categories' },
                  ...KNOWLEDGE_CATEGORIES.map((category) => ({ value: category, label: category })),
                ]}
              />
              <SearchField
                label="Filter by product SKU"
                value={kbSkuFilter}
                onChange={setKbSkuFilter}
                placeholder="SKU"
                className="w-32"
              />
              <button
                type="submit"
                disabled={kbLoading}
                className="rounded-lg bg-[#2563eb] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1d4ed8] disabled:opacity-50 whitespace-nowrap"
              >
                {kbLoading ? 'Searching…' : 'Search'}
              </button>
              {canManageKb && (
                <button
                  type="button"
                  onClick={() => setShowUploadForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0ca678] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#098c65] whitespace-nowrap"
                >
                  {showUploadForm ? <X className="h-3.5 w-3.5" /> : <FileUp className="h-3.5 w-3.5" />}
                  {showUploadForm ? 'Close' : 'Add document'}
                </button>
              )}
            </form>

            {canManageKb && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#cad9ee] pt-2.5 text-xs text-slate-500">
                <span>
                  {kbData?.indexStatus.embeddingConfigured
                    ? `Hybrid search active (${kbData.indexStatus.embeddingModel} · ${kbData.indexStatus.embeddingDimensions}d · ${kbData.indexStatus.vectorCount} vectors)`
                    : 'Lexical search active · configure GEMINI_API_KEY to enable vector embeddings'}
                </span>
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={() => void handleReindexKnowledgeBase()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#2563eb] hover:underline disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${reindexing ? 'animate-spin' : ''}`} />
                  {reindexing ? 'Rebuilding…' : 'Rebuild index'}
                </button>
              </div>
            )}

            {/* Search results */}
            {kbData?.retrieval && (
              <div className="space-y-3 border-t border-[#cad9ee] pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    {kbData.retrieval.citations.length} result
                    {kbData.retrieval.citations.length === 1 ? '' : 's'} ·{' '}
                    {kbData.retrieval.retrievalMode === 'hybrid'
                      ? 'Hybrid retrieval'
                      : 'Lexical retrieval'}
                  </span>
                  {kbData.retrieval.citations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setInput(
                          `Using search_knowledge_base for "${kbQuery}"${kbSkuFilter ? ` (SKU ${kbSkuFilter})` : ''}, explain the documented answer and include exact document title and page citations.`,
                        );
                        setActiveTab('assistant');
                      }}
                      className="font-medium text-[#2563eb] hover:underline"
                    >
                      Ask AMU with these results →
                    </button>
                  )}
                </div>

                {kbData.retrieval.insufficientEvidence ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
                    No matching documented evidence found for &ldquo;{kbQuery}&rdquo;. Try broader keywords or upload the relevant datasheet.
                  </div>
                ) : (
                  <div className="divide-y divide-[#cad9ee]">
                    {kbData.retrieval.citations.map((cit) => {
                      const isInspected = inspectedCitation?.chunkId === cit.chunkId;
                      return (
                        <div key={cit.chunkId} className="py-3 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-semibold text-[#0f2544]">
                                {cit.documentTitle}
                              </span>
                              <span className="text-slate-500">
                                {' '}
                                · Page {cit.pageNumber}
                                {cit.section ? ` · ${cit.section}` : ''} · {cit.category} ·{' '}
                                <span className="tabular-nums">{cit.score}</span>
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectedCitation(isInspected ? null : cit)}
                              className="shrink-0 font-medium text-[#2563eb] hover:underline"
                            >
                              {isInspected ? 'Hide details' : 'Details'}
                            </button>
                          </div>
                          <p className="leading-relaxed text-slate-700">{cit.excerpt}</p>
                          {isInspected && (
                            <div className="mt-2 rounded-lg border border-[#bfd1ea] bg-[#e6eef8] p-3 text-[11px] text-slate-600 space-y-1">
                              <div>
                                Chunk <span className="font-mono text-[#0f2544]">{cit.chunkId}</span> · Method:{' '}
                                <span className="text-[#0f2544]">{cit.retrievalMethod}</span> · SKU:{' '}
                                <span className="text-[#0f2544]">
                                  {cit.productSku || cit.model || 'Unspecified'}
                                </span>
                              </div>
                              {cit.sourceUrl && (
                                <div className="break-all">
                                  Source URL: <span className="text-[#0f2544]">{cit.sourceUrl}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            </div>
          </div>

          {/* Collapsible document upload panel */}
          {canManageKb && showUploadForm && (
            <form
              onSubmit={handleIngestKnowledgeDoc}
              className="amu-section-band overflow-hidden rounded-xl text-xs"
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#a2dfc3] bg-[#dcf6ea] px-5 py-3">
                <h2 className="text-sm font-bold text-[#0a4d3c]">Add knowledge document</h2>
                <span className="text-[11px] font-medium text-[#1c6351]">PDF, Markdown, TXT, or HTML</span>
              </div>
              <div className="space-y-3 p-5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  required
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Document title *"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs sm:col-span-2"
                />
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategory)}
                  className="rounded-md border border-[#b0c6e3] bg-[#f7fafe] px-3 py-2 text-xs"
                >
                  {KNOWLEDGE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={uploadManufacturer}
                  onChange={(e) => setUploadManufacturer(e.target.value)}
                  placeholder="Manufacturer (optional)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={uploadSku}
                  onChange={(e) => setUploadSku(e.target.value)}
                  placeholder="Product SKU (optional)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={uploadModel}
                  onChange={(e) => setUploadModel(e.target.value)}
                  placeholder="Model (optional)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={uploadVersion}
                  onChange={(e) => setUploadVersion(e.target.value)}
                  placeholder="Version (e.g. 1.0)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
                <input
                  type="url"
                  value={uploadSourceUrl}
                  onChange={(e) => setUploadSourceUrl(e.target.value)}
                  placeholder="Manufacturer URL (optional)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={uploadBranchScope}
                  onChange={(e) => setUploadBranchScope(e.target.value)}
                  placeholder="Branch IDs (comma-sep)"
                  className="rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".pdf,.txt,.md,.markdown,.html,.htm"
                  onChange={handleSelectKnowledgeFile}
                  className="text-xs text-slate-600"
                />
                {uploadFilename && (
                  <span className="text-xs text-emerald-700">Selected: {uploadFilename}</span>
                )}
              </div>
              {!uploadFileBase64 && (
                <textarea
                  rows={3}
                  value={uploadTextContent}
                  onChange={(e) => setUploadTextContent(e.target.value)}
                  placeholder="Or paste datasheet / manual text directly…"
                  className="w-full rounded-md border border-[#b0c6e3] px-3 py-2 text-xs"
                />
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUploadForm(false)}
                  className="rounded-lg border border-[#bfd1ea] bg-[#e6eef8] px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-blue-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    uploadingDoc ||
                    !uploadTitle.trim() ||
                    (!uploadFileBase64 && !uploadTextContent.trim())
                  }
                  className="rounded-md bg-[#2563eb] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1d4ed8] disabled:opacity-50"
                >
                  {uploadingDoc ? 'Indexing…' : 'Index document'}
                </button>
              </div>
              </div>
            </form>
          )}

          {/* Clean full-width documents list */}
          <div className="amu-section-band overflow-hidden rounded-xl">
            <div className="flex items-center justify-between border-b border-[#a7dad4] bg-[#dcf3ef] px-5 py-3">
              <h2 className="text-sm font-bold text-[#085c56]">
                Indexed documents
              </h2>
              <button
                type="button"
                onClick={() => void fetchKnowledgeBase()}
                className="inline-flex items-center gap-1 rounded-md border border-[#8ed0c8] bg-[#eefaf8] px-2.5 py-1 text-xs font-semibold text-[#085c56] transition-colors hover:bg-[#f7fafe]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            {authorizedDocuments.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-slate-500">
                No knowledge documents available for your account.
              </p>
            ) : (
              <div className="divide-y divide-[#cad9ee]">
                {documentPage.pageItems.map((doc) => (
                  <div key={doc.id} className="px-5 py-3.5 space-y-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <BookOpen className="h-4 w-4 shrink-0 text-[#2563eb]" />
                        <span className="truncate text-sm font-medium text-[#0f2544]">
                          {doc.title}
                        </span>
                      </div>
                      {canManageKb && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={reprocessingDocId === doc.id}
                            onClick={() => void handleReprocessDoc(doc.id)}
                            className="rounded-md px-2 py-1 text-xs text-slate-600 transition-colors hover:bg-[#dce8f8] hover:text-[#0f2544] disabled:opacity-50"
                          >
                            {reprocessingDocId === doc.id ? 'Reprocessing…' : 'Reprocess'}
                          </button>
                          {!doc.isBuiltIn && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteDoc(doc.id)}
                              className="rounded-md p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                              aria-label={`Delete ${doc.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-6 text-xs text-slate-500">
                      <span>{doc.category}</span>
                      {doc.productSku && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-600">{doc.productSku}</span>
                        </>
                      )}
                      {doc.model && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{doc.model}</span>
                        </>
                      )}
                      {doc.version && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>v{doc.version}</span>
                        </>
                      )}
                      {doc.pageCount !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{doc.pageCount}p</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          doc.status === 'failed'
                            ? 'text-red-600'
                            : doc.status === 'outdated'
                              ? 'text-amber-700'
                              : doc.status === 'pending'
                                ? 'text-[#2563eb]'
                                : 'text-emerald-700'
                        }
                      >
                        {doc.status ?? 'indexed'}
                      </span>
                    </div>

                    {doc.errorMessage && (
                      <p className="pl-6 text-xs text-red-600">{doc.errorMessage}</p>
                    )}

                    {doc.contentText && (
                      <p className="line-clamp-2 pl-6 text-xs leading-relaxed text-slate-500">
                        {doc.contentText}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {authorizedDocuments.length > 0 && (
              <div className="border-t border-[#cad9ee] px-5 py-2.5">
                <PaginationControls
                  page={documentPage.page}
                  pageCount={documentPage.pageCount}
                  pageSize={documentPage.pageSize}
                  totalItems={documentPage.totalItems}
                  onPageChange={documentPage.setPage}
                  label="documents"
                />
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            <span>
              Document visibility follows your role and branch scope. Passages are passive reference only.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
