import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { KnowledgeService } from '../../rag/knowledgeService.ts';
import {
  PostgresKnowledgeRepository,
  PostgresVectorIndex,
} from '../../rag/postgresKnowledgeAdapter.ts';
import { getDefaultBuiltInAmuGroups } from '../amuGroups.ts';
import { resolveDataSourceMode } from '../odooConfig.ts';
import {
  generateFullSyntheticDataset,
  type FullSyntheticDataset,
} from '../syntheticDatasetGenerator.ts';
import {
  closeSharedPostgresPool,
  createPostgresPool,
  getDatabaseUrl,
  sanitizePostgresError,
  withTransaction,
} from './postgresPool.ts';

export interface SeedCounts {
  branches: number;
  product_categories: number;
  suppliers: number;
  products: number;
  supplier_products: number;
  inventory_items: number;
  customers: number;
  customer_contacts: number;
  customer_intakes: number;
  customer_interactions: number;
  saved_opportunities: number;
  follow_up_activities: number;
  rfp_requirements: number;
  solution_designs: number;
  solution_product_lines: number;
  solution_compliance_assessments: number;
  quotation_drafts: number;
  quotation_draft_lines: number;
  installed_assets: number;
  service_records: number;
  knowledge_documents: number;
  knowledge_chunks: number;
}

export async function getTableCounts(pool: pg.Pool): Promise<SeedCounts> {
  const tables = [
    'branches',
    'product_categories',
    'suppliers',
    'products',
    'supplier_products',
    'inventory_items',
    'customers',
    'customer_contacts',
    'customer_intakes',
    'customer_interactions',
    'saved_opportunities',
    'follow_up_activities',
    'rfp_requirements',
    'solution_designs',
    'solution_product_lines',
    'solution_compliance_assessments',
    'quotation_drafts',
    'quotation_draft_lines',
    'installed_assets',
    'service_records',
    'knowledge_documents',
    'knowledge_chunks',
  ] as const;

  const counts = {} as SeedCounts;
  for (const table of tables) {
    const res = await pool.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${table}`);
    counts[table] = Number(res.rows[0]?.cnt ?? 0);
  }
  return counts;
}

/**
 * Deletes ONLY synthetic demonstration rows (is_synthetic = TRUE).
 * User-created rows (is_synthetic = FALSE) are strictly preserved.
 */
export async function clearSyntheticRowsOnly(pool: pg.Pool): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('DELETE FROM service_records WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM installed_assets WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM demo_replenishments WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM demo_sales_orders WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM demo_quotations WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM demo_purchase_orders WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM quotation_drafts WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM solution_compliance_assessments WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM solution_designs WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM rfp_requirements WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM follow_up_activities WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM customer_interactions WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM saved_opportunities WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM customer_intakes WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM customer_contacts WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM customers WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM inventory_items WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM supplier_products WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM products WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM suppliers WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM product_categories WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM integrations WHERE is_synthetic = TRUE');
    await client.query('DELETE FROM knowledge_documents WHERE is_synthetic = TRUE AND is_built_in = FALSE');
  });
}

/**
 * Idempotent synthetic dataset seeder.
 * Uses ON CONFLICT DO NOTHING on every table so existing and user-created rows
 * are NEVER overwritten or lost when run repeatedly.
 */
export async function seedSyntheticDatabase(
  pool: pg.Pool,
  options: { dataset?: FullSyntheticDataset; skipKnowledgeChunking?: boolean } = {},
): Promise<{ counts: SeedCounts; knowledgeDocsIngested: number }> {
  const data = options.dataset ?? (await generateFullSyntheticDataset());

  await withTransaction(pool, async (client) => {
    // Built-in AMU groups
    for (const group of getDefaultBuiltInAmuGroups()) {
      await client.query(
        `INSERT INTO amu_groups (
           id, name, description, is_system_built_in, base_role,
           allowed_agents, permissions, allow_all_branches, updated_at, updated_by_uid
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)
         ON CONFLICT (id) DO NOTHING`,
        [
          group.id,
          group.name,
          group.description,
          group.isSystemBuiltIn,
          group.baseRole,
          group.allowedAgents,
          JSON.stringify(group.permissions),
          Boolean(group.allowAllBranches),
          group.updatedAt || new Date().toISOString(),
          group.updatedByUid ?? null,
        ],
      );
    }

    // 1 pre-provisioned full-access synthetic demo admin account (no hardcoded password;
    // claimed on first sign-up/sign-in with email admin@amu.demo).
    await client.query(
      `INSERT INTO amu_user_assignments (
         uid, email, display_name, role, group_ids, invited_pending,
         branch_id, active, provisioned, updated_at, updated_by_uid, last_change_reason
       ) VALUES (
         'invited_demo_admin', 'admin@amu.demo', 'AMU Demo Admin', 'System Administrator',
         ARRAY['group_amu_admin', 'group_general_manager', 'group_sales_manager'],
         TRUE, 'branch_addis_hq', TRUE, TRUE, NOW(), 'synthetic-seed',
         'Pre-provisioned full-access mock admin account for synthetic demo deployment.'
       )
       ON CONFLICT DO NOTHING`,
    );

    // Branches
    for (const b of data.branches) {
      await client.query(
        `INSERT INTO branches (id, name, city, warehouse_code, manager_name, source_system, source_id, is_synthetic)
         VALUES ($1,$2,$3,$4,$5,'synthetic-demo',$1,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [b.id, b.name, b.city, b.warehouseCode, b.managerName],
      );
    }

    // Product categories
    for (const cat of data.productCategories) {
      await client.query(
        `INSERT INTO product_categories (id, name, description, sort_order, source_system, source_id, is_synthetic)
         VALUES ($1,$2,$3,$4,'synthetic-demo',$1,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [cat.id, cat.name, cat.description, cat.sortOrder],
      );
    }
    const categoryIdByName = new Map(data.productCategories.map((c) => [c.name, c.id]));

    // Suppliers
    for (const s of data.suppliers) {
      await client.query(
        `INSERT INTO suppliers (
           id, name, country, city, contact_name, contact_email, contact_phone,
           lead_time_days, currency, status, notes, source_system, source_id, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'synthetic-demo',$1,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          s.id, s.name, s.country, s.city, s.contactName, s.contactEmail, s.contactPhone,
          s.leadTimeDays, s.currency, s.status, s.notes,
        ],
      );
    }

    // Products
    for (const p of data.products) {
      const catId = categoryIdByName.get(p.category) ?? 'cat_infra';
      const currency = p.id.startsWith('prod_syn_') ? 'ETB' : 'USD';
      await client.query(
        `INSERT INTO products (
           id, sku, name, brand, manufacturer, model, variant, category, category_id,
           subcategory, product_type, lifecycle_status, selling_price, cost_price, currency,
           max_discount_pct, warranty_months, yield_pages, monthly_duty_cycle, duplex, networked,
           supplier_name, specs_summary, compatible_skus, specifications, provenance, active,
           source_system, source_id, is_synthetic
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
           $22,$23,$24,$25::jsonb,$26::jsonb,$27,'synthetic-demo',$1,TRUE
         ) ON CONFLICT (id) DO NOTHING`,
        [
          p.id, p.sku, p.name, p.brand, p.manufacturer ?? null, p.model, p.variant ?? null,
          p.category, catId, p.subcategory ?? null, p.productType ?? 'Hardware',
          p.lifecycleStatus ?? 'Active', p.sellingPrice, p.costPrice, currency,
          p.maxDiscountPct, p.warrantyMonths, p.yieldPages ?? null, p.monthlyDutyCycle ?? null,
          p.duplex ?? null, p.networked ?? null, p.supplierName, p.specsSummary,
          p.compatibleSkus ?? [], JSON.stringify(p.specifications ?? {}),
          JSON.stringify(p.provenance ?? {}), Boolean(p.active),
        ],
      );
    }

    // Supplier-product relationships
    for (const sp of data.supplierProducts) {
      await client.query(
        `INSERT INTO supplier_products (
           id, supplier_id, product_id, supplier_sku, unit_cost, currency,
           lead_time_days, min_order_qty, is_preferred, source_system, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'synthetic-demo',TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          sp.id, sp.supplierId, sp.productId, sp.supplierSku, sp.unitCost, sp.currency,
          sp.leadTimeDays, sp.minOrderQty, sp.isPreferred,
        ],
      );
    }

    // Inventory snapshots
    for (const inv of data.inventory) {
      await client.query(
        `INSERT INTO inventory_items (
           id, product_id, sku, branch_id, available_qty, committed_qty, on_order_qty,
           lead_time_days, avg_daily_demand, demand_std_dev, reorder_point, safety_stock,
           eoq, days_since_last_sale, updated_by, source_system, source_id, is_synthetic
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'synthetic-demo',$1,TRUE
         ) ON CONFLICT DO NOTHING`,
        [
          inv.id, inv.productId, inv.sku, inv.branchId, inv.availableQty, inv.committedQty,
          inv.onOrderQty, inv.leadTimeDays ?? null, inv.avgDailyDemand ?? null,
          inv.demandStdDev ?? null, inv.reorderPoint ?? null, inv.safetyStock ?? null,
          inv.eoq ?? null, inv.daysSinceLastSale ?? null, inv.updatedBy || 'synthetic_seed',
        ],
      );
    }

    // Customers
    for (const c of data.customers) {
      await client.query(
        `INSERT INTO customers (
           id, name, segment, city, branch_id, contact_name, contact_email, contact_phone,
           consent_email, consent_sms, consent_whatsapp, lifetime_value, avg_order_value,
           currency, purchase_frequency_days, last_purchase_date, retention_tier,
           source_system, source_id, is_synthetic
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'ETB',$14,$15,$16,'synthetic-demo',$1,TRUE
         ) ON CONFLICT (id) DO NOTHING`,
        [
          c.id, c.name, c.segment, c.city, c.branchId, c.contactName, c.contactEmail,
          c.contactPhone ?? null, c.consentEmail, c.consentSms, c.consentWhatsapp,
          c.lifetimeValue, c.avgOrderValue ?? null, c.purchaseFrequencyDays,
          c.lastPurchaseDate ?? null, c.retentionTier,
        ],
      );
    }

    // Contacts
    for (const cnt of data.contacts) {
      await client.query(
        `INSERT INTO customer_contacts (
           id, customer_id, full_name, job_title, department, email, phone,
           is_primary, decision_role, consent_email, consent_sms, consent_whatsapp,
           notes, source_system, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'synthetic-demo',TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          cnt.id, cnt.customerId, cnt.fullName, cnt.jobTitle, cnt.department,
          cnt.email, cnt.phone, cnt.isPrimary, cnt.decisionRole,
          cnt.consentEmail, cnt.consentSms, cnt.consentWhatsapp, cnt.notes,
        ],
      );
    }

    // Customer intakes
    for (const intake of data.intakes) {
      await client.query(
        `INSERT INTO customer_intakes (
           id, company_name, segment, branch_id, contact_name, contact_email, contact_phone,
           city, requirements_summary, notes, status, official_odoo_customer_id,
           handoff_confirmed, handoff_status_message, duplicate_check_summary,
           owner_uid, created_by_email, source_system, is_synthetic, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,'synthetic-demo',TRUE,$18,$19
         ) ON CONFLICT (id) DO NOTHING`,
        [
          intake.id, intake.companyName, intake.segment, intake.branchId,
          intake.contactName ?? null, intake.contactEmail ?? null, intake.contactPhone ?? null,
          intake.city ?? null, intake.requirementsSummary, intake.notes ?? null,
          intake.status, intake.officialOdooCustomerId ?? null, Boolean(intake.handoffConfirmed),
          intake.handoffStatusMessage ?? null,
          intake.duplicateCheckSummary ? JSON.stringify(intake.duplicateCheckSummary) : null,
          intake.ownerUid, intake.createdByEmail, intake.createdAt, intake.updatedAt,
        ],
      );
    }

    // Opportunities
    for (const o of data.opportunities) {
      await client.query(
        `INSERT INTO saved_opportunities (
           id, source_id, source_name, source_type, discovery_mode, is_demo_fixture,
           source_url, original_link, reference_number, title, procuring_organization,
           country, region, category, opportunity_type, publication_date, deadline,
           description, extracted_requirements, relevant_product_matches,
           assigned_owner_name, priority, internal_status, follow_up_date, follow_up_notes,
           branch_id, created_by_uid, created_by_email, is_internal_tracking_only, is_synthetic,
           created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,
           $21,$22,$23,$24,$25,$26,$27,$28,TRUE,TRUE,$29,$30
         ) ON CONFLICT (id) DO NOTHING`,
        [
          o.id, o.sourceId, o.sourceName, o.sourceType, o.discoveryMode, Boolean(o.isDemoFixture),
          o.sourceUrl, o.originalLink, o.referenceNumber ?? null, o.title, o.procuringOrganization,
          o.country ?? null, o.region ?? null, o.category, o.opportunityType,
          o.publicationDate ?? null, o.deadline ?? null, o.description,
          JSON.stringify(o.extractedRequirements), JSON.stringify(o.relevantProductMatches),
          o.assignedOwnerName ?? null, o.priority, o.internalStatus,
          o.followUpDate ?? null, o.followUpNotes ?? null, o.branchId,
          o.createdByUid, o.createdByEmail, o.createdAt, o.updatedAt,
        ],
      );
    }

    // Customer interactions
    for (const r of data.interactions) {
      await client.query(
        `INSERT INTO customer_interactions (
           id, branch_id, target_type, customer_id, intake_id, type, title, content,
           follow_up_due_date, follow_up_completed, tags, source, created_by_uid, created_by_email,
           source_system, is_synthetic, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'synthetic-demo',TRUE,$15,$16
         ) ON CONFLICT (id) DO NOTHING`,
        [
          r.id, r.branchId, r.targetType, r.customerId ?? null, r.intakeId ?? null,
          r.type, r.title, r.content, r.followUpDueDate ?? null, Boolean(r.followUpCompleted),
          r.tags ?? [], r.source, r.createdByUid, r.createdByEmail, r.createdAt, r.updatedAt,
        ],
      );
    }

    // Follow-up activities
    for (const a of data.followUpActivities) {
      await client.query(
        `INSERT INTO follow_up_activities (
           id, title, activity_type, status, priority, due_date, branch_id,
           customer_id, contact_id, intake_id, opportunity_id, owner_uid, owner_name,
           notes, source_system, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'synthetic-demo',TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          a.id, a.title, a.activityType, a.status, a.priority, a.dueDate, a.branchId,
          a.customerId ?? null, a.contactId ?? null, a.intakeId ?? null, a.opportunityId ?? null,
          a.ownerUid, a.ownerName, a.notes,
        ],
      );
    }

    // RFP requirements
    for (const rfp of data.rfpRequirements) {
      await client.query(
        `INSERT INTO rfp_requirements (
           id, reference_code, title, category, requirement_text, mandatory, status,
           customer_id, intake_id, opportunity_id, branch_id, source_document_id, source_page,
           extracted_items, source_system, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,'synthetic-demo',TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          rfp.id, rfp.referenceCode, rfp.title, rfp.category, rfp.requirementText,
          rfp.mandatory, rfp.status, rfp.customerId ?? null, rfp.intakeId ?? null,
          rfp.opportunityId ?? null, rfp.branchId, rfp.sourceDocumentId ?? null,
          rfp.sourcePage ?? null, JSON.stringify(rfp.extractedItems),
        ],
      );
    }

    // Solution designs & product lines
    for (const sol of data.solutionDesigns) {
      const inserted = await client.query(
        `INSERT INTO solution_designs (
           id, title, summary, customer_id, intake_id, opportunity_id, branch_id,
           compatibility_status, compatibility_summary, total_estimated_value, currency,
           status, owner_uid, source_system, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'synthetic-demo',TRUE)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          sol.id, sol.title, sol.summary, sol.customerId ?? null, sol.intakeId ?? null,
          sol.opportunityId ?? null, sol.branchId, sol.compatibilityStatus,
          sol.compatibilitySummary, sol.totalEstimatedValue, sol.currency, sol.status, sol.ownerUid,
        ],
      );
      if ((inserted.rowCount ?? 0) > 0) {
        for (let idx = 0; idx < sol.lines.length; idx++) {
          const l = sol.lines[idx];
          await client.query(
            `INSERT INTO solution_product_lines (
               id, solution_id, product_id, sku, product_name, quantity, line_role, unit_price, notes, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (id) DO NOTHING`,
            [l.id, sol.id, l.productId, l.sku, l.productName, l.quantity, l.lineRole, l.unitPrice, l.notes ?? null, idx],
          );
        }
      }
    }

    // Compliance assessments
    for (const a of data.complianceAssessments) {
      await client.query(
        `INSERT INTO solution_compliance_assessments (
           id, solution_id, solution_title, customer_name, linked_customer_id,
           linked_intake_id, linked_opportunity_ref, branch_id, product_ids, product_skus,
           overall_status, summary, matrix_rows, compatibility_summary, missing_components,
           recommended_actions, review_status, evaluated_at, source_system, is_synthetic, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,'synthetic-demo',TRUE,$19
         ) ON CONFLICT (id) DO NOTHING`,
        [
          a.id, a.solutionId, a.solutionTitle, a.customerName ?? null,
          a.linkedCustomerId ?? null, a.linkedIntakeId ?? null, a.linkedOpportunityRef ?? null,
          a.branchId ?? null, a.productIds, a.productSkus, a.overallStatus, a.summary,
          JSON.stringify(a.matrixRows), a.compatibilitySummary, a.missingComponents,
          a.recommendedActions, a.reviewStatus, a.evaluatedAt, a.updatedAt,
        ],
      );
    }

    // Quotation drafts & lines
    for (const d of data.quotationDrafts) {
      const inserted = await client.query(
        `INSERT INTO quotation_drafts (
           id, draft_number, title, branch_id, customer_source, customer_id, intake_id,
           customer_name, status, official_odoo_quote_id, official_odoo_quote_ref,
           currency, provenance_label, is_synthetic, payment_terms, discount_pct, delivery_fee,
           subtotal, discount_amount, estimated_tax_amount, estimated_total, pricing_complete,
           unavailable_price_count, tax_note, estimated_margin_pct, estimated_gross_profit,
           requirements_snapshot, compatibility_summary, notes, handoff_confirmed,
           owner_uid, created_by_email, created_at, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,NULL,$10,$11,TRUE,$12,$13,$14,$15,$16,$17,$18,$19,
           $20,$21,$22,$23,$24,$25,$26,FALSE,$27,$28,$29,$30
         ) ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          d.id, d.draftNumber, d.title, d.branchId, d.customerSource, d.customerId ?? null,
          d.intakeId ?? null, d.customerName, d.status, d.currency, d.provenanceLabel,
          d.paymentTerms, d.discountPct, d.deliveryFee, d.subtotal, d.discountAmount,
          d.estimatedTaxAmount ?? null, d.estimatedTotal, Boolean(d.pricingComplete),
          d.unavailablePriceCount, d.taxNote, d.estimatedMarginPct ?? null,
          d.estimatedGrossProfit ?? null, d.requirementsSnapshot, d.compatibilitySummary ?? null,
          d.notes ?? null, d.ownerUid, d.createdByEmail, d.createdAt, d.updatedAt,
        ],
      );
      if ((inserted.rowCount ?? 0) > 0) {
        for (let idx = 0; idx < d.lines.length; idx++) {
          const l = d.lines[idx];
          await client.query(
            `INSERT INTO quotation_draft_lines (
               id, draft_id, product_id, sku, product_name, quantity, unit_price,
               line_total, price_provenance, stock_status, net_available, compatibility_note,
               unit_cost, sort_order
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
             ON CONFLICT (id) DO NOTHING`,
            [
              l.id, d.id, l.productId, l.sku, l.productName, l.quantity, l.unitPrice,
              l.lineTotal, l.priceProvenance, l.stockStatus ?? null, l.netAvailable ?? null,
              l.compatibilityNote ?? null, l.unitCost ?? null, idx,
            ],
          );
        }
      }
    }

    // Installed assets & service records
    for (const a of data.assets) {
      await client.query(
        `INSERT INTO installed_assets (
           id, asset_tag, serial_number, product_id, sku, brand, model,
           customer_id, customer_name, branch_id, installation_location, installation_date,
           warranty_start, warranty_expiry, status, assigned_technician, monthly_page_volume,
           compatible_consumable_skus, created_by_uid, source_system, is_synthetic
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'synthetic-demo',TRUE
         ) ON CONFLICT (id) DO NOTHING`,
        [
          a.id, a.assetTag, a.serialNumber, a.productId, a.sku, a.brand, a.model,
          a.customerId, a.customerName, a.branchId, a.installationLocation, a.installationDate,
          a.warrantyStart, a.warrantyExpiry, a.status, a.assignedTechnician ?? null,
          a.monthlyPageVolume ?? null, a.compatibleConsumableSkus ?? [], a.createdByUid,
        ],
      );
    }

    for (const s of data.serviceRecords) {
      await client.query(
        `INSERT INTO service_records (
           id, asset_id, serial_number, customer_id, customer_name, branch_id,
           fault_description, diagnosis, parts_replaced, labor_cost, service_cost,
           warranty_claim_status, technician_name, service_date, next_maintenance_date,
           resolution_status, created_by_uid, source_system, is_synthetic
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'synthetic-demo',TRUE
         ) ON CONFLICT (id) DO NOTHING`,
        [
          s.id, s.assetId, s.serialNumber, s.customerId, s.customerName, s.branchId ?? null,
          s.faultDescription, s.diagnosis ?? null, s.partsReplaced ?? null,
          s.laborCost, s.serviceCost, s.warrantyClaimStatus, s.technicianName,
          s.serviceDate, s.nextMaintenanceDate ?? null, s.resolutionStatus, s.createdByUid,
        ],
      );
    }

    // Read-only demo snapshots
    for (const po of data.purchaseOrders) {
      await client.query(
        `INSERT INTO demo_purchase_orders (
           id, po_number, product_id, sku, product_name, branch_id, supplier_name,
           quantity, unit_cost, total_cost, status, rationale, requested_by_uid, approved_by_uid, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          po.id, po.poNumber, po.productId, po.sku, po.productName, po.branchId,
          po.supplierName, po.quantity, po.unitCost, po.totalCost, po.status,
          po.rationale, po.requestedByUid, po.approvedByUid ?? null,
        ],
      );
    }
    for (const q of data.quotationsReference) {
      await client.query(
        `INSERT INTO demo_quotations (
           id, quote_number, version, customer_id, customer_name, branch_id, status,
           items, subtotal, discount_pct, tax_amount, delivery_fee, total_amount,
           currency, payment_terms, notes, created_by_uid, approved_by_uid, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,'ETB',$14,$15,$16,$17,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          q.id, q.quoteNumber, q.version, q.customerId, q.customerName, q.branchId,
          q.status, JSON.stringify(q.items), q.subtotal, q.discountPct, q.taxAmount,
          q.deliveryFee ?? 0, q.totalAmount, q.paymentTerms ?? null, q.notes ?? null,
          q.createdByUid, q.approvedByUid ?? null,
        ],
      );
    }
    for (const so of data.salesOrders) {
      await client.query(
        `INSERT INTO demo_sales_orders (
           id, order_number, customer_id, customer_name, branch_id, product_id, sku,
           quantity, total_amount, currency, order_date, created_by_uid, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ETB',$10,$11,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          so.id, so.orderNumber, so.customerId, so.customerName, so.branchId,
          so.productId, so.sku, so.quantity, so.totalAmount, so.orderDate, so.createdByUid,
        ],
      );
    }
    for (const rep of data.replenishments) {
      await client.query(
        `INSERT INTO demo_replenishments (
           id, customer_id, customer_name, consumable_sku, consumable_name, installed_model,
           prediction_basis, expected_date, recommended_qty, confidence_pct, estimated_value,
           channel, draft_message, status, owner_uid, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          rep.id, rep.customerId, rep.customerName, rep.consumableSku, rep.consumableName,
          rep.installedModel ?? null, rep.predictionBasis, rep.expectedDate,
          rep.recommendedQty, rep.confidencePct, rep.estimatedValue ?? null, rep.channel,
          rep.draftMessage ?? null, rep.status, rep.ownerUid,
        ],
      );
    }
    for (const intg of data.integrations) {
      await client.query(
        `INSERT INTO integrations (
           id, name, category, status, sync_schedule, endpoint_url, last_sync_at,
           records_synced, updated_by_uid, is_synthetic
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE)
         ON CONFLICT (id) DO NOTHING`,
        [
          intg.id, intg.name, intg.category, intg.status, intg.syncSchedule,
          intg.endpointUrl ?? null, intg.lastSyncAt ?? null, intg.recordsSynced, intg.updatedByUid,
        ],
      );
    }
  });

  // Ingest knowledge documents through the EXISTING KnowledgeService so chunks & lexical FTS index match production RAG
  let knowledgeDocsIngested = 0;
  if (!options.skipKnowledgeChunking) {
    const knowledgeSvc = new KnowledgeService({
      repository: new PostgresKnowledgeRepository(pool),
      vectorIndex: new PostgresVectorIndex(pool),
    });
    for (const doc of data.knowledgeDocs) {
      const existing = await knowledgeSvc.repository.getDocumentById(doc.id);
      if (existing) continue;
      try {
        await knowledgeSvc.ingestDocument(
          {
            id: doc.id,
            title: doc.title,
            category: doc.category,
            resourceGroup: doc.resourceGroup,
            sourceFilename: doc.sourceFilename || `${doc.id}.txt`,
            mimeType: 'text/plain',
            textContent: doc.contentText,
            manufacturer: doc.manufacturer,
            productSku: doc.productSku,
            linkedProductIds: doc.linkedProductIds,
            linkedSkus: doc.linkedSkus,
            linkedCustomerId: doc.linkedCustomerId,
            linkedIntakeId: doc.linkedIntakeId,
            linkedOpportunityRef: doc.linkedOpportunityRef,
            model: doc.model,
            provenance: doc.provenance ?? 'platform-managed',
            version: doc.version ?? '1.0',
            uploadedByUid: doc.uploadedByUid || 'synthetic_demo_seed',
            isBuiltIn: doc.isBuiltIn,
          },
          { allowOverwriteIfSameId: false, allowDuplicateContent: true },
        );
        knowledgeDocsIngested++;
      } catch (err) {
        console.warn(`[AMU Seed] Skipped knowledge doc ${doc.id}:`, sanitizePostgresError(err));
      }
    }
  }

  const counts = await getTableCounts(pool);
  return { counts, knowledgeDocsIngested };
}

async function runCli(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const isReseed = args.has('--reseed');
  const confirmed = args.has('--confirm-reseed-synthetic');

  const mode = resolveDataSourceMode(process.env);
  if (mode !== 'synthetic-demo') {
    console.error(
      `[AMU Seed] Refusing to seed synthetic data while AMU_DATA_SOURCE_MODE=${mode}.`,
    );
    process.exit(1);
  }
  if (isReseed && !confirmed) {
    console.error(
      '[AMU Seed] Deliberate reseed requires --confirm-reseed-synthetic flag. Aborting to protect data.',
    );
    process.exit(1);
  }

  const dbUrl = getDatabaseUrl();
  if (!dbUrl) {
    console.error('[AMU Seed] DATABASE_URL is not configured.');
    process.exit(1);
  }

  const pool = createPostgresPool(process.env, dbUrl);
  try {
    if (isReseed && confirmed) {
      console.log('[AMU Seed] Clearing synthetic demo rows only (preserving user-created records)...');
      await clearSyntheticRowsOnly(pool);
    }
    const result = await seedSyntheticDatabase(pool);
    console.log(
      `[AMU Seed] Complete (knowledgeDocsIngested=${result.knowledgeDocsIngested}). Counts:`,
      JSON.stringify(result.counts, null, 2),
    );
  } catch (err) {
    console.error('[AMU Seed] Failed:', sanitizePostgresError(err));
    process.exitCode = 1;
  } finally {
    await pool.end();
    await closeSharedPostgresPool();
  }
}

const isDirectEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectEntry) {
  void runCli();
}
