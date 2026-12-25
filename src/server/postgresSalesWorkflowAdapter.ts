import type pg from 'pg';
import type {
  AmuQuotationDraft,
  AmuQuotationDraftLine,
  CustomerIntakeRecord,
  CustomerInteractionRecord,
  RetentionPolicyConfig,
  SavedOpportunityRecord,
  SolutionComplianceAssessment,
} from '../types/enterprise.ts';
import { withTransaction } from './db/postgresPool.ts';
import {
  DEFAULT_RETENTION_POLICY,
  type ComplianceAssessmentRepository,
  type CustomerIntakeRepository,
  type CustomerInteractionRepository,
  type QuotationDraftRepository,
  type RetentionPolicyRepository,
  type SalesWorkflowPersistenceBundle,
  type SavedOpportunityRepository,
} from './salesWorkflowRepository.ts';

function toIso(v: Date | string | null | undefined): string | undefined {
  if (!v) return undefined;
  return v instanceof Date ? v.toISOString() : String(v);
}

function toDateStr(v: Date | string | null | undefined): string | undefined {
  if (!v) return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapIntake(row: Record<string, unknown>): CustomerIntakeRecord {
  return {
    id: String(row.id),
    companyName: String(row.company_name),
    segment: row.segment as CustomerIntakeRecord['segment'],
    branchId: String(row.branch_id),
    ...(row.contact_name ? { contactName: String(row.contact_name) } : {}),
    ...(row.contact_email ? { contactEmail: String(row.contact_email) } : {}),
    ...(row.contact_phone ? { contactPhone: String(row.contact_phone) } : {}),
    ...(row.city ? { city: String(row.city) } : {}),
    requirementsSummary: String(row.requirements_summary ?? ''),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    status: row.status as CustomerIntakeRecord['status'],
    officialOdooCustomerId: (row.official_odoo_customer_id as string | null) ?? null,
    ...(row.handoff_requested_at ? { handoffRequestedAt: toIso(row.handoff_requested_at as Date) } : {}),
    ...(row.handoff_requested_by_uid ? { handoffRequestedByUid: String(row.handoff_requested_by_uid) } : {}),
    handoffConfirmed: Boolean(row.handoff_confirmed),
    ...(row.handoff_status_message ? { handoffStatusMessage: String(row.handoff_status_message) } : {}),
    ...(row.duplicate_check_summary
      ? { duplicateCheckSummary: row.duplicate_check_summary as CustomerIntakeRecord['duplicateCheckSummary'] }
      : {}),
    ownerUid: String(row.owner_uid),
    createdByEmail: String(row.created_by_email),
    createdAt: toIso(row.created_at as Date) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at as Date) ?? new Date().toISOString(),
  };
}

function mapInteraction(row: Record<string, unknown>): CustomerInteractionRecord {
  return {
    id: String(row.id),
    branchId: String(row.branch_id),
    targetType: row.target_type as CustomerInteractionRecord['targetType'],
    ...(row.customer_id ? { customerId: String(row.customer_id) } : {}),
    ...(row.intake_id ? { intakeId: String(row.intake_id) } : {}),
    type: row.type as CustomerInteractionRecord['type'],
    title: String(row.title),
    content: String(row.content),
    ...(row.follow_up_due_date ? { followUpDueDate: toDateStr(row.follow_up_due_date as Date) } : {}),
    followUpCompleted: Boolean(row.follow_up_completed),
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : undefined,
    source: row.source as CustomerInteractionRecord['source'],
    createdByUid: String(row.created_by_uid),
    createdByEmail: String(row.created_by_email),
    createdAt: toIso(row.created_at as Date) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at as Date) ?? new Date().toISOString(),
  };
}

function mapOpportunity(row: Record<string, unknown>): SavedOpportunityRecord {
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    sourceName: String(row.source_name),
    sourceType: row.source_type as SavedOpportunityRecord['sourceType'],
    discoveryMode: row.discovery_mode as SavedOpportunityRecord['discoveryMode'],
    isDemoFixture: Boolean(row.is_demo_fixture),
    sourceUrl: String(row.source_url),
    originalLink: String(row.original_link),
    ...(row.reference_number ? { referenceNumber: String(row.reference_number) } : {}),
    title: String(row.title),
    procuringOrganization: String(row.procuring_organization),
    ...(row.country ? { country: String(row.country) } : {}),
    ...(row.region ? { region: String(row.region) } : {}),
    category: String(row.category),
    opportunityType: row.opportunity_type as SavedOpportunityRecord['opportunityType'],
    ...(row.publication_date ? { publicationDate: toDateStr(row.publication_date as Date) } : {}),
    ...(row.deadline ? { deadline: toDateStr(row.deadline as Date) } : {}),
    description: String(row.description),
    extractedRequirements: Array.isArray(row.extracted_requirements)
      ? (row.extracted_requirements as string[])
      : [],
    relevantProductMatches: Array.isArray(row.relevant_product_matches)
      ? (row.relevant_product_matches as SavedOpportunityRecord['relevantProductMatches'])
      : [],
    ...(row.ai_assessment
      ? { aiAssessment: row.ai_assessment as SavedOpportunityRecord['aiAssessment'] }
      : {}),
    ...(row.assigned_owner_uid ? { assignedOwnerUid: String(row.assigned_owner_uid) } : {}),
    ...(row.assigned_owner_name ? { assignedOwnerName: String(row.assigned_owner_name) } : {}),
    priority: row.priority as SavedOpportunityRecord['priority'],
    internalStatus: row.internal_status as SavedOpportunityRecord['internalStatus'],
    ...(row.follow_up_date ? { followUpDate: toDateStr(row.follow_up_date as Date) } : {}),
    ...(row.follow_up_notes ? { followUpNotes: String(row.follow_up_notes) } : {}),
    branchId: String(row.branch_id),
    createdByUid: String(row.created_by_uid),
    createdByEmail: String(row.created_by_email),
    createdAt: toIso(row.created_at as Date) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at as Date) ?? new Date().toISOString(),
    isInternalTrackingOnly: true,
  };
}

function mapAssessment(row: Record<string, unknown>): SolutionComplianceAssessment {
  return {
    id: String(row.id),
    solutionId: String(row.solution_id),
    solutionTitle: String(row.solution_title),
    ...(row.customer_name ? { customerName: String(row.customer_name) } : {}),
    ...(row.linked_customer_id ? { linkedCustomerId: String(row.linked_customer_id) } : {}),
    ...(row.linked_intake_id ? { linkedIntakeId: String(row.linked_intake_id) } : {}),
    ...(row.linked_opportunity_ref ? { linkedOpportunityRef: String(row.linked_opportunity_ref) } : {}),
    ...(row.branch_id ? { branchId: String(row.branch_id) } : {}),
    productIds: Array.isArray(row.product_ids) ? (row.product_ids as string[]) : [],
    productSkus: Array.isArray(row.product_skus) ? (row.product_skus as string[]) : [],
    overallStatus: row.overall_status as SolutionComplianceAssessment['overallStatus'],
    summary: String(row.summary),
    matrixRows: Array.isArray(row.matrix_rows)
      ? (row.matrix_rows as SolutionComplianceAssessment['matrixRows'])
      : [],
    compatibilitySummary: String(row.compatibility_summary ?? ''),
    missingComponents: Array.isArray(row.missing_components) ? (row.missing_components as string[]) : [],
    recommendedActions: Array.isArray(row.recommended_actions) ? (row.recommended_actions as string[]) : [],
    reviewStatus: row.review_status as SolutionComplianceAssessment['reviewStatus'],
    ...(row.reviewed_by_uid ? { reviewedByUid: String(row.reviewed_by_uid) } : {}),
    ...(row.reviewed_by_name ? { reviewedByName: String(row.reviewed_by_name) } : {}),
    ...(row.reviewer_notes ? { reviewerNotes: String(row.reviewer_notes) } : {}),
    ...(row.reviewed_at ? { reviewedAt: toIso(row.reviewed_at as Date) } : {}),
    evaluatedAt: toIso(row.evaluated_at as Date) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at as Date) ?? new Date().toISOString(),
  };
}

function mapDraftLine(row: Record<string, unknown>): AmuQuotationDraftLine {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    sku: String(row.sku),
    productName: String(row.product_name),
    ...(row.description ? { description: String(row.description) } : {}),
    quantity: Number(row.quantity),
    ...(row.uom_id ? { uomId: String(row.uom_id) } : {}),
    ...(row.uom_name ? { uomName: String(row.uom_name) } : {}),
    unitPrice: toNum(row.unit_price),
    ...(toNum(row.discount_pct) !== null ? { discountPct: toNum(row.discount_pct)! } : {}),
    ...(Array.isArray(row.tax_ids) ? { taxIds: (row.tax_ids as number[]).map(Number) } : {}),
    ...(row.tax_label ? { taxLabel: String(row.tax_label) } : {}),
    lineTotal: toNum(row.line_total),
    priceProvenance: row.price_provenance as AmuQuotationDraftLine['priceProvenance'],
    ...(row.stock_status ? { stockStatus: String(row.stock_status) } : {}),
    ...(toNum(row.net_available) !== null ? { netAvailable: toNum(row.net_available) } : {}),
    ...(row.compatibility_note ? { compatibilityNote: String(row.compatibility_note) } : {}),
    ...(toNum(row.unit_cost) !== null ? { unitCost: toNum(row.unit_cost)! } : {}),
  };
}

function mapDraft(row: Record<string, unknown>, lines: AmuQuotationDraftLine[]): AmuQuotationDraft {
  return {
    id: String(row.id),
    draftNumber: String(row.draft_number),
    title: String(row.title),
    branchId: String(row.branch_id),
    customerSource: row.customer_source as AmuQuotationDraft['customerSource'],
    ...(row.customer_id ? { customerId: String(row.customer_id) } : {}),
    ...(row.intake_id ? { intakeId: String(row.intake_id) } : {}),
    customerName: String(row.customer_name),
    status: row.status as AmuQuotationDraft['status'],
    officialOdooQuoteId: toNum(row.official_odoo_quote_id),
    officialOdooQuoteRef: (row.official_odoo_quote_ref as string | null) ?? null,
    officialOdooState: (row.official_odoo_state as string | null) ?? null,
    officialOdooSyncedAt: toIso(row.official_odoo_synced_at as Date) ?? null,
    officialOdooUntaxedAmount: toNum(row.official_odoo_untaxed_amount),
    officialOdooTaxAmount: toNum(row.official_odoo_tax_amount),
    officialOdooTotalAmount: toNum(row.official_odoo_total_amount),
    officialOdooCustomerId: (row.official_odoo_customer_id as string | null) ?? null,
    invoiceAddressId: (row.invoice_address_id as string | null) ?? null,
    invoiceAddressName: (row.invoice_address_name as string | null) ?? null,
    deliveryAddressId: (row.delivery_address_id as string | null) ?? null,
    deliveryAddressName: (row.delivery_address_name as string | null) ?? null,
    quotationDate: (row.quotation_date as string | null) ?? null,
    validityDate: (row.validity_date as string | null) ?? null,
    pricelistId: (row.pricelist_id as string | null) ?? null,
    pricelistName: (row.pricelist_name as string | null) ?? null,
    paymentTermId: (row.payment_term_id as string | null) ?? null,
    salespersonId: (row.salesperson_id as string | null) ?? null,
    salespersonName: (row.salesperson_name as string | null) ?? null,
    salesTeamId: (row.sales_team_id as string | null) ?? null,
    salesTeamName: (row.sales_team_name as string | null) ?? null,
    companyId: (row.company_id as string | null) ?? null,
    companyName: (row.company_name as string | null) ?? null,
    clientOrderRef: (row.client_order_ref as string | null) ?? null,
    ...(row.source_type ? { sourceType: row.source_type as AmuQuotationDraft['sourceType'] } : {}),
    ...(row.picking_policy ? { pickingPolicy: row.picking_policy as AmuQuotationDraft['pickingPolicy'] } : {}),
    ...(row.payment_method_type
      ? { paymentMethodType: row.payment_method_type as AmuQuotationDraft['paymentMethodType'] }
      : {}),
    idempotencyKey: (row.idempotency_key as string | null) ?? null,
    currency: String(row.currency || 'ETB'),
    provenanceLabel: String(row.provenance_label || ''),
    isSynthetic: Boolean(row.is_synthetic),
    paymentTerms: String(row.payment_terms || ''),
    discountPct: toNum(row.discount_pct) ?? 0,
    deliveryFee: toNum(row.delivery_fee) ?? 0,
    subtotal: toNum(row.subtotal),
    discountAmount: toNum(row.discount_amount),
    estimatedTaxAmount: toNum(row.estimated_tax_amount),
    estimatedTotal: toNum(row.estimated_total),
    pricingComplete: Boolean(row.pricing_complete),
    unavailablePriceCount: Number(row.unavailable_price_count) || 0,
    taxNote: String(row.tax_note || ''),
    ...(toNum(row.estimated_margin_pct) !== null ? { estimatedMarginPct: toNum(row.estimated_margin_pct)! } : {}),
    ...(toNum(row.estimated_gross_profit) !== null ? { estimatedGrossProfit: toNum(row.estimated_gross_profit)! } : {}),
    requirementsSnapshot: String(row.requirements_snapshot || ''),
    ...(row.compatibility_summary ? { compatibilitySummary: String(row.compatibility_summary) } : {}),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    approvedAt: toIso(row.approved_at as Date) ?? null,
    approvedByUid: (row.approved_by_uid as string | null) ?? null,
    approvalInvalidatedReason: (row.approval_invalidated_reason as string | null) ?? null,
    lines,
    handoffConfirmed: Boolean(row.handoff_confirmed),
    ...(row.handoff_requested_at ? { handoffRequestedAt: toIso(row.handoff_requested_at as Date) } : {}),
    ...(row.handoff_requested_by_uid ? { handoffRequestedByUid: String(row.handoff_requested_by_uid) } : {}),
    ...(row.handoff_status_message ? { handoffStatusMessage: String(row.handoff_status_message) } : {}),
    handoffLastError: (row.handoff_last_error as string | null) ?? null,
    ownerUid: String(row.owner_uid),
    createdByEmail: String(row.created_by_email),
    createdAt: toIso(row.created_at as Date) ?? new Date().toISOString(),
    updatedAt: toIso(row.updated_at as Date) ?? new Date().toISOString(),
  };
}

export class PostgresSalesWorkflowPersistence implements SalesWorkflowPersistenceBundle {
  readonly backend = 'postgres' as const;
  readonly durable = true;
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async nextDraftNumber(): Promise<string> {
    const res = await this.pool.query<{ n: string }>(
      "SELECT nextval('amu_draft_number_seq')::text AS n",
    );
    return `AMU-DRF-${res.rows[0].n}`;
  }

  readonly intakes: CustomerIntakeRepository = {
    listIntakes: async () => {
      const res = await this.pool.query('SELECT * FROM customer_intakes ORDER BY updated_at DESC');
      return res.rows.map(mapIntake);
    },
    getIntakeById: async (id) => {
      const res = await this.pool.query('SELECT * FROM customer_intakes WHERE id = $1', [id]);
      return res.rows[0] ? mapIntake(res.rows[0]) : null;
    },
    saveIntake: async (intake) => {
      const res = await this.pool.query(
        `INSERT INTO customer_intakes (
           id, company_name, segment, branch_id, contact_name, contact_email, contact_phone,
           city, requirements_summary, notes, status, official_odoo_customer_id,
           handoff_requested_at, handoff_requested_by_uid, handoff_confirmed,
           handoff_status_message, duplicate_check_summary, owner_uid, created_by_email,
           source_system, is_synthetic, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22,$23
         )
         ON CONFLICT (id) DO UPDATE SET
           company_name = EXCLUDED.company_name,
           segment = EXCLUDED.segment,
           branch_id = EXCLUDED.branch_id,
           contact_name = EXCLUDED.contact_name,
           contact_email = EXCLUDED.contact_email,
           contact_phone = EXCLUDED.contact_phone,
           city = EXCLUDED.city,
           requirements_summary = EXCLUDED.requirements_summary,
           notes = EXCLUDED.notes,
           status = EXCLUDED.status,
           official_odoo_customer_id = EXCLUDED.official_odoo_customer_id,
           handoff_requested_at = EXCLUDED.handoff_requested_at,
           handoff_requested_by_uid = EXCLUDED.handoff_requested_by_uid,
           handoff_confirmed = EXCLUDED.handoff_confirmed,
           handoff_status_message = EXCLUDED.handoff_status_message,
           duplicate_check_summary = EXCLUDED.duplicate_check_summary,
           updated_at = EXCLUDED.updated_at
         RETURNING *`,
        [
          intake.id,
          intake.companyName,
          intake.segment,
          intake.branchId,
          intake.contactName ?? null,
          intake.contactEmail ?? null,
          intake.contactPhone ?? null,
          intake.city ?? null,
          intake.requirementsSummary,
          intake.notes ?? null,
          intake.status,
          intake.officialOdooCustomerId ?? null,
          intake.handoffRequestedAt ?? null,
          intake.handoffRequestedByUid ?? null,
          Boolean(intake.handoffConfirmed),
          intake.handoffStatusMessage ?? null,
          intake.duplicateCheckSummary ? JSON.stringify(intake.duplicateCheckSummary) : null,
          intake.ownerUid,
          intake.createdByEmail,
          intake.ownerUid === 'synthetic_seed' ? 'synthetic-demo' : 'amu-user',
          intake.ownerUid === 'synthetic_seed',
          intake.createdAt || new Date().toISOString(),
          intake.updatedAt || new Date().toISOString(),
        ],
      );
      return mapIntake(res.rows[0]);
    },
    deleteIntake: async (id) => {
      const res = await this.pool.query('DELETE FROM customer_intakes WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    },
  };

  readonly interactions: CustomerInteractionRepository = {
    listInteractions: async (filter) => {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (filter?.customerId) {
        params.push(filter.customerId);
        conditions.push(`customer_id = $${params.length}`);
      }
      if (filter?.intakeId) {
        params.push(filter.intakeId);
        conditions.push(`intake_id = $${params.length}`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await this.pool.query(
        `SELECT * FROM customer_interactions ${whereClause} ORDER BY created_at DESC`,
        params,
      );
      return res.rows.map(mapInteraction);
    },
    getInteractionById: async (id) => {
      const res = await this.pool.query('SELECT * FROM customer_interactions WHERE id = $1', [id]);
      return res.rows[0] ? mapInteraction(res.rows[0]) : null;
    },
    saveInteraction: async (record) => {
      const res = await this.pool.query(
        `INSERT INTO customer_interactions (
           id, branch_id, target_type, customer_id, intake_id, type, title, content,
           follow_up_due_date, follow_up_completed, tags, source,
           created_by_uid, created_by_email, source_system, is_synthetic, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18
         )
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           content = EXCLUDED.content,
           follow_up_due_date = EXCLUDED.follow_up_due_date,
           follow_up_completed = EXCLUDED.follow_up_completed,
           tags = EXCLUDED.tags,
           updated_at = EXCLUDED.updated_at
         RETURNING *`,
        [
          record.id,
          record.branchId,
          record.targetType,
          record.customerId ?? null,
          record.intakeId ?? null,
          record.type,
          record.title,
          record.content,
          record.followUpDueDate ?? null,
          Boolean(record.followUpCompleted),
          record.tags ?? [],
          record.source,
          record.createdByUid,
          record.createdByEmail,
          record.createdByUid === 'synthetic_seed' ? 'synthetic-demo' : 'amu-user',
          record.createdByUid === 'synthetic_seed',
          record.createdAt || new Date().toISOString(),
          record.updatedAt || new Date().toISOString(),
        ],
      );
      return mapInteraction(res.rows[0]);
    },
    deleteInteraction: async (id) => {
      const res = await this.pool.query('DELETE FROM customer_interactions WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    },
  };

  readonly drafts: QuotationDraftRepository = {
    listDrafts: async () => {
      const draftRes = await this.pool.query(
        'SELECT * FROM quotation_drafts ORDER BY updated_at DESC',
      );
      if (draftRes.rows.length === 0) return [];
      const ids = draftRes.rows.map((r) => String(r.id));
      const linesRes = await this.pool.query(
        'SELECT * FROM quotation_draft_lines WHERE draft_id = ANY($1::text[]) ORDER BY sort_order ASC, id ASC',
        [ids],
      );
      const linesByDraft = new Map<string, AmuQuotationDraftLine[]>();
      for (const row of linesRes.rows) {
        const did = String(row.draft_id);
        const arr = linesByDraft.get(did) ?? [];
        arr.push(mapDraftLine(row));
        linesByDraft.set(did, arr);
      }
      return draftRes.rows.map((row) => mapDraft(row, linesByDraft.get(String(row.id)) ?? []));
    },
    getDraftById: async (id) => {
      const res = await this.pool.query('SELECT * FROM quotation_drafts WHERE id = $1', [id]);
      if (!res.rows[0]) return null;
      const linesRes = await this.pool.query(
        'SELECT * FROM quotation_draft_lines WHERE draft_id = $1 ORDER BY sort_order ASC, id ASC',
        [id],
      );
      return mapDraft(res.rows[0], linesRes.rows.map(mapDraftLine));
    },
    saveDraft: async (draft) => {
      return withTransaction(this.pool, async (client) => {
        const res = await client.query(
          `INSERT INTO quotation_drafts (
             id, draft_number, title, branch_id, customer_source, customer_id, intake_id,
             customer_name, status, official_odoo_quote_id, official_odoo_quote_ref,
             official_odoo_state, official_odoo_synced_at, official_odoo_untaxed_amount,
             official_odoo_tax_amount, official_odoo_total_amount, official_odoo_customer_id,
             invoice_address_id, invoice_address_name, delivery_address_id, delivery_address_name,
             quotation_date, validity_date, pricelist_id, pricelist_name, payment_term_id,
             salesperson_id, salesperson_name, sales_team_id, sales_team_name,
             company_id, company_name, client_order_ref, source_type, picking_policy,
             payment_method_type, idempotency_key, currency, provenance_label, is_synthetic,
             payment_terms, discount_pct, delivery_fee, subtotal, discount_amount,
             estimated_tax_amount, estimated_total, pricing_complete, unavailable_price_count,
             tax_note, estimated_margin_pct, estimated_gross_profit, requirements_snapshot,
             compatibility_summary, notes, approved_at, approved_by_uid,
             approval_invalidated_reason, handoff_confirmed, handoff_requested_at,
             handoff_requested_by_uid, handoff_status_message, handoff_last_error,
             owner_uid, created_by_email, created_at, updated_at
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
             $22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,
             $41,$42,$43,$44,$45,$46,$47,$48,$49,$50,$51,$52,$53,$54,$55,$56,$57,$58,$59,
             $60,$61,$62,$63,$64,$65,$66,$67
           )
           ON CONFLICT (id) DO UPDATE SET
             title = EXCLUDED.title,
             branch_id = EXCLUDED.branch_id,
             customer_source = EXCLUDED.customer_source,
             customer_id = EXCLUDED.customer_id,
             intake_id = EXCLUDED.intake_id,
             customer_name = EXCLUDED.customer_name,
             status = EXCLUDED.status,
             official_odoo_quote_id = EXCLUDED.official_odoo_quote_id,
             official_odoo_quote_ref = EXCLUDED.official_odoo_quote_ref,
             official_odoo_state = EXCLUDED.official_odoo_state,
             official_odoo_synced_at = EXCLUDED.official_odoo_synced_at,
             official_odoo_untaxed_amount = EXCLUDED.official_odoo_untaxed_amount,
             official_odoo_tax_amount = EXCLUDED.official_odoo_tax_amount,
             official_odoo_total_amount = EXCLUDED.official_odoo_total_amount,
             official_odoo_customer_id = EXCLUDED.official_odoo_customer_id,
             invoice_address_id = EXCLUDED.invoice_address_id,
             invoice_address_name = EXCLUDED.invoice_address_name,
             delivery_address_id = EXCLUDED.delivery_address_id,
             delivery_address_name = EXCLUDED.delivery_address_name,
             validity_date = EXCLUDED.validity_date,
             pricelist_id = EXCLUDED.pricelist_id,
             pricelist_name = EXCLUDED.pricelist_name,
             payment_term_id = EXCLUDED.payment_term_id,
             currency = EXCLUDED.currency,
             payment_terms = EXCLUDED.payment_terms,
             discount_pct = EXCLUDED.discount_pct,
             delivery_fee = EXCLUDED.delivery_fee,
             subtotal = EXCLUDED.subtotal,
             discount_amount = EXCLUDED.discount_amount,
             estimated_tax_amount = EXCLUDED.estimated_tax_amount,
             estimated_total = EXCLUDED.estimated_total,
             pricing_complete = EXCLUDED.pricing_complete,
             unavailable_price_count = EXCLUDED.unavailable_price_count,
             tax_note = EXCLUDED.tax_note,
             estimated_margin_pct = EXCLUDED.estimated_margin_pct,
             estimated_gross_profit = EXCLUDED.estimated_gross_profit,
             requirements_snapshot = EXCLUDED.requirements_snapshot,
             compatibility_summary = EXCLUDED.compatibility_summary,
             notes = EXCLUDED.notes,
             approved_at = EXCLUDED.approved_at,
             approved_by_uid = EXCLUDED.approved_by_uid,
             approval_invalidated_reason = EXCLUDED.approval_invalidated_reason,
             handoff_confirmed = EXCLUDED.handoff_confirmed,
             handoff_requested_at = EXCLUDED.handoff_requested_at,
             handoff_requested_by_uid = EXCLUDED.handoff_requested_by_uid,
             handoff_status_message = EXCLUDED.handoff_status_message,
             handoff_last_error = EXCLUDED.handoff_last_error,
             updated_at = EXCLUDED.updated_at
           RETURNING *`,
          [
            draft.id,
            draft.draftNumber,
            draft.title,
            draft.branchId,
            draft.customerSource,
            draft.customerId ?? null,
            draft.intakeId ?? null,
            draft.customerName,
            draft.status,
            draft.officialOdooQuoteId ?? null,
            draft.officialOdooQuoteRef ?? null,
            draft.officialOdooState ?? null,
            draft.officialOdooSyncedAt ?? null,
            draft.officialOdooUntaxedAmount ?? null,
            draft.officialOdooTaxAmount ?? null,
            draft.officialOdooTotalAmount ?? null,
            draft.officialOdooCustomerId ?? null,
            draft.invoiceAddressId ?? null,
            draft.invoiceAddressName ?? null,
            draft.deliveryAddressId ?? null,
            draft.deliveryAddressName ?? null,
            draft.quotationDate ?? null,
            draft.validityDate ?? null,
            draft.pricelistId ?? null,
            draft.pricelistName ?? null,
            draft.paymentTermId ?? null,
            draft.salespersonId ?? null,
            draft.salespersonName ?? null,
            draft.salesTeamId ?? null,
            draft.salesTeamName ?? null,
            draft.companyId ?? null,
            draft.companyName ?? null,
            draft.clientOrderRef ?? null,
            draft.sourceType ?? null,
            draft.pickingPolicy ?? null,
            draft.paymentMethodType ?? null,
            draft.idempotencyKey ?? null,
            draft.currency,
            draft.provenanceLabel,
            Boolean(draft.isSynthetic),
            draft.paymentTerms,
            draft.discountPct,
            draft.deliveryFee,
            draft.subtotal,
            draft.discountAmount,
            draft.estimatedTaxAmount ?? null,
            draft.estimatedTotal,
            Boolean(draft.pricingComplete),
            draft.unavailablePriceCount,
            draft.taxNote,
            draft.estimatedMarginPct ?? null,
            draft.estimatedGrossProfit ?? null,
            draft.requirementsSnapshot,
            draft.compatibilitySummary ?? null,
            draft.notes ?? null,
            draft.approvedAt ?? null,
            draft.approvedByUid ?? null,
            draft.approvalInvalidatedReason ?? null,
            Boolean(draft.handoffConfirmed),
            draft.handoffRequestedAt ?? null,
            draft.handoffRequestedByUid ?? null,
            draft.handoffStatusMessage ?? null,
            draft.handoffLastError ?? null,
            draft.ownerUid,
            draft.createdByEmail,
            draft.createdAt || new Date().toISOString(),
            draft.updatedAt || new Date().toISOString(),
          ],
        );

        await client.query('DELETE FROM quotation_draft_lines WHERE draft_id = $1', [draft.id]);
        const savedLines: AmuQuotationDraftLine[] = [];
        for (let i = 0; i < draft.lines.length; i++) {
          const line = draft.lines[i];
          const lineRes = await client.query(
            `INSERT INTO quotation_draft_lines (
               id, draft_id, product_id, sku, product_name, description, quantity,
               uom_id, uom_name, unit_price, discount_pct, tax_ids, tax_label,
               line_total, price_provenance, stock_status, net_available,
               compatibility_note, unit_cost, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
             RETURNING *`,
            [
              line.id,
              draft.id,
              line.productId,
              line.sku,
              line.productName,
              line.description ?? null,
              line.quantity,
              line.uomId ?? null,
              line.uomName ?? null,
              line.unitPrice,
              line.discountPct ?? null,
              line.taxIds ?? null,
              line.taxLabel ?? null,
              line.lineTotal,
              line.priceProvenance,
              line.stockStatus ?? null,
              line.netAvailable ?? null,
              line.compatibilityNote ?? null,
              line.unitCost ?? null,
              i,
            ],
          );
          savedLines.push(mapDraftLine(lineRes.rows[0]));
        }
        return mapDraft(res.rows[0], savedLines);
      });
    },
    deleteDraft: async (id) => {
      const res = await this.pool.query('DELETE FROM quotation_drafts WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    },
  };

  readonly complianceAssessments: ComplianceAssessmentRepository = {
    listAssessments: async (filter) => {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (filter?.solutionId) {
        params.push(filter.solutionId);
        conditions.push(`solution_id = $${params.length}`);
      }
      if (filter?.linkedCustomerId) {
        params.push(filter.linkedCustomerId);
        conditions.push(`linked_customer_id = $${params.length}`);
      }
      if (filter?.productId) {
        params.push(filter.productId);
        conditions.push(`$${params.length} = ANY(product_ids)`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await this.pool.query(
        `SELECT * FROM solution_compliance_assessments ${whereClause} ORDER BY updated_at DESC`,
        params,
      );
      return res.rows.map(mapAssessment);
    },
    getAssessmentById: async (id) => {
      const res = await this.pool.query(
        'SELECT * FROM solution_compliance_assessments WHERE id = $1',
        [id],
      );
      return res.rows[0] ? mapAssessment(res.rows[0]) : null;
    },
    saveAssessment: async (a) => {
      const res = await this.pool.query(
        `INSERT INTO solution_compliance_assessments (
           id, solution_id, solution_title, customer_name, linked_customer_id,
           linked_intake_id, linked_opportunity_ref, branch_id, product_ids, product_skus,
           overall_status, summary, matrix_rows, compatibility_summary, missing_components,
           recommended_actions, review_status, reviewed_by_uid, reviewed_by_name,
           reviewer_notes, reviewed_at, evaluated_at, source_system, is_synthetic, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25
         )
         ON CONFLICT (id) DO UPDATE SET
           solution_title = EXCLUDED.solution_title,
           overall_status = EXCLUDED.overall_status,
           summary = EXCLUDED.summary,
           matrix_rows = EXCLUDED.matrix_rows,
           compatibility_summary = EXCLUDED.compatibility_summary,
           missing_components = EXCLUDED.missing_components,
           recommended_actions = EXCLUDED.recommended_actions,
           review_status = EXCLUDED.review_status,
           reviewed_by_uid = EXCLUDED.reviewed_by_uid,
           reviewed_by_name = EXCLUDED.reviewed_by_name,
           reviewer_notes = EXCLUDED.reviewer_notes,
           reviewed_at = EXCLUDED.reviewed_at,
           updated_at = EXCLUDED.updated_at
         RETURNING *`,
        [
          a.id,
          a.solutionId,
          a.solutionTitle,
          a.customerName ?? null,
          a.linkedCustomerId ?? null,
          a.linkedIntakeId ?? null,
          a.linkedOpportunityRef ?? null,
          a.branchId ?? null,
          a.productIds,
          a.productSkus,
          a.overallStatus,
          a.summary,
          JSON.stringify(a.matrixRows),
          a.compatibilitySummary,
          a.missingComponents,
          a.recommendedActions,
          a.reviewStatus,
          a.reviewedByUid ?? null,
          a.reviewedByName ?? null,
          a.reviewerNotes ?? null,
          a.reviewedAt ?? null,
          a.evaluatedAt || new Date().toISOString(),
          a.id.startsWith('cmp_demo_') ? 'synthetic-demo' : 'amu-user',
          a.id.startsWith('cmp_demo_'),
          a.updatedAt || new Date().toISOString(),
        ],
      );
      return mapAssessment(res.rows[0]);
    },
    deleteAssessment: async (id) => {
      const res = await this.pool.query(
        'DELETE FROM solution_compliance_assessments WHERE id = $1',
        [id],
      );
      return (res.rowCount ?? 0) > 0;
    },
  };

  readonly savedOpportunities: SavedOpportunityRepository = {
    listOpportunities: async (filter) => {
      const conditions: string[] = [];
      const params: unknown[] = [];
      if (filter?.internalStatus) {
        params.push(filter.internalStatus);
        conditions.push(`internal_status = $${params.length}`);
      }
      if (filter?.branchId) {
        params.push(filter.branchId);
        conditions.push(`branch_id = $${params.length}`);
      }
      if (filter?.ownerUid) {
        params.push(filter.ownerUid);
        conditions.push(`assigned_owner_uid = $${params.length}`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const res = await this.pool.query(
        `SELECT * FROM saved_opportunities ${whereClause} ORDER BY updated_at DESC`,
        params,
      );
      return res.rows.map(mapOpportunity);
    },
    getOpportunityById: async (id) => {
      const res = await this.pool.query('SELECT * FROM saved_opportunities WHERE id = $1', [id]);
      return res.rows[0] ? mapOpportunity(res.rows[0]) : null;
    },
    saveOpportunity: async (o) => {
      const res = await this.pool.query(
        `INSERT INTO saved_opportunities (
           id, source_id, source_name, source_type, discovery_mode, is_demo_fixture,
           source_url, original_link, reference_number, title, procuring_organization,
           country, region, category, opportunity_type, publication_date, deadline,
           description, extracted_requirements, relevant_product_matches, ai_assessment,
           assigned_owner_uid, assigned_owner_name, priority, internal_status,
           follow_up_date, follow_up_notes, branch_id, created_by_uid, created_by_email,
           is_internal_tracking_only, is_synthetic, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,
           $20::jsonb,$21::jsonb,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34
         )
         ON CONFLICT (id) DO UPDATE SET
           assigned_owner_uid = EXCLUDED.assigned_owner_uid,
           assigned_owner_name = EXCLUDED.assigned_owner_name,
           priority = EXCLUDED.priority,
           internal_status = EXCLUDED.internal_status,
           follow_up_date = EXCLUDED.follow_up_date,
           follow_up_notes = EXCLUDED.follow_up_notes,
           ai_assessment = EXCLUDED.ai_assessment,
           extracted_requirements = EXCLUDED.extracted_requirements,
           relevant_product_matches = EXCLUDED.relevant_product_matches,
           updated_at = EXCLUDED.updated_at
         RETURNING *`,
        [
          o.id,
          o.sourceId,
          o.sourceName,
          o.sourceType,
          o.discoveryMode,
          Boolean(o.isDemoFixture),
          o.sourceUrl,
          o.originalLink,
          o.referenceNumber ?? null,
          o.title,
          o.procuringOrganization,
          o.country ?? null,
          o.region ?? null,
          o.category,
          o.opportunityType,
          o.publicationDate ?? null,
          o.deadline ?? null,
          o.description,
          JSON.stringify(o.extractedRequirements),
          JSON.stringify(o.relevantProductMatches),
          o.aiAssessment ? JSON.stringify(o.aiAssessment) : null,
          o.assignedOwnerUid ?? null,
          o.assignedOwnerName ?? null,
          o.priority,
          o.internalStatus,
          o.followUpDate ?? null,
          o.followUpNotes ?? null,
          o.branchId,
          o.createdByUid,
          o.createdByEmail,
          true,
          o.createdByUid === 'synthetic_seed' || Boolean(o.isDemoFixture),
          o.createdAt || new Date().toISOString(),
          o.updatedAt || new Date().toISOString(),
        ],
      );
      return mapOpportunity(res.rows[0]);
    },
    deleteOpportunity: async (id) => {
      const res = await this.pool.query('DELETE FROM saved_opportunities WHERE id = $1', [id]);
      return (res.rowCount ?? 0) > 0;
    },
  };

  readonly retentionPolicy: RetentionPolicyRepository = {
    getRetentionPolicy: async () => {
      const res = await this.pool.query('SELECT * FROM retention_policies WHERE id = 1');
      const row = res.rows[0];
      if (!row) return { ...DEFAULT_RETENTION_POLICY };
      return {
        draftInactivityDays: Number(row.draft_inactivity_days) || 90,
        archivedDraftRetentionDays: Number(row.archived_draft_retention_days) || 365,
        defaultAction: row.default_action === 'manual-review' ? 'manual-review' : 'archive',
        preserveApprovedAssessments: true,
        preserveAuditHistory: true,
        preserveOdooLinkedRecords: true,
        updatedAt: toIso(row.updated_at as Date),
        ...(row.updated_by_uid ? { updatedByUid: String(row.updated_by_uid) } : {}),
      };
    },
    saveRetentionPolicy: async (policy) => {
      const sanitized: RetentionPolicyConfig = {
        draftInactivityDays: Math.min(730, Math.max(7, Math.round(policy.draftInactivityDays))),
        archivedDraftRetentionDays: Math.min(
          3650,
          Math.max(30, Math.round(policy.archivedDraftRetentionDays)),
        ),
        defaultAction: policy.defaultAction === 'manual-review' ? 'manual-review' : 'archive',
        preserveApprovedAssessments: true,
        preserveAuditHistory: true,
        preserveOdooLinkedRecords: true,
        updatedAt: policy.updatedAt || new Date().toISOString(),
        updatedByUid: policy.updatedByUid,
      };
      await this.pool.query(
        `INSERT INTO retention_policies (
           id, draft_inactivity_days, archived_draft_retention_days, default_action,
           preserve_approved_assessments, preserve_audit_history, preserve_odoo_linked_records,
           updated_at, updated_by_uid
         ) VALUES (1,$1,$2,$3,TRUE,TRUE,TRUE,$4,$5)
         ON CONFLICT (id) DO UPDATE SET
           draft_inactivity_days = EXCLUDED.draft_inactivity_days,
           archived_draft_retention_days = EXCLUDED.archived_draft_retention_days,
           default_action = EXCLUDED.default_action,
           updated_at = EXCLUDED.updated_at,
           updated_by_uid = EXCLUDED.updated_by_uid`,
        [
          sanitized.draftInactivityDays,
          sanitized.archivedDraftRetentionDays,
          sanitized.defaultAction,
          sanitized.updatedAt,
          sanitized.updatedByUid ?? null,
        ],
      );
      return sanitized;
    },
  };
}
