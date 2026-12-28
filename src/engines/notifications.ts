import type {
  AgentKey,
  Asset,
  AuthContext,
  Customer,
  CustomerInteractionRecord,
  DiscoveredOpportunityRecord,
  InventoryItem,
  KnowledgeDoc,
  Product,
  Quotation,
  SavedOpportunityRecord,
  TenderOpportunityRecord,
  WorkspaceNotification,
} from '../types/enterprise.ts';

export interface NotificationComputationInput {
  authContext: AuthContext;
  products: Product[];
  inventory: InventoryItem[];
  customers: Customer[];
  assets: Asset[];
  quotations: Quotation[];
  branches: Array<{ id: string; name: string }>;
  knowledgeDocs: KnowledgeDoc[];
  tenders?: TenderOpportunityRecord[];
  savedOpportunities?: SavedOpportunityRecord[];
  discoveredOpportunities?: DiscoveredOpportunityRecord[];
  interactions?: CustomerInteractionRecord[];
  referenceDate?: string;
}

function cleanBranchName(id: string, map: Map<string, string>): string {
  const raw =
    map.get(id) ??
    id.replace(/^branch_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  return raw.replace(/^AMU Demo\s*[—–-]\s*/i, '');
}

function daysBetween(fromIso: string | undefined, refDate: Date): number | null {
  if (!fromIso) return null;
  const parsed = new Date(fromIso);
  if (Number.isNaN(parsed.getTime())) return null;
  return Math.round((parsed.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24));
}

function canSeeAgent(authContext: AuthContext, agent: AgentKey): boolean {
  if (!Array.isArray(authContext.allowedAgents)) return true;
  return authContext.allowedAgents.includes(agent);
}

/**
 * Computes actionable, role- and branch-scoped proactive alerts so users get a
 * timely heads-up on low stock, quiet customers, warranty expiries, quotes
 * needing approval, unreviewed RFP requirements, and approaching tender deadlines.
 */
export function computeWorkspaceNotifications(
  input: NotificationComputationInput,
): WorkspaceNotification[] {
  const { authContext } = input;
  const perms = authContext.permissions;
  const refDate = input.referenceDate ? new Date(input.referenceDate) : new Date();
  const safeRefDate = Number.isNaN(refDate.getTime()) ? new Date() : refDate;
  const nowIso = safeRefDate.toISOString();

  const branchMap = new Map(input.branches.map((b) => [b.id, b.name]));
  const productById = new Map(input.products.map((p) => [p.id, p]));
  const notifications: WorkspaceNotification[] = [];

  // 1. Low stock & critical stockout alerts
  if (
    canSeeAgent(authContext, 'inventory') &&
    (perms.manageInventory || perms.approvePurchaseOrders || perms.createQuotations || perms.approveQuotations)
  ) {
    for (const inv of input.inventory) {
      const net = Math.max(0, (inv.availableQty ?? 0) - (inv.committedQty ?? 0));
      const reorderPoint = inv.reorderPoint ?? 0;
      const safetyStock = inv.safetyStock ?? 0;
      const prod = productById.get(inv.productId);
      const name = prod?.name || inv.sku;
      const branchName = cleanBranchName(inv.branchId, branchMap);
      const daysLeft =
        typeof inv.avgDailyDemand === 'number' && inv.avgDailyDemand > 0
          ? Math.round(net / inv.avgDailyDemand)
          : null;

      if (net <= 0 || (safetyStock > 0 && net <= safetyStock) || (daysLeft !== null && daysLeft <= 5)) {
        notifications.push({
          id: `notif_stock_crit_${inv.id}`,
          severity: 'critical',
          category: 'stock',
          title: `Critical stock: ${name}`,
          summary: `${net} left at ${branchName}${daysLeft !== null ? ` (~${Math.max(0, daysLeft)} day${daysLeft === 1 ? '' : 's'} left)` : ''}${inv.onOrderQty > 0 ? ` · ${inv.onOrderQty} on order` : ''}.`,
          destination: 'inventory-health',
          entityId: inv.id,
          branchId: inv.branchId,
          createdAt: nowIso,
        });
      } else if (reorderPoint > 0 && net <= reorderPoint) {
        notifications.push({
          id: `notif_stock_low_${inv.id}`,
          severity: 'warning',
          category: 'stock',
          title: `Low stock: ${name}`,
          summary: `${net} available at ${branchName} (reorder level is ${reorderPoint}${daysLeft !== null ? `, ~${daysLeft} days left` : ''}).`,
          destination: 'inventory-health',
          entityId: inv.id,
          branchId: inv.branchId,
          createdAt: nowIso,
        });
      }
    }
  }

  // 2. Quiet / at-risk customers needing check-in
  if (canSeeAgent(authContext, 'customer') && perms.viewCustomerPii) {
    for (const c of input.customers) {
      if (c.retentionTier !== 'At-Risk' && c.retentionTier !== 'Inactive') continue;
      const branchName = cleanBranchName(c.branchId, branchMap);
      notifications.push({
        id: `notif_cust_${c.id}`,
        severity: c.retentionTier === 'Inactive' ? 'warning' : 'info',
        category: 'customer',
        title: `Customer follow-up: ${c.name}`,
        summary:
          c.retentionTier === 'Inactive'
            ? `No recent orders at ${branchName}. Last order: ${c.lastPurchaseDate || 'none recorded'}.`
            : `Ordering less often at ${branchName}. Last order: ${c.lastPurchaseDate || 'none recorded'}.`,
        destination: 'customer-retention',
        entityId: c.id,
        branchId: c.branchId,
        createdAt: nowIso,
      });
    }
  }

  // 3. Hardware warranties expiring soon or already expired
  if (canSeeAgent(authContext, 'assets') && perms.manageAssetsAndService) {
    for (const asset of input.assets) {
      const days = daysBetween(asset.warrantyExpiry, safeRefDate);
      if (days === null || days > 90) continue;
      notifications.push({
        id: `notif_warranty_${asset.id}`,
        severity: days <= 30 ? 'warning' : 'info',
        category: 'warranty',
        title:
          days < 0
            ? `Warranty expired: ${asset.model}`
            : `Warranty expiring soon: ${asset.model}`,
        summary: `${asset.customerName} (${asset.serialNumber}) — ${
          days < 0
            ? `expired ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`
            : `expires in ${days} day${days === 1 ? '' : 's'}`
        }.`,
        destination: 'warranty-lifecycle',
        entityId: asset.id,
        branchId: asset.branchId,
        createdAt: nowIso,
      });
    }
  }

  // 4. Open quotations waiting for approval
  if (canSeeAgent(authContext, 'sales') && (perms.approveQuotations || perms.createQuotations)) {
    for (const q of input.quotations) {
      if (q.status !== 'Pending Approval') continue;
      notifications.push({
        id: `notif_quote_${q.id}`,
        severity: perms.approveQuotations ? 'warning' : 'info',
        category: 'quotation',
        title: `Quote waiting for approval: ${q.quoteNumber}`,
        summary: `${q.customerName} (${cleanBranchName(q.branchId, branchMap)})${
          perms.viewCostsAndMargins ? ` · $${Number(q.totalAmount || 0).toLocaleString()}` : ''
        }.`,
        destination: 'sales-quotations',
        entityId: q.id,
        branchId: q.branchId,
        createdAt: nowIso,
      });
    }
  }

  // 5. Unreviewed extracted RFP/customer requirements
  for (const doc of input.knowledgeDocs) {
    const pendingReqs = (doc.extractedRequirements ?? []).filter(
      (r) => r.reviewStatus === 'pending-review',
    );
    if (pendingReqs.length === 0) continue;
    notifications.push({
      id: `notif_req_${doc.id}`,
      severity: 'info',
      category: 'requirement',
      title: `Requirements ready to review: ${doc.title}`,
      summary: `${pendingReqs.length} extracted requirement(s) need human review before compliance matching.`,
      destination: 'knowledge',
      entityId: doc.id,
      createdAt: doc.updatedAt || nowIso,
    });
  }

  // 6. Approaching tender deadlines (legacy optional input)
  if (canSeeAgent(authContext, 'sales') && input.tenders) {
    for (const tender of input.tenders) {
      const days = daysBetween(tender.deadline, safeRefDate);
      if (days === null || days < 0 || days > 21) continue;
      if (tender.internalStatus === 'No-Bid' || tender.internalStatus === 'Submitted Externally') {
        continue;
      }
      notifications.push({
        id: `notif_tender_${tender.id}`,
        severity: days <= 7 ? 'critical' : 'warning',
        category: 'tender',
        title: `Tender deadline in ${days} day${days === 1 ? '' : 's'}: ${tender.tenderRef}`,
        summary: `${tender.title} — ${tender.procuringOrganization}.`,
        destination: 'sales-opportunities',
        entityId: tender.id,
        branchId: tender.branchId,
        createdAt: nowIso,
      });
    }
  }

  // 7. Saved external opportunities: approaching deadlines, follow-ups & pending evaluations
  if (canSeeAgent(authContext, 'sales') && input.savedOpportunities) {
    for (const opp of input.savedOpportunities) {
      if (['Won', 'Lost', 'Not Suitable', 'Expired'].includes(opp.internalStatus)) continue;

      const deadlineDays = daysBetween(opp.deadline, safeRefDate);
      if (deadlineDays !== null && deadlineDays >= 0 && deadlineDays <= 14) {
        notifications.push({
          id: `notif_opp_deadline_${opp.id}`,
          severity: deadlineDays <= 5 ? 'critical' : 'warning',
          category: 'opportunity',
          title: `Opportunity deadline in ${deadlineDays} day${deadlineDays === 1 ? '' : 's'}: ${opp.title.slice(0, 56)}`,
          summary: `${opp.procuringOrganization} · Internal status: ${opp.internalStatus}${opp.isDemoFixture ? ' (Demo)' : ''}.`,
          destination: 'sales-opportunities',
          entityId: opp.id,
          branchId: opp.branchId,
          createdAt: nowIso,
        });
      }

      const followUpDays = daysBetween(opp.followUpDate, safeRefDate);
      if (followUpDays !== null && followUpDays <= 3) {
        notifications.push({
          id: `notif_opp_followup_${opp.id}`,
          severity: followUpDays < 0 ? 'warning' : 'info',
          category: 'opportunity',
          title:
            followUpDays < 0
              ? `Overdue opportunity follow-up: ${opp.title.slice(0, 48)}`
              : `Opportunity follow-up due: ${opp.title.slice(0, 48)}`,
          summary: `${opp.procuringOrganization}${opp.assignedOwnerName ? ` · Owner: ${opp.assignedOwnerName}` : ''}.`,
          destination: 'sales-opportunities',
          entityId: opp.id,
          branchId: opp.branchId,
          createdAt: nowIso,
        });
      } else if (opp.internalStatus === 'New' || opp.internalStatus === 'Under Evaluation') {
        notifications.push({
          id: `notif_opp_eval_${opp.id}`,
          severity: 'info',
          category: 'opportunity',
          title: `Opportunity evaluation task: ${opp.title.slice(0, 48)}`,
          summary: `${opp.procuringOrganization} · Status: ${opp.internalStatus} (internal tracking).`,
          destination: 'sales-opportunities',
          entityId: opp.id,
          branchId: opp.branchId,
          createdAt: opp.updatedAt || nowIso,
        });
      }
    }
  }

  // 8. Newly discovered matching external opportunities
  if (canSeeAgent(authContext, 'sales') && input.discoveredOpportunities) {
    for (const disc of input.discoveredOpportunities.slice(0, 3)) {
      notifications.push({
        id: `notif_opp_new_${disc.id}`,
        severity: 'info',
        category: 'opportunity',
        title: `${disc.isDemoFixture ? 'Sample' : 'New'} opportunity discovered: ${disc.title.slice(0, 52)}`,
        summary: `${disc.procuringOrganization} · ${disc.category}${disc.deadline ? ` · Due ${disc.deadline}` : ''}.`,
        destination: 'sales-opportunities',
        entityId: disc.id,
        createdAt: disc.discoveredAt || nowIso,
      });
    }
  }

  // 9. Customer & lead notes with follow-up reminder dates
  if (canSeeAgent(authContext, 'customer') && perms.viewCustomerPii && input.interactions) {
    const customerNameById = new Map(input.customers.map((c) => [c.id, c.name]));
    for (const note of input.interactions) {
      if (note.followUpCompleted) continue;
      if (!note.followUpDueDate) continue;
      const days = daysBetween(note.followUpDueDate, safeRefDate);
      if (days === null || days > 30) continue;
      const who = note.customerId ? customerNameById.get(note.customerId) : undefined;
      const whenText =
        days < 0
          ? `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`
          : days === 0
            ? 'Due today'
            : `Due in ${days} day${days === 1 ? '' : 's'}`;
      notifications.push({
        id: `notif_note_${note.id}`,
        severity: days < 0 ? 'warning' : 'info',
        category: 'customer',
        title: `Note reminder: ${note.title.slice(0, 56)}`,
        summary: `${whenText} (${note.followUpDueDate})${who ? ` · ${who}` : ''}.`,
        destination: note.intakeId ? 'customers-intake' : 'customers-directory',
        entityId: note.customerId || note.intakeId || note.id,
        branchId: note.branchId,
        createdAt: note.updatedAt || note.createdAt || nowIso,
      });
    }
  }

  const severityOrder: Record<WorkspaceNotification['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  return notifications.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}
