-- =============================================================================
-- Migration 002: AMU Catalog, Suppliers, Inventory, CRM, Sales Workflows,
-- RFPs, Solution Designs, Compliance, Quotation Drafts & Installed Base
--
-- Note: AMU does NOT duplicate authoritative ERP accounting, stock ledger,
--       invoices, or confirmed sales orders. Demo snapshot tables are clearly
--       marked is_synthetic=TRUE and source_system='synthetic-demo'.
-- =============================================================================

CREATE TABLE IF NOT EXISTS product_categories (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  description       TEXT NOT NULL DEFAULT '',
  parent_id         TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  source_system     TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id         TEXT,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS suppliers (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL UNIQUE,
  country           TEXT NOT NULL DEFAULT 'Ethiopia',
  city              TEXT,
  contact_name      TEXT,
  contact_email     TEXT,
  contact_phone     TEXT,
  lead_time_days    INTEGER NOT NULL DEFAULT 14,
  currency          TEXT NOT NULL DEFAULT 'ETB',
  status            TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Standby', 'Inactive')),
  notes             TEXT,
  source_system     TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id         TEXT,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id                  TEXT PRIMARY KEY,
  sku                 TEXT NOT NULL UNIQUE,
  name                TEXT NOT NULL,
  brand               TEXT NOT NULL,
  manufacturer        TEXT,
  model               TEXT NOT NULL,
  variant             TEXT,
  category            TEXT NOT NULL,
  category_id         TEXT REFERENCES product_categories(id) ON DELETE SET NULL,
  subcategory         TEXT,
  product_type        TEXT,
  lifecycle_status    TEXT NOT NULL DEFAULT 'Active',
  selling_price       NUMERIC(14, 2) NOT NULL DEFAULT 0,
  cost_price          NUMERIC(14, 2) NOT NULL DEFAULT 0,
  currency            TEXT NOT NULL DEFAULT 'ETB',
  max_discount_pct    NUMERIC(5, 2) NOT NULL DEFAULT 10,
  warranty_months     INTEGER NOT NULL DEFAULT 12,
  yield_pages         INTEGER,
  monthly_duty_cycle  INTEGER,
  duplex              BOOLEAN,
  networked           BOOLEAN,
  supplier_name       TEXT NOT NULL,
  specs_summary       TEXT NOT NULL DEFAULT '',
  uom_id              TEXT,
  uom_name            TEXT,
  tax_ids             INTEGER[],
  compatible_skus     TEXT[] NOT NULL DEFAULT '{}',
  specifications      JSONB NOT NULL DEFAULT '{}'::jsonb,
  provenance          JSONB NOT NULL DEFAULT '{}'::jsonb,
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  source_system       TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id           TEXT,
  is_synthetic        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products (category);
CREATE INDEX IF NOT EXISTS idx_products_category_id ON products (category_id) WHERE category_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_products_brand ON products (brand);
CREATE INDEX IF NOT EXISTS idx_products_active ON products (active) WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS supplier_products (
  id                TEXT PRIMARY KEY,
  supplier_id       TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  product_id        TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  supplier_sku      TEXT,
  unit_cost         NUMERIC(14, 2) NOT NULL DEFAULT 0,
  currency          TEXT NOT NULL DEFAULT 'ETB',
  lead_time_days    INTEGER NOT NULL DEFAULT 14,
  min_order_qty     INTEGER NOT NULL DEFAULT 1,
  is_preferred      BOOLEAN NOT NULL DEFAULT FALSE,
  source_system     TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (supplier_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_supplier_products_product ON supplier_products (product_id);
CREATE INDEX IF NOT EXISTS idx_supplier_products_supplier ON supplier_products (supplier_id);

CREATE TABLE IF NOT EXISTS inventory_items (
  id                    TEXT PRIMARY KEY,
  product_id            TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sku                   TEXT NOT NULL,
  branch_id             TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE ON DELETE CASCADE,
  available_qty         NUMERIC(12, 2) NOT NULL DEFAULT 0,
  committed_qty         NUMERIC(12, 2) NOT NULL DEFAULT 0,
  on_order_qty          NUMERIC(12, 2) NOT NULL DEFAULT 0,
  lead_time_days        INTEGER,
  avg_daily_demand      NUMERIC(10, 4),
  demand_std_dev        NUMERIC(10, 4),
  reorder_point         NUMERIC(12, 2),
  safety_stock          NUMERIC(12, 2),
  eoq                   NUMERIC(12, 2),
  max_stock_level       NUMERIC(12, 2),
  days_since_last_sale  INTEGER,
  snapshot_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by            TEXT NOT NULL DEFAULT 'synthetic_seed',
  source_system         TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id             TEXT,
  is_synthetic          BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (product_id, branch_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_branch ON inventory_items (branch_id);
CREATE INDEX IF NOT EXISTS idx_inventory_sku ON inventory_items (sku);

CREATE TABLE IF NOT EXISTS customers (
  id                      TEXT PRIMARY KEY,
  name                    TEXT NOT NULL,
  segment                 TEXT NOT NULL,
  city                    TEXT NOT NULL,
  branch_id               TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  contact_name            TEXT NOT NULL,
  contact_email           TEXT NOT NULL,
  contact_phone           TEXT,
  assigned_rep_uid        TEXT,
  consent_email           BOOLEAN NOT NULL DEFAULT TRUE,
  consent_sms             BOOLEAN NOT NULL DEFAULT FALSE,
  consent_whatsapp        BOOLEAN NOT NULL DEFAULT FALSE,
  lifetime_value          NUMERIC(16, 2) NOT NULL DEFAULT 0,
  avg_order_value         NUMERIC(16, 2),
  currency                TEXT NOT NULL DEFAULT 'ETB',
  purchase_frequency_days INTEGER NOT NULL DEFAULT 60,
  last_purchase_date      DATE,
  retention_tier          TEXT NOT NULL DEFAULT 'Loyal',
  pricelist_id            TEXT,
  pricelist_name          TEXT,
  payment_term_id         TEXT,
  payment_term_name       TEXT,
  invoice_address_id      TEXT,
  invoice_address_name    TEXT,
  delivery_address_id     TEXT,
  delivery_address_name   TEXT,
  salesperson_id          TEXT,
  salesperson_name        TEXT,
  source_system           TEXT NOT NULL DEFAULT 'synthetic-demo',
  source_id               TEXT,
  is_synthetic            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers (branch_id);
CREATE INDEX IF NOT EXISTS idx_customers_segment ON customers (segment);
CREATE INDEX IF NOT EXISTS idx_customers_retention ON customers (retention_tier);
CREATE INDEX IF NOT EXISTS idx_customers_name_lower ON customers (LOWER(name));

CREATE TABLE IF NOT EXISTS customer_contacts (
  id                TEXT PRIMARY KEY,
  customer_id       TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  full_name         TEXT NOT NULL,
  job_title         TEXT,
  department        TEXT,
  email             TEXT NOT NULL,
  phone             TEXT,
  is_primary        BOOLEAN NOT NULL DEFAULT FALSE,
  decision_role     TEXT DEFAULT 'Stakeholder',
  consent_email     BOOLEAN NOT NULL DEFAULT TRUE,
  consent_sms       BOOLEAN NOT NULL DEFAULT FALSE,
  consent_whatsapp  BOOLEAN NOT NULL DEFAULT FALSE,
  notes             TEXT,
  source_system     TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_contacts_customer ON customer_contacts (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_contacts_email_lower ON customer_contacts (LOWER(email));

CREATE TABLE IF NOT EXISTS customer_intakes (
  id                          TEXT PRIMARY KEY,
  company_name                TEXT NOT NULL,
  segment                     TEXT NOT NULL,
  branch_id                   TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  contact_name                TEXT,
  contact_email               TEXT,
  contact_phone               TEXT,
  city                        TEXT,
  requirements_summary        TEXT NOT NULL DEFAULT '',
  notes                       TEXT,
  status                      TEXT NOT NULL DEFAULT 'draft-intake',
  official_odoo_customer_id   TEXT,
  handoff_requested_at        TIMESTAMPTZ,
  handoff_requested_by_uid    TEXT,
  handoff_confirmed           BOOLEAN NOT NULL DEFAULT FALSE,
  handoff_status_message      TEXT,
  duplicate_check_summary     JSONB,
  owner_uid                   TEXT NOT NULL,
  created_by_email            TEXT NOT NULL,
  source_system               TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic                BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intakes_branch ON customer_intakes (branch_id);
CREATE INDEX IF NOT EXISTS idx_intakes_status ON customer_intakes (status);
CREATE INDEX IF NOT EXISTS idx_intakes_owner ON customer_intakes (owner_uid);
CREATE INDEX IF NOT EXISTS idx_intakes_updated ON customer_intakes (updated_at DESC);

CREATE TABLE IF NOT EXISTS customer_interactions (
  id                  TEXT PRIMARY KEY,
  branch_id           TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  target_type         TEXT NOT NULL CHECK (target_type IN ('customer', 'intake')),
  customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
  intake_id           TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  type                TEXT NOT NULL,
  title               TEXT NOT NULL,
  content             TEXT NOT NULL,
  follow_up_due_date  DATE,
  follow_up_completed BOOLEAN NOT NULL DEFAULT FALSE,
  tags                TEXT[] NOT NULL DEFAULT '{}',
  source              TEXT NOT NULL DEFAULT 'amu-user',
  created_by_uid      TEXT NOT NULL,
  created_by_email    TEXT NOT NULL,
  source_system       TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_interactions_branch ON customer_interactions (branch_id);
CREATE INDEX IF NOT EXISTS idx_interactions_customer ON customer_interactions (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_interactions_intake ON customer_interactions (intake_id) WHERE intake_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_interactions_created ON customer_interactions (created_at DESC);

CREATE TABLE IF NOT EXISTS saved_opportunities (
  id                        TEXT PRIMARY KEY,
  source_id                 TEXT NOT NULL,
  source_name               TEXT NOT NULL,
  source_type               TEXT NOT NULL,
  discovery_mode            TEXT NOT NULL,
  is_demo_fixture           BOOLEAN NOT NULL DEFAULT FALSE,
  source_url                TEXT NOT NULL,
  original_link             TEXT NOT NULL,
  reference_number          TEXT,
  title                     TEXT NOT NULL,
  procuring_organization    TEXT NOT NULL,
  linked_customer_id        TEXT REFERENCES customers(id) ON DELETE SET NULL,
  country                   TEXT,
  region                    TEXT,
  category                  TEXT NOT NULL,
  opportunity_type          TEXT NOT NULL,
  publication_date          DATE,
  deadline                  DATE,
  description               TEXT NOT NULL,
  extracted_requirements    JSONB NOT NULL DEFAULT '[]'::jsonb,
  relevant_product_matches  JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_assessment             JSONB,
  assigned_owner_uid        TEXT,
  assigned_owner_name       TEXT,
  priority                  TEXT NOT NULL DEFAULT 'Medium',
  internal_status           TEXT NOT NULL DEFAULT 'New',
  follow_up_date            DATE,
  follow_up_notes           TEXT,
  estimated_value           NUMERIC(16, 2),
  currency                  TEXT NOT NULL DEFAULT 'ETB',
  branch_id                 TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  created_by_uid            TEXT NOT NULL,
  created_by_email          TEXT NOT NULL,
  is_internal_tracking_only BOOLEAN NOT NULL DEFAULT TRUE,
  is_synthetic              BOOLEAN NOT NULL DEFAULT FALSE,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opportunities_branch ON saved_opportunities (branch_id);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON saved_opportunities (internal_status);
CREATE INDEX IF NOT EXISTS idx_opportunities_owner ON saved_opportunities (assigned_owner_uid) WHERE assigned_owner_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_customer ON saved_opportunities (linked_customer_id) WHERE linked_customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_deadline ON saved_opportunities (deadline) WHERE deadline IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_updated ON saved_opportunities (updated_at DESC);

CREATE TABLE IF NOT EXISTS follow_up_activities (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  activity_type       TEXT NOT NULL CHECK (activity_type IN ('call', 'email', 'meeting', 'site-survey', 'quote-review', 'compliance-check', 'renewal-check', 'tender-submission')),
  status              TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in-progress', 'completed', 'overdue', 'cancelled')),
  priority            TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('High', 'Medium', 'Low')),
  due_date            DATE NOT NULL,
  completed_at        TIMESTAMPTZ,
  branch_id           TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
  contact_id          TEXT REFERENCES customer_contacts(id) ON DELETE SET NULL,
  intake_id           TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  opportunity_id      TEXT REFERENCES saved_opportunities(id) ON DELETE SET NULL,
  owner_uid           TEXT NOT NULL,
  owner_name          TEXT,
  notes               TEXT,
  source_system       TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_followups_branch_due ON follow_up_activities (branch_id, due_date);
CREATE INDEX IF NOT EXISTS idx_followups_customer ON follow_up_activities (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_followups_opportunity ON follow_up_activities (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_followups_status ON follow_up_activities (status);

CREATE TABLE IF NOT EXISTS rfp_requirements (
  id                  TEXT PRIMARY KEY,
  reference_code      TEXT NOT NULL,
  title               TEXT NOT NULL,
  category            TEXT NOT NULL,
  requirement_text    TEXT NOT NULL,
  mandatory           BOOLEAN NOT NULL DEFAULT TRUE,
  status              TEXT NOT NULL DEFAULT 'pending-review'
                        CHECK (status IN ('pending-review', 'approved', 'edited', 'rejected')),
  customer_id         TEXT REFERENCES customers(id) ON DELETE SET NULL,
  intake_id           TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  opportunity_id      TEXT REFERENCES saved_opportunities(id) ON DELETE SET NULL,
  branch_id           TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  source_document_id  TEXT,
  source_page         INTEGER,
  extracted_items     JSONB NOT NULL DEFAULT '[]'::jsonb,
  reviewed_by_uid     TEXT,
  reviewed_at         TIMESTAMPTZ,
  source_system       TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rfp_req_customer ON rfp_requirements (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rfp_req_opportunity ON rfp_requirements (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_rfp_req_branch ON rfp_requirements (branch_id);

CREATE TABLE IF NOT EXISTS solution_designs (
  id                    TEXT PRIMARY KEY,
  title                 TEXT NOT NULL,
  summary               TEXT NOT NULL DEFAULT '',
  customer_id           TEXT REFERENCES customers(id) ON DELETE SET NULL,
  intake_id             TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  opportunity_id        TEXT REFERENCES saved_opportunities(id) ON DELETE SET NULL,
  branch_id             TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  compatibility_status  TEXT NOT NULL DEFAULT 'Pending Review',
  compatibility_summary TEXT,
  total_estimated_value NUMERIC(16, 2) NOT NULL DEFAULT 0,
  currency              TEXT NOT NULL DEFAULT 'ETB',
  status                TEXT NOT NULL DEFAULT 'Draft'
                          CHECK (status IN ('Draft', 'Under Review', 'Approved', 'Converted to Quote', 'Archived')),
  owner_uid             TEXT NOT NULL,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_system         TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_solutions_customer ON solution_designs (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_solutions_opportunity ON solution_designs (opportunity_id) WHERE opportunity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_solutions_branch ON solution_designs (branch_id);

CREATE TABLE IF NOT EXISTS solution_product_lines (
  id                TEXT PRIMARY KEY,
  solution_id       TEXT NOT NULL REFERENCES solution_designs(id) ON DELETE CASCADE,
  product_id        TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE,
  sku               TEXT NOT NULL,
  product_name      TEXT NOT NULL,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  line_role         TEXT NOT NULL DEFAULT 'primary'
                      CHECK (line_role IN ('primary', 'accessory', 'consumable', 'power', 'infrastructure', 'software', 'service')),
  unit_price        NUMERIC(14, 2),
  notes             TEXT,
  sort_order        INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_solution_lines_solution ON solution_product_lines (solution_id);
CREATE INDEX IF NOT EXISTS idx_solution_lines_product ON solution_product_lines (product_id);

CREATE TABLE IF NOT EXISTS solution_compliance_assessments (
  id                      TEXT PRIMARY KEY,
  solution_id             TEXT NOT NULL,
  solution_title          TEXT NOT NULL,
  customer_name           TEXT,
  linked_customer_id      TEXT REFERENCES customers(id) ON DELETE SET NULL,
  linked_intake_id        TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  linked_opportunity_ref  TEXT,
  branch_id               TEXT,
  product_ids             TEXT[] NOT NULL DEFAULT '{}',
  product_skus            TEXT[] NOT NULL DEFAULT '{}',
  overall_status          TEXT NOT NULL,
  summary                 TEXT NOT NULL,
  matrix_rows             JSONB NOT NULL DEFAULT '[]'::jsonb,
  compatibility_summary   TEXT NOT NULL DEFAULT '',
  missing_components      TEXT[] NOT NULL DEFAULT '{}',
  recommended_actions     TEXT[] NOT NULL DEFAULT '{}',
  review_status           TEXT NOT NULL DEFAULT 'pending-review',
  reviewed_by_uid         TEXT,
  reviewed_by_name        TEXT,
  reviewer_notes          TEXT,
  reviewed_at             TIMESTAMPTZ,
  evaluated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  source_system           TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic            BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_compliance_solution ON solution_compliance_assessments (solution_id);
CREATE INDEX IF NOT EXISTS idx_compliance_customer ON solution_compliance_assessments (linked_customer_id) WHERE linked_customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_compliance_branch ON solution_compliance_assessments (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_compliance_updated ON solution_compliance_assessments (updated_at DESC);

CREATE SEQUENCE IF NOT EXISTS amu_draft_number_seq START WITH 101 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS quotation_drafts (
  id                            TEXT PRIMARY KEY,
  draft_number                  TEXT NOT NULL UNIQUE,
  title                         TEXT NOT NULL,
  branch_id                     TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  customer_source               TEXT NOT NULL,
  customer_id                   TEXT REFERENCES customers(id) ON DELETE SET NULL,
  intake_id                     TEXT REFERENCES customer_intakes(id) ON DELETE SET NULL,
  customer_name                 TEXT NOT NULL,
  status                        TEXT NOT NULL,
  official_odoo_quote_id        INTEGER,
  official_odoo_quote_ref       TEXT,
  official_odoo_state           TEXT,
  official_odoo_synced_at       TIMESTAMPTZ,
  official_odoo_untaxed_amount  NUMERIC(16, 2),
  official_odoo_tax_amount      NUMERIC(16, 2),
  official_odoo_total_amount    NUMERIC(16, 2),
  official_odoo_customer_id     TEXT,
  invoice_address_id            TEXT,
  invoice_address_name          TEXT,
  delivery_address_id           TEXT,
  delivery_address_name         TEXT,
  quotation_date                TEXT,
  validity_date                 TEXT,
  pricelist_id                  TEXT,
  pricelist_name                TEXT,
  payment_term_id               TEXT,
  salesperson_id                TEXT,
  salesperson_name              TEXT,
  sales_team_id                 TEXT,
  sales_team_name               TEXT,
  company_id                    TEXT,
  company_name                  TEXT,
  client_order_ref              TEXT,
  source_type                   TEXT,
  picking_policy                TEXT,
  payment_method_type           TEXT,
  idempotency_key               TEXT UNIQUE,
  currency                      TEXT NOT NULL DEFAULT 'ETB',
  provenance_label              TEXT NOT NULL,
  is_synthetic                  BOOLEAN NOT NULL DEFAULT FALSE,
  payment_terms                 TEXT NOT NULL DEFAULT '',
  discount_pct                  NUMERIC(6, 2) NOT NULL DEFAULT 0,
  delivery_fee                  NUMERIC(14, 2) NOT NULL DEFAULT 0,
  subtotal                      NUMERIC(16, 2),
  discount_amount               NUMERIC(16, 2),
  estimated_tax_amount          NUMERIC(16, 2),
  estimated_total               NUMERIC(16, 2),
  pricing_complete              BOOLEAN NOT NULL DEFAULT TRUE,
  unavailable_price_count       INTEGER NOT NULL DEFAULT 0,
  tax_note                      TEXT NOT NULL DEFAULT '',
  estimated_margin_pct          NUMERIC(7, 2),
  estimated_gross_profit        NUMERIC(16, 2),
  requirements_snapshot         TEXT NOT NULL DEFAULT '',
  compatibility_summary         TEXT,
  notes                         TEXT,
  approved_at                   TIMESTAMPTZ,
  approved_by_uid               TEXT,
  approval_invalidated_reason   TEXT,
  handoff_confirmed             BOOLEAN NOT NULL DEFAULT FALSE,
  handoff_requested_at          TIMESTAMPTZ,
  handoff_requested_by_uid      TEXT,
  handoff_status_message        TEXT,
  handoff_last_error            TEXT,
  owner_uid                     TEXT NOT NULL,
  created_by_email              TEXT NOT NULL,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quote_drafts_branch ON quotation_drafts (branch_id);
CREATE INDEX IF NOT EXISTS idx_quote_drafts_customer ON quotation_drafts (customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_drafts_intake ON quotation_drafts (intake_id) WHERE intake_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quote_drafts_status ON quotation_drafts (status);
CREATE INDEX IF NOT EXISTS idx_quote_drafts_updated ON quotation_drafts (updated_at DESC);

CREATE TABLE IF NOT EXISTS quotation_draft_lines (
  id                  TEXT PRIMARY KEY,
  draft_id            TEXT NOT NULL REFERENCES quotation_drafts(id) ON DELETE CASCADE,
  product_id          TEXT NOT NULL,
  sku                 TEXT NOT NULL,
  product_name        TEXT NOT NULL,
  description         TEXT,
  quantity            NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
  uom_id              TEXT,
  uom_name            TEXT,
  unit_price          NUMERIC(14, 2),
  discount_pct        NUMERIC(6, 2),
  tax_ids             INTEGER[],
  tax_label           TEXT,
  line_total          NUMERIC(16, 2),
  price_provenance    TEXT NOT NULL DEFAULT 'synthetic-demo',
  stock_status        TEXT,
  net_available       NUMERIC(12, 2),
  compatibility_note  TEXT,
  unit_cost           NUMERIC(14, 2),
  sort_order          INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_quote_draft_lines_draft ON quotation_draft_lines (draft_id);

-- Demo installed-base assets & service records
CREATE TABLE IF NOT EXISTS installed_assets (
  id                          TEXT PRIMARY KEY,
  asset_tag                   TEXT NOT NULL UNIQUE,
  serial_number               TEXT NOT NULL UNIQUE,
  product_id                  TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE,
  sku                         TEXT NOT NULL,
  brand                       TEXT NOT NULL,
  model                       TEXT NOT NULL,
  customer_id                 TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name               TEXT NOT NULL,
  branch_id                   TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  installation_location       TEXT NOT NULL,
  installation_date           DATE NOT NULL,
  warranty_start              DATE NOT NULL,
  warranty_expiry             DATE NOT NULL,
  status                      TEXT NOT NULL,
  assigned_technician         TEXT,
  monthly_page_volume         INTEGER,
  compatible_consumable_skus  TEXT[] NOT NULL DEFAULT '{}',
  created_by_uid              TEXT NOT NULL,
  source_system               TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic                BOOLEAN NOT NULL DEFAULT TRUE,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assets_branch ON installed_assets (branch_id);
CREATE INDEX IF NOT EXISTS idx_assets_customer ON installed_assets (customer_id);
CREATE INDEX IF NOT EXISTS idx_assets_warranty ON installed_assets (warranty_expiry);

CREATE TABLE IF NOT EXISTS service_records (
  id                    TEXT PRIMARY KEY,
  asset_id              TEXT NOT NULL REFERENCES installed_assets(id) ON DELETE CASCADE,
  serial_number         TEXT NOT NULL,
  customer_id           TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name         TEXT NOT NULL,
  branch_id             TEXT REFERENCES branches(id) ON UPDATE CASCADE,
  fault_description     TEXT NOT NULL,
  diagnosis             TEXT,
  parts_replaced        TEXT,
  labor_cost            NUMERIC(14, 2) NOT NULL DEFAULT 0,
  service_cost          NUMERIC(14, 2) NOT NULL DEFAULT 0,
  warranty_claim_status TEXT NOT NULL,
  technician_name       TEXT NOT NULL,
  service_date          DATE NOT NULL,
  next_maintenance_date DATE,
  resolution_status     TEXT NOT NULL,
  ticket_reference      TEXT,
  priority_label        TEXT,
  created_by_uid        TEXT NOT NULL,
  source_system         TEXT NOT NULL DEFAULT 'synthetic-demo',
  is_synthetic          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_asset ON service_records (asset_id);
CREATE INDEX IF NOT EXISTS idx_service_customer ON service_records (customer_id);

-- Read-only synthetic demo snapshots for dashboard/analytics parity (NOT ERP ledger)
CREATE TABLE IF NOT EXISTS demo_purchase_orders (
  id                TEXT PRIMARY KEY,
  po_number         TEXT NOT NULL UNIQUE,
  product_id        TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE,
  sku               TEXT NOT NULL,
  product_name      TEXT NOT NULL,
  branch_id         TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  supplier_name     TEXT NOT NULL,
  quantity          INTEGER NOT NULL,
  unit_cost         NUMERIC(14, 2) NOT NULL,
  total_cost        NUMERIC(16, 2) NOT NULL,
  status            TEXT NOT NULL,
  rationale         TEXT NOT NULL DEFAULT '',
  requested_by_uid  TEXT NOT NULL,
  approved_by_uid   TEXT,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS demo_quotations (
  id                TEXT PRIMARY KEY,
  quote_number      TEXT NOT NULL UNIQUE,
  version           INTEGER NOT NULL DEFAULT 1,
  customer_id       TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name     TEXT NOT NULL,
  branch_id         TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  status            TEXT NOT NULL,
  items             JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal          NUMERIC(16, 2) NOT NULL,
  discount_pct      NUMERIC(6, 2) NOT NULL DEFAULT 0,
  tax_amount        NUMERIC(16, 2) NOT NULL DEFAULT 0,
  delivery_fee      NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount      NUMERIC(16, 2) NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'ETB',
  payment_terms     TEXT,
  notes             TEXT,
  created_by_uid    TEXT NOT NULL,
  approved_by_uid   TEXT,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS demo_sales_orders (
  id                TEXT PRIMARY KEY,
  order_number      TEXT NOT NULL UNIQUE,
  customer_id       TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name     TEXT NOT NULL,
  branch_id         TEXT NOT NULL REFERENCES branches(id) ON UPDATE CASCADE,
  product_id        TEXT NOT NULL REFERENCES products(id) ON UPDATE CASCADE,
  sku               TEXT NOT NULL,
  quantity          INTEGER NOT NULL,
  total_amount      NUMERIC(16, 2) NOT NULL,
  currency          TEXT NOT NULL DEFAULT 'ETB',
  order_date        DATE NOT NULL,
  created_by_uid    TEXT NOT NULL,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_demo_so_branch_date ON demo_sales_orders (branch_id, order_date DESC);

CREATE TABLE IF NOT EXISTS demo_replenishments (
  id                TEXT PRIMARY KEY,
  customer_id       TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  customer_name     TEXT NOT NULL,
  consumable_sku    TEXT NOT NULL,
  consumable_name   TEXT NOT NULL,
  installed_model   TEXT,
  prediction_basis  TEXT NOT NULL,
  expected_date     DATE NOT NULL,
  recommended_qty   INTEGER NOT NULL,
  confidence_pct    INTEGER NOT NULL,
  estimated_value   NUMERIC(16, 2),
  channel           TEXT NOT NULL,
  draft_message     TEXT,
  status            TEXT NOT NULL,
  owner_uid         TEXT NOT NULL,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS integrations (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  category          TEXT NOT NULL,
  status            TEXT NOT NULL,
  sync_schedule     TEXT NOT NULL,
  endpoint_url      TEXT,
  last_sync_at      TEXT,
  records_synced    INTEGER NOT NULL DEFAULT 0,
  updated_by_uid    TEXT NOT NULL,
  is_synthetic      BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS retention_policies (
  id                              INTEGER PRIMARY KEY CHECK (id = 1),
  draft_inactivity_days           INTEGER NOT NULL DEFAULT 90,
  archived_draft_retention_days   INTEGER NOT NULL DEFAULT 365,
  default_action                  TEXT NOT NULL DEFAULT 'archive'
                                    CHECK (default_action IN ('archive', 'manual-review')),
  preserve_approved_assessments   BOOLEAN NOT NULL DEFAULT TRUE,
  preserve_audit_history          BOOLEAN NOT NULL DEFAULT TRUE,
  preserve_odoo_linked_records    BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at                      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by_uid                  TEXT
);

INSERT INTO retention_policies (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
