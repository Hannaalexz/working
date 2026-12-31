-- 009_inventory_serials_invoices_warranties.sql
-- Extends existing AMU schema for strict Product Catalogue vs Inventory separation,
-- product identifiers, serial-numbered units, auditable stock import batches & movements,
-- demo invoices with partial/multi-invoice & idempotency support, dual warranty separation,
-- and tender source health tracking.
-- Safe to run multiple times (idempotent). Compatible with PostgreSQL 15+.

-- 1. Product Catalogue identifier & serialization attributes
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS stock_code TEXT,
  ADD COLUMN IF NOT EXISTS barcode TEXT,
  ADD COLUMN IF NOT EXISTS is_serialized BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS company_warranty_months INTEGER;

-- 2. Inventory location & sold quantity tracking
ALTER TABLE inventory_items
  ADD COLUMN IF NOT EXISTS warehouse_location TEXT,
  ADD COLUMN IF NOT EXISTS sold_qty NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_start DATE,
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_expiry DATE;

-- 3. Stock Import Batches (auditable header per CSV import)
CREATE TABLE IF NOT EXISTS inventory_import_batches (
  id TEXT PRIMARY KEY,
  import_mode TEXT NOT NULL CHECK (import_mode IN ('opening-balance', 'receipt', 'stocktake')),
  source_filename TEXT NOT NULL,
  reference_code TEXT,
  branch_id TEXT REFERENCES branches(id),
  row_count INTEGER NOT NULL DEFAULT 0,
  applied_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'failed')),
  notes TEXT,
  imported_by_uid TEXT NOT NULL,
  imported_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Auditable Stock Movement History (no silent overwrites)
CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  batch_id TEXT REFERENCES inventory_import_batches(id) ON DELETE SET NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  warehouse_location TEXT,
  movement_type TEXT NOT NULL CHECK (
    movement_type IN ('opening-balance', 'receipt', 'stocktake-adjustment', 'sale-out', 'manual-update', 'reservation')
  ),
  qty_before NUMERIC(12, 2) NOT NULL DEFAULT 0,
  qty_delta NUMERIC(12, 2) NOT NULL,
  qty_after NUMERIC(12, 2) NOT NULL,
  serial_numbers TEXT[] NOT NULL DEFAULT '{}',
  stock_reference TEXT,
  transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reason TEXT NOT NULL,
  notes TEXT,
  actor_uid TEXT NOT NULL,
  actor_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_sku_branch
  ON inventory_movements (UPPER(sku), branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_batch
  ON inventory_movements (batch_id);

-- 5. Individual Serial-Numbered Physical Inventory Units
CREATE TABLE IF NOT EXISTS inventory_serial_units (
  id TEXT PRIMARY KEY,
  serial_number TEXT UNIQUE NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  warehouse_location TEXT,
  status TEXT NOT NULL DEFAULT 'in-stock' CHECK (
    status IN ('in-stock', 'reserved', 'sold', 'damaged', 'returned')
  ),
  manufacturer_warranty_start DATE,
  manufacturer_warranty_months INTEGER,
  manufacturer_warranty_expiry DATE,
  supplier_reference TEXT,
  receipt_date DATE,
  sold_invoice_id TEXT,
  sold_customer_id TEXT,
  stock_movement_id TEXT REFERENCES inventory_movements(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_serial_units_product_branch
  ON inventory_serial_units (product_id, branch_id, status);

-- 6. Demo Invoices & Invoice Lines (clearly marked is_demo; never claims legal tax invoice)
CREATE TABLE IF NOT EXISTS demo_invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT UNIQUE NOT NULL,
  source_reference TEXT,
  idempotency_key TEXT UNIQUE,
  quotation_draft_id TEXT REFERENCES quotation_drafts(id) ON DELETE SET NULL,
  is_demo BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'Issued (Demo)' CHECK (status IN ('Draft', 'Issued (Demo)', 'Cancelled')),
  customer_id TEXT,
  customer_name TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  invoice_date DATE NOT NULL,
  location TEXT,
  notes TEXT,
  total_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  created_by_uid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS demo_invoice_lines (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES demo_invoices(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  sku TEXT NOT NULL,
  brand TEXT,
  product_name TEXT NOT NULL,
  quantity NUMERIC(12, 2) NOT NULL,
  unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
  line_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  serial_numbers TEXT[] NOT NULL DEFAULT '{}',
  manufacturer_warranty_months INTEGER,
  manufacturer_warranty_start DATE,
  manufacturer_warranty_expiry DATE,
  company_warranty_months INTEGER,
  company_warranty_start DATE,
  company_warranty_expiry DATE,
  warranty_asset_ids TEXT[] NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_demo_invoice_lines_invoice
  ON demo_invoice_lines (invoice_id);
CREATE INDEX IF NOT EXISTS idx_demo_invoices_quote
  ON demo_invoices (quotation_draft_id);

-- 7. Separate Manufacturer Warranty & Customer Warranty on Installed Assets
ALTER TABLE installed_assets
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_months INTEGER,
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_start DATE,
  ADD COLUMN IF NOT EXISTS manufacturer_warranty_expiry DATE,
  ADD COLUMN IF NOT EXISTS company_warranty_months INTEGER,
  ADD COLUMN IF NOT EXISTS company_warranty_start DATE,
  ADD COLUMN IF NOT EXISTS company_warranty_expiry DATE,
  ADD COLUMN IF NOT EXISTS customer_warranty_status TEXT CHECK (
    customer_warranty_status IN ('Pending Invoice', 'Active', 'Expired', 'Not Applicable')
  ),
  ADD COLUMN IF NOT EXISTS invoice_id TEXT,
  ADD COLUMN IF NOT EXISTS invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS invoice_date DATE,
  ADD COLUMN IF NOT EXISTS invoice_line_id TEXT;

CREATE INDEX IF NOT EXISTS idx_installed_assets_invoice_line
  ON installed_assets (invoice_id, invoice_line_id);

-- 8. Public Ethiopian Tender Source Health Status
CREATE TABLE IF NOT EXISTS opportunity_source_statuses (
  source_id TEXT PRIMARY KEY,
  source_url TEXT NOT NULL,
  access_method TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('working', 'unavailable', 'login-required', 'not-yet-verified')),
  status_message TEXT,
  last_checked_at TIMESTAMPTZ,
  last_successful_check_at TIMESTAMPTZ
);
