import React, { useEffect, useState } from 'react';
import { BookOpen, Copy, Download, Info, MessageSquarePlus, Send, ShieldCheck } from 'lucide-react';
import { apiRequestJson, auth } from '../lib/firebase.ts';
import {
  appendAiConversationMessage,
  loadConversationMessages,
  loadUserConversations,
  makeId,
  type WorkspaceDataset,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  type AiConversation,
  type AiMessage,
  type FilteredQuotation,
  type PendingAiProposal,
  type RolePermissions,
} from '../types/enterprise.ts';
import { exportQuotationPdf } from '../utils/exportReports.ts';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  permissions?: RolePermissions;
  branchFilter?: string;
  initialPrompt?: string;
  onClearInitialPrompt: () => void;
  onRefreshData: () => Promise<void>;
}

const SCENARIO_PROMPTS = [
  'Which products are at risk of stockout and should be reordered this week?',
  'Recommend a multifunction printer with duplex and network support for a bank branch handling 10,000 pages monthly.',
  'Prepare a quotation draft for Demo National Bank PLC for 5 WorkStream MFP 5200dtn, 2 DocuScan 900, and 10 WorkStream 89X toners.',
  'Which customers are due for consumables replenishment or marked At-Risk?',
  'Show all devices installed at Demo Tech Institute and identify hardware refresh opportunities.',
];

export const AiAssistantView: React.FC<Props> = ({
  data,
  role,
  branchFilter,
  initialPrompt,
  onClearInitialPrompt,
}) => {
  const [activeTab, setActiveTab] = useState<'assistant' | 'knowledge'>('assistant');
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>(() => makeId('conv'));
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [proposals, setProposals] = useState<PendingAiProposal[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [draftNotice, setDraftNotice] = useState('');

  const uid = auth.currentUser?.uid || '';

  useEffect(() => {
    let cancelled = false;
    setConversations([]);
    setMessages([]);
    setProposals([]);
    setActiveConvId(makeId('conv'));

    if (!uid) return;
    void loadUserConversations(uid)
      .then((list) => {
        if (!cancelled && auth.currentUser?.uid === uid) {
          setConversations(list);
        }
      })
      .catch(() => {});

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

  async function selectConversation(convId: string) {
    setActiveConvId(convId);
    setProposals([]);
    if (!uid) return;
    const msgs = await loadConversationMessages(convId, uid);
    if (auth.currentUser?.uid === uid) {
      setMessages(msgs);
    }
  }

  function startNewConversation() {
    setActiveConvId(makeId('conv'));
    setMessages([]);
    setProposals([]);
    setError('');
    setDraftNotice('');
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

      await appendAiConversationMessage({
        convId: activeConvId,
        title,
        moduleContext: 'unified',
        message: { role: 'user', content: promptText },
      });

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

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            AI Business Intelligence &amp; Knowledge Copilot
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Tool-grounded advisory assistant connected to server-filtered inventory, sales, retention, and asset telemetry.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setActiveTab('assistant')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'assistant' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Conversational Copilot
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('knowledge')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'knowledge' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            RAG Knowledge Base ({data.knowledgeDocs.length})
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
          {error}
        </div>
      )}
      {draftNotice && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">
          {draftNotice}
        </div>
      )}

      {activeTab === 'assistant' ? (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          {/* Session Memory Sidebar */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Your Private Sessions</span>
              <button
                type="button"
                onClick={startNewConversation}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                New
              </button>
            </div>
            <div className="space-y-1.5 max-h-96 overflow-y-auto">
              {conversations.length === 0 ? (
                <p className="text-xs text-slate-400">No saved conversations yet.</p>
              ) : (
                conversations.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => selectConversation(c.id)}
                    className={`w-full text-left px-3 py-2 rounded-md text-xs transition-colors truncate ${
                      c.id === activeConvId
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {c.title}
                  </button>
                ))
              )}
            </div>
            <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>
                RBAC Active ({role}). Advisory only — AI cannot commit records to Firestore or Odoo 18.
              </span>
            </div>
          </div>

          {/* Main Chat Panel */}
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[540px]">
            <div className="p-4 border-b border-slate-100 flex flex-wrap gap-2">
              {SCENARIO_PROMPTS.map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSend(q)}
                  disabled={sending}
                  className="text-left text-xs px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors truncate max-w-xs"
                >
                  {q}
                </button>
              ))}
            </div>

            <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[460px]">
              {messages.length === 0 && (
                <div className="py-12 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800">
                    Ask any cross-module AMU intelligence question
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    The AI gateway executes verified read-only tools across inventory, forecasting, catalog specifications, customer retention, and hardware assets before responding.
                  </p>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-3xl rounded-lg p-4 text-sm whitespace-pre-wrap leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 border border-slate-200 text-slate-800'
                    }`}
                  >
                    {msg.content}
                    {msg.role === 'assistant' && ((msg.toolCalls?.length ?? 0) > 0 || (msg.citations?.length ?? 0) > 0) && (
                      <div className="mt-3 pt-2 border-t border-slate-200 text-xs text-slate-500 space-y-1">
                        {msg.toolCalls && msg.toolCalls.length > 0 && (
                          <div className="font-mono">Tools queried: {msg.toolCalls.join(' · ')}</div>
                        )}
                        {msg.citations && msg.citations.length > 0 && (
                          <div>Policy/Manual Citations: {msg.citations.join(' · ')}</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {/* Advisory Draft Proposals (Draft Only — No Firestore or Odoo Write) */}
              {proposals.map((prop, idx) => (
                <div
                  key={idx}
                  className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                >
                  <div>
                    <div className="text-xs font-semibold text-amber-800">
                      Advisory Draft Only · {prop.proposalType === 'quotation_draft' ? 'Quotation Draft Proposal' : 'Recommendation'}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{prop.title}</div>
                    <div className="text-xs text-slate-600 mt-0.5">{prop.summary}</div>
                    <div className="text-[11px] text-amber-800 mt-1">
                      Not saved or submitted. Issue and approve official transactions in Odoo 18.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {prop.proposalType === 'quotation_draft' && (
                      <button
                        type="button"
                        onClick={() => handleExportDraftProposalPdf(prop)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Draft PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${prop.title}\n${prop.summary}`);
                        setDraftNotice('Copied advisory draft summary to clipboard.');
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </button>
                    <button
                      type="button"
                      onClick={() => setProposals((prev) => prev.filter((_, i) => i !== idx))}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSend();
              }}
              className="p-4 border-t border-slate-200 flex items-center gap-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about stockouts, demand forecasts, product comparisons, quotation drafts, or warranties..."
                className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                {sending ? 'Analyzing...' : 'Send'}
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              Indexed Policy &amp; Technical Knowledge Documents (Server-Loaded)
            </h2>
            {data.knowledgeDocs.length === 0 ? (
              <p className="text-sm text-slate-500">No knowledge documents indexed yet.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {data.knowledgeDocs.map((doc) => (
                  <div key={doc.id} className="py-4 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <BookOpen className="w-4 h-4 text-blue-700 shrink-0" />
                      <span className="text-sm font-semibold text-slate-900">{doc.title}</span>
                      <span className="text-xs text-slate-500">· {doc.category}</span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{doc.contentText}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 self-start text-xs text-slate-600">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Info className="w-4 h-4 text-blue-700 shrink-0" />
              Read-Only Knowledge Index
            </div>
            <p className="leading-relaxed">
              The AMU AI Copilot retrieves policies and manuals exclusively from the server-authorized <code className="font-mono">DomainDataSource</code>.
            </p>
            <p className="leading-relaxed">
              Direct browser-to-Firestore document uploads are disabled because Firestore role rules are not authoritative and backend document ingestion requires a dedicated server-authorized endpoint.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
