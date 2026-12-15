import React, { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, FilePlus2, MessageSquarePlus, Send, ShieldCheck } from 'lucide-react';
import { auth, authFetch } from '../lib/firebase.ts';
import {
  appendAiConversationMessage,
  loadConversationMessages,
  loadUserConversations,
  makeId,
  saveImmutableDoc,
  type WorkspaceDataset,
  writeAuditLog,
} from '../services/enterpriseData.ts';
import {
  EnterpriseRole,
  ROLE_PERMISSIONS,
  type AiConversation,
  type AiMessage,
  type KnowledgeDoc,
  type PendingAiProposal,
} from '../types/enterprise.ts';

interface Props {
  data: WorkspaceDataset;
  role: EnterpriseRole;
  initialPrompt?: string;
  onClearInitialPrompt: () => void;
  onRefreshData: () => Promise<void>;
}

const SCENARIO_PROMPTS = [
  'Which products are at risk of stockout and should be reordered this week?',
  'Recommend a multifunction printer with duplex and network support for a bank branch handling 10,000 pages monthly.',
  'Prepare a quotation draft for Commercial Bank of Ethiopia for 5 WorkStream MFP 5200dtn, 2 DocuScan 900, and 10 WorkStream 89X toners.',
  'Which customers are due for consumables replenishment or marked At-Risk?',
  'Show all devices installed at Addis Tech University and identify hardware refresh opportunities.',
];

export const AiAssistantView: React.FC<Props> = ({
  data,
  role,
  initialPrompt,
  onClearInitialPrompt,
  onRefreshData,
}) => {
  const [activeTab, setActiveTab] = useState<'assistant' | 'knowledge'>('assistant');
  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>(() => makeId('conv'));
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [proposals, setProposals] = useState<PendingAiProposal[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');

  // Knowledge Doc state
  const [kbTitle, setKbTitle] = useState('');
  const [kbCategory, setKbCategory] = useState<KnowledgeDoc['category']>('Product Manual');
  const [kbContent, setKbContent] = useState('');
  const [savingKb, setSavingKb] = useState(false);

  const perms = ROLE_PERMISSIONS[role];
  const uid = auth.currentUser?.uid || '';

  useEffect(() => {
    if (!uid) return;
    void loadUserConversations(uid)
      .then((list) => setConversations(list))
      .catch(() => {});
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
    setMessages(msgs);
  }

  function startNewConversation() {
    setActiveConvId(makeId('conv'));
    setMessages([]);
    setProposals([]);
    setError('');
  }

  async function handleSend(promptOverride?: string) {
    const promptText = (promptOverride ?? input).trim();
    if (!promptText || sending) return;

    setSending(true);
    setError('');
    setActionMsg('');
    if (!promptOverride) setInput('');

    const userMsg: AiMessage = {
      id: makeId('msg'),
      ownerUid: uid,
      role: 'user',
      content: promptText,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);

    try {
      const title = messages.length === 0 ? promptText.slice(0, 60) : (conversations.find((c) => c.id === activeConvId)?.title || promptText.slice(0, 60));

      await appendAiConversationMessage({
        convId: activeConvId,
        title,
        moduleContext: 'unified',
        message: { role: 'user', content: promptText },
      });

      const res = await authFetch('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          prompt: promptText,
          history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
          snapshot: { role, ...data },
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'AI Assistant error.');

      const assistantMsg: AiMessage = {
        id: makeId('msg'),
        ownerUid: uid,
        role: 'assistant',
        content: json.reply,
        toolCalls: json.toolCalls ?? [],
        citations: json.citations ?? [],
      };
      setMessages([...nextHistory, assistantMsg]);
      if (Array.isArray(json.pendingProposals) && json.pendingProposals.length > 0) {
        setProposals((prev) => [...prev, ...json.pendingProposals]);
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

      const refreshedConvs = await loadUserConversations(uid);
      setConversations(refreshedConvs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Gateway.');
    } finally {
      setSending(false);
    }
  }

  async function handleApproveProposal(proposal: PendingAiProposal, index: number) {
    setError('');
    setActionMsg('');
    try {
      if (proposal.proposalType === 'quotation_draft') {
        const p = proposal.payload as Record<string, unknown>;
        const id = makeId('qt');
        const quoteNumber = `QT-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
        const status = p.requiresApproval ? 'Pending Approval' : 'Draft';
        const { saveDocumentWithTimestamps } = await import('../services/enterpriseData.ts');
        await saveDocumentWithTimestamps(
          'quotations',
          id,
          {
            id,
            quoteNumber,
            version: 1,
            customerId: p.customerId,
            customerName: p.customerName,
            branchId: p.branchId,
            status,
            items: p.items,
            subtotal: p.subtotal,
            discountPct: p.discountPct,
            taxAmount: p.taxAmount,
            deliveryFee: 0,
            totalAmount: p.totalAmount,
            paymentTerms: 'Net 30 Corporate',
            notes: 'Created from AI Sales Copilot draft after human review.',
            createdByUid: uid,
          },
          true,
        );
        await writeAuditLog({
          actorRole: role,
          action: 'CREATE_QUOTATION_FROM_AI_DRAFT',
          entityType: 'Quotation',
          entityId: id,
          summary: `Saved ${quoteNumber} (${status}) for ${String(p.customerName)}.`,
        });
        setActionMsg(`Saved ${quoteNumber} (${status}) to Sales & Quotations.`);
      } else if (proposal.proposalType === 'purchase_order') {
        const p = proposal.payload as Record<string, unknown>;
        const id = makeId('po');
        const poNumber = `PO-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`;
        const { saveDocumentWithTimestamps } = await import('../services/enterpriseData.ts');
        await saveDocumentWithTimestamps(
          'purchaseOrders',
          id,
          {
            id,
            poNumber,
            productId: p.productId,
            sku: p.sku,
            productName: p.productName,
            branchId: p.branchId,
            supplierName: p.supplierName,
            quantity: p.quantity,
            unitCost: p.unitCost,
            totalCost: p.totalCost,
            status: 'Pending Approval',
            rationale: p.rationale,
            requestedByUid: uid,
          },
          true,
        );
        await writeAuditLog({
          actorRole: role,
          action: 'CREATE_PO_FROM_AI_PROPOSAL',
          entityType: 'PurchaseOrder',
          entityId: id,
          summary: `Submitted ${poNumber} for ${String(p.quantity)} x ${String(p.sku)}.`,
        });
        setActionMsg(`Submitted ${poNumber} to Inventory & Procurement queue.`);
      }
      setProposals((prev) => prev.filter((_, i) => i !== index));
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to commit proposal.');
    }
  }

  async function handleAddKnowledgeDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!kbTitle.trim() || !kbContent.trim()) return;
    setSavingKb(true);
    setError('');
    try {
      const id = makeId('kb');
      await saveImmutableDoc('knowledgeDocs', id, {
        id,
        title: kbTitle.trim(),
        category: kbCategory,
        contentText: kbContent.trim(),
        uploadedByUid: uid,
      });
      await writeAuditLog({
        actorRole: role,
        action: 'ADD_KNOWLEDGE_DOCUMENT',
        entityType: 'KnowledgeDoc',
        entityId: id,
        summary: `Indexed RAG document "${kbTitle.trim()}" (${kbCategory}).`,
      });
      setKbTitle('');
      setKbContent('');
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to index document.');
    } finally {
      setSavingKb(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            AI Business Intelligence &amp; Knowledge Copilot
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Tool-grounded assistant connected across inventory, sales, retention, and asset telemetry with strict human approval gates.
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
      {actionMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg}</span>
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
              <span>RBAC Active ({role}). Cost fields &amp; approvals are permission-gated.</span>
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
                    Ask any cross-module operational question
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    The AI gateway executes verified read-only tools across inventory, forecasting, sales catalog, customer retention, and hardware assets before responding.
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

              {/* Human-in-the-loop Proposals */}
              {proposals.map((prop, idx) => (
                <div
                  key={idx}
                  className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                >
                  <div>
                    <div className="text-xs font-semibold text-amber-800">
                      Human Approval Required · {prop.proposalType === 'quotation_draft' ? 'Quotation Draft' : 'Purchase Order Proposal'}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{prop.title}</div>
                    <div className="text-xs text-slate-600 mt-0.5">{prop.summary}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleApproveProposal(prop, idx)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
                    >
                      Save &amp; Route for Approval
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
                placeholder="Ask about stockouts, demand forecasts, product comparisons, quotations, toner replenishment, or warranties..."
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
            <h2 className="text-base font-semibold text-slate-900">Indexed Business Knowledge Documents</h2>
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

          <form onSubmit={handleAddKnowledgeDoc} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 self-start">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <FilePlus2 className="w-4 h-4 text-blue-700" />
              Index Policy or Manual
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Document Title</label>
              <input
                type="text"
                required
                value={kbTitle}
                onChange={(e) => setKbTitle(e.target.value)}
                placeholder="e.g., Canon MFP-8500 Maintenance SOP"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={kbCategory}
                onChange={(e) => setKbCategory(e.target.value as KnowledgeDoc['category'])}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              >
                <option value="Product Manual">Product Manual</option>
                <option value="Warranty Policy">Warranty Policy</option>
                <option value="Pricing Policy">Pricing Policy</option>
                <option value="Service SOP">Service SOP</option>
                <option value="Sales Playbook">Sales Playbook</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Content Excerpt / Specification</label>
              <textarea
                required
                rows={5}
                value={kbContent}
                onChange={(e) => setKbContent(e.target.value)}
                placeholder="Paste verified policy rules, SLA terms, or technical documentation..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={savingKb || (!perms.manageInventory && !perms.manageUsersAndIntegrations && !perms.approveQuotations)}
              className="w-full px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {savingKb ? 'Indexing...' : 'Add to RAG Knowledge Base'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
