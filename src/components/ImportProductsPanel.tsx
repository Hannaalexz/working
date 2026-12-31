import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
} from 'lucide-react';
import { getDepartmentLabel, normalizeDepartmentId } from '../lib/departments.ts';
import { apiRequestJson } from '../lib/firebase.ts';
import type { Branch } from '../types/enterprise.ts';
import { toast } from './ui/ToastProvider.tsx';

type FieldKey =
  | 'sku'
  | 'name'
  | 'category'
  | 'brand'
  | 'model'
  | 'stockCode'
  | 'barcode'
  | 'isSerialized'
  | 'sellingPrice'
  | 'costPrice'
  | 'warrantyMonths'
  | 'companyWarrantyMonths'
  | 'specsSummary';

const FIELD_DEFS: Array<{
  key: FieldKey;
  label: string;
  required?: boolean;
  aliases: string[];
}> = [
  { key: 'sku', label: 'SKU / Product Code', required: true, aliases: ['sku', 'code', 'product code', 'item code', 'part number', 'part no', 'product_code'] },
  { key: 'name', label: 'Product Name', required: true, aliases: ['name', 'product name', 'title', 'item name', 'description', 'product_name'] },
  { key: 'sellingPrice', label: 'Selling Price', required: true, aliases: ['selling price', 'price', 'unit price', 'sale price', 'selling_price', 'unit_price', 'amount'] },
  { key: 'category', label: 'Category', aliases: ['category', 'type', 'product category', 'group', 'family'] },
  { key: 'brand', label: 'Brand', aliases: ['brand', 'manufacturer', 'make', 'vendor'] },
  { key: 'model', label: 'Model', aliases: ['model', 'model number', 'model no'] },
  { key: 'stockCode', label: 'Stock Code (optional)', aliases: ['stock code', 'internal code', 'stock_code'] },
  { key: 'barcode', label: 'Barcode (optional)', aliases: ['barcode', 'ean', 'upc', 'gtin'] },
  { key: 'isSerialized', label: 'Serialized? (Yes/No)', aliases: ['serialized', 'is serialized', 'track serial', 'serial tracking', 'is_serialized'] },
  { key: 'warrantyMonths', label: 'Manufacturer Warranty (mo)', aliases: ['manufacturer warranty', 'manufacturer warranty months', 'oem warranty', 'warranty', 'warranty months', 'warranty_months', 'warranty (months)'] },
  { key: 'companyWarrantyMonths', label: 'Customer Warranty Policy (mo)', aliases: ['company warranty', 'customer warranty', 'company warranty months', 'local warranty', 'vendor warranty', 'our warranty', 'company_warranty_months'] },
  { key: 'costPrice', label: 'Unit Cost', aliases: ['cost', 'cost price', 'unit cost', 'cost_price', 'purchase price'] },
  { key: 'specsSummary', label: 'Specifications', aliases: ['specs', 'specifications', 'spec summary', 'notes', 'details', 'specs_summary'] },
];

function guessMapping(headers: string[]): Partial<Record<FieldKey, string>> {
  const mapping: Partial<Record<FieldKey, string>> = {};
  const used = new Set<string>();
  for (const field of FIELD_DEFS) {
    const exact = headers.find(
      (h) => !used.has(h) && field.aliases.includes(h.trim().toLowerCase()),
    );
    if (exact) {
      mapping[field.key] = exact;
      used.add(exact);
      continue;
    }
    const partial = headers.find((h) => {
      if (used.has(h)) return false;
      const lower = h.trim().toLowerCase();
      return field.aliases.some((alias) => lower.includes(alias));
    });
    if (partial) {
      mapping[field.key] = partial;
      used.add(partial);
    }
  }
  return mapping;
}

function downloadSampleTemplate(currency: 'USD' | 'ETB', includeCost: boolean) {
  const headers = [
    'SKU',
    'Product Name',
    'Category',
    'Brand',
    'Model',
    'Barcode',
    'Serialized',
    `Selling Price (${currency})`,
    ...(includeCost ? [`Cost Price (${currency})`] : []),
    'Manufacturer Warranty Months',
    'Customer Warranty Months',
    'Specifications',
  ];
  const sampleRows = [
    [
      'PC-DESK-001',
      'Business Desktop PC',
      'Computers & Laptops',
      'Dell',
      'OptiPlex 7010',
      '5397184700012',
      'Yes',
      '68500',
      ...(includeCost ? ['56000'] : []),
      '36',
      '12',
      'Intel Core i7, 16GB RAM, 512GB NVMe SSD',
    ],
    [
      'TNR-HP-58A',
      'LaserJet Black Toner Cartridge',
      'Toner Cartridge',
      'HP',
      'CF258A',
      '192018046733',
      'No',
      '7500',
      ...(includeCost ? ['5900'] : []),
      '12',
      '',
      'Standard yield ~3,000 pages (non-serialized consumable)',
    ],
  ];
  const csv = [headers, ...sampleRows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'product_catalogue_template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface ImportProductsPanelProps {
  branches: Branch[];
  branch: string;
  currency: 'USD' | 'ETB';
  canSeeCost: boolean;
  existingSkus: string[];
  onCancel: () => void;
  onImported: (summary: { importedCount: number; updatedCount: number }) => Promise<void>;
}

interface ImportResponse {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  inventoryChanged?: boolean;
  errors: Array<{ row: number; sku: string; reason: string }>;
  importedSkus: string[];
}

export const ImportProductsPanel: React.FC<ImportProductsPanelProps> = ({
  branches,
  branch,
  currency,
  canSeeCost,
  existingSkus,
  onCancel,
  onImported,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [branchId, setBranchId] = useState(
    branches.find(
      (b) => branch && normalizeDepartmentId(b.id) === normalizeDepartmentId(branch),
    )?.id ||
      branches[0]?.id ||
      '',
  );
  const [mode, setMode] = useState<'skip-duplicates' | 'update-existing'>('skip-duplicates');
  const [filename, setFilename] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<Partial<Record<FieldKey, string>>>({});
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResponse | null>(null);

  const visibleFields = useMemo(
    () => FIELD_DEFS.filter((f) => canSeeCost || f.key !== 'costPrice'),
    [canSeeCost],
  );

  const existingSkuSet = useMemo(
    () => new Set(existingSkus.map((s) => s.trim().toUpperCase())),
    [existingSkus],
  );

  const previewRows = useMemo(() => {
    return rawRows.map((row, index) => {
      const getVal = (key: FieldKey) => {
        const col = mapping[key];
        return col ? String(row[col] ?? '').trim() : '';
      };
      const sku = getVal('sku').toUpperCase().replace(/\s+/g, '-');
      const name = getVal('name');
      const sellingPriceNum = Number(getVal('sellingPrice').replace(/[^0-9.-]/g, ''));
      const warrantyRaw = getVal('warrantyMonths');
      const warrantyNum = warrantyRaw === '' ? 12 : Math.round(Number(warrantyRaw.replace(/[^0-9.-]/g, '')));
      const companyWarrantyRaw = getVal('companyWarrantyMonths');
      const companyWarrantyNum = companyWarrantyRaw === '' ? 0 : Math.round(Number(companyWarrantyRaw.replace(/[^0-9.-]/g, '')));
      const serializedRaw = getVal('isSerialized');
      const isSerialized = /^(true|yes|1|y|serialized)$/i.test(serializedRaw);
      const costRaw = getVal('costPrice');
      const isDuplicate = sku !== '' && existingSkuSet.has(sku);

      let issue = '';
      if (!sku) issue = 'Missing SKU';
      else if (!name) issue = 'Missing name';
      else if (!Number.isFinite(sellingPriceNum) || sellingPriceNum <= 0) issue = 'Invalid price';

      return {
        rowNum: index + 1,
        sku,
        name,
        category: getVal('category'),
        brand: getVal('brand'),
        model: getVal('model'),
        stockCode: getVal('stockCode'),
        barcode: getVal('barcode'),
        isSerialized,
        sellingPrice: getVal('sellingPrice'),
        costPrice: costRaw,
        warrantyMonths: warrantyRaw === '' ? '12' : String(warrantyNum),
        companyWarrantyMonths: companyWarrantyRaw === '' ? '' : String(Math.max(0, companyWarrantyNum)),
        specsSummary: getVal('specsSummary'),
        isDuplicate,
        issue,
      };
    });
  }, [rawRows, mapping, existingSkuSet]);

  const validCount = previewRows.filter((r) => !r.issue).length;
  const issueCount = previewRows.filter((r) => Boolean(r.issue)).length;
  const duplicateCount = previewRows.filter((r) => !r.issue && r.isDuplicate).length;

  async function handleFilePick(file: File | null) {
    if (!file) return;
    setParseError('');
    setResult(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      const msg = 'Upload a .csv, .xlsx, or .xls spreadsheet file.';
      setParseError(msg);
      toast.error(msg);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error('The spreadsheet has no sheets.');
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
        raw: false,
      });
      if (rows.length === 0) throw new Error('No product rows found in this file.');
      if (rows.length > 500) throw new Error('Please split your file into batches of 500 products or fewer.');
      const cols = Object.keys(rows[0] || {}).filter((c) => c.trim() !== '');
      setFilename(file.name);
      setHeaders(cols);
      setRawRows(rows);
      setMapping(guessMapping(cols));
      toast.success(`Loaded ${rows.length} row(s) from "${file.name}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not read spreadsheet file.';
      setParseError(msg);
      toast.error(msg);
      setHeaders([]);
      setRawRows([]);
      setFilename('');
    }
  }

  async function handleRunImport() {
    if (!branchId) {
      toast.error('Select a target department group first.');
      return;
    }
    if (!mapping.sku || !mapping.name || !mapping.sellingPrice) {
      const msg = 'Map SKU, Product Name, and Selling Price columns before importing.';
      setParseError(msg);
      toast.error(msg);
      return;
    }
    const toSend = previewRows
      .filter((r) => !r.issue)
      .map((r) => ({
        sku: r.sku,
        name: r.name,
        category: r.category,
        brand: r.brand,
        model: r.model,
        ...(r.stockCode ? { stockCode: r.stockCode } : {}),
        ...(r.barcode ? { barcode: r.barcode } : {}),
        isSerialized: r.isSerialized,
        sellingPrice: r.sellingPrice,
        ...(canSeeCost && r.costPrice !== '' ? { costPrice: r.costPrice } : {}),
        warrantyMonths: r.warrantyMonths,
        manufacturerWarrantyMonths: r.warrantyMonths,
        ...(r.companyWarrantyMonths ? { companyWarrantyMonths: r.companyWarrantyMonths } : {}),
        specsSummary: r.specsSummary,
      }));
    if (toSend.length === 0) {
      toast.error('There are no valid rows ready to import.');
      return;
    }

    setBusy(true);
    setParseError('');
    try {
      const res = await apiRequestJson<ImportResponse>('/api/catalog/products/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branchId, mode, rows: toSend }),
      });
      setResult(res);
      const parts = [
        res.importedCount > 0 ? `${res.importedCount} added` : null,
        res.updatedCount > 0 ? `${res.updatedCount} updated` : null,
        res.skippedCount > 0 ? `${res.skippedCount} skipped` : null,
      ].filter(Boolean);
      toast.success(`Catalogue import complete: ${parts.join(', ') || 'no changes'}. Stock quantities unchanged.`);
      await onImported({ importedCount: res.importedCount, updatedCount: res.updatedCount });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Product import failed.';
      setParseError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-ink">Import Product Catalogue (Definitions Only)</h2>
            <p className="text-xs text-muted">
              Adds or updates what products we sell. Does <strong>not</strong> change stock quantities — use <strong>Inventory → Import Stock</strong> for physical stock.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadSampleTemplate(currency, canSeeCost)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs font-semibold text-ink hover:bg-mist"
          >
            <Download className="h-3.5 w-3.5" />
            Download Template
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-xs font-medium text-copy hover:bg-wash"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
        </div>
      </div>

      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void handleFilePick(e.dataTransfer.files?.[0] ?? null);
        }}
        className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-edge bg-wash px-6 py-8 text-center"
      >
        <Upload className="h-7 w-7 text-brand" />
        <div className="text-xs font-semibold text-ink">
          {filename ? `Loaded: ${filename} (${rawRows.length} rows)` : 'Drop your product catalogue CSV or Excel file here'}
        </div>
        <p className="text-[11px] text-muted">Supports .csv, .xlsx, and .xls (up to 500 product definitions per upload). Inventory quantities are ignored.</p>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.xlsx,.xls"
          onChange={(e) => {
            void handleFilePick(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          <Upload className="h-3.5 w-3.5" />
          {filename ? 'Choose Another File' : 'Select Spreadsheet'}
        </button>
      </div>

      {parseError && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {result && (
        <div role="status" className="space-y-2 rounded-lg border border-success/30 bg-success-soft px-4 py-3 text-xs text-success-dark">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Imported {result.importedCount} product definition(s)
              {result.updatedCount > 0 ? `, updated ${result.updatedCount}` : ''}
              {result.skippedCount > 0 ? `, skipped ${result.skippedCount} duplicate(s)` : ''}. Inventory stock was not changed.
            </span>
          </div>
          {result.errors.length > 0 && (
            <ul className="list-disc pl-5 text-[11px] text-warning">
              {result.errors.slice(0, 6).map((err) => (
                <li key={`${err.row}-${err.sku}`}>
                  Row {err.row} ({err.sku}): {err.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {headers.length > 0 && (
        <>
          <div className="grid gap-4 rounded-xl border border-line bg-wash p-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="block text-xs font-semibold text-ink">
              Target department group
              <select
                value={branchId}
                disabled={branches.length === 1}
                onChange={(e) => setBranchId(e.target.value)}
                className="mt-1 block w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink disabled:opacity-80"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {getDepartmentLabel(b.id, b.name)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Existing SKU handling
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'skip-duplicates' | 'update-existing')}
                className="mt-1 block w-full rounded-lg border border-edge bg-surface px-3 py-2 text-xs font-normal text-ink"
              >
                <option value="skip-duplicates">Skip duplicates (safe default)</option>
                <option value="update-existing">Update product definition only</option>
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-bold text-ink">Match your columns</div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {visibleFields.map((field) => (
                <label key={field.key} className="block text-[11px] font-medium text-copy">
                  {field.label}
                  {field.required && <span className="text-danger"> *</span>}
                  <select
                    value={mapping[field.key] ?? ''}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [field.key]: e.target.value || undefined,
                      }))
                    }
                    className="mt-1 block w-full rounded-lg border border-edge bg-surface px-2 py-1.5 text-xs text-ink"
                  >
                    <option value="">— Ignore —</option>
                    {headers.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-ink">
                Preview ({validCount} ready
                {duplicateCount > 0 ? ` · ${duplicateCount} existing` : ''}
                {issueCount > 0 ? ` · ${issueCount} need fixes` : ''})
              </span>
              <span className="text-[11px] text-muted">Showing first 10 rows · stock levels unchanged</span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="border-b border-line bg-wash text-ink">
                  <tr>
                    <th className="px-3 py-2 font-semibold">#</th>
                    <th className="px-3 py-2 font-semibold">SKU</th>
                    <th className="px-3 py-2 font-semibold">Product Name</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 font-semibold">Serials</th>
                    <th className="px-3 py-2 font-semibold">Price ({currency})</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line bg-surface">
                  {previewRows.slice(0, 10).map((row) => (
                    <tr key={row.rowNum}>
                      <td className="px-3 py-2 text-muted tabular-nums">{row.rowNum}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink">{row.sku || '—'}</td>
                      <td className="px-3 py-2 text-ink">{row.name || '—'}</td>
                      <td className="px-3 py-2 text-copy">{row.category || 'Accessories & Peripherals'}</td>
                      <td className="px-3 py-2 text-copy">{row.isSerialized ? 'Tracked' : 'Qty only'}</td>
                      <td className="px-3 py-2 tabular-nums text-ink">{row.sellingPrice || '—'}</td>
                      <td className="px-3 py-2">
                        {row.issue ? (
                          <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-semibold text-danger">
                            {row.issue}
                          </span>
                        ) : row.isDuplicate ? (
                          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-semibold text-warning">
                            {mode === 'update-existing' ? 'Will update' : 'Will skip'}
                          </span>
                        ) : (
                          <span className="rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-semibold text-success-dark">
                            Ready
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="button" disabled={busy} onClick={onCancel} className="rounded-lg border border-edge px-4 py-2 text-xs font-semibold text-copy hover:bg-wash">
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || validCount === 0}
              onClick={() => void handleRunImport()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {busy ? 'Importing…' : `Import ${validCount} Catalogue Product${validCount === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
