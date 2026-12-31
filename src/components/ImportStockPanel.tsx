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
import type { Branch, InventoryImportMode } from '../types/enterprise.ts';
import { toast } from './ui/ToastProvider.tsx';

type StockFieldKey =
  | 'sku'
  | 'productName'
  | 'branch'
  | 'warehouseLocation'
  | 'quantity'
  | 'serialNumber'
  | 'stockReference'
  | 'transactionDate'
  | 'manufacturerWarrantyStart'
  | 'notes';

const FIELD_DEFS: Array<{
  key: StockFieldKey;
  label: string;
  required?: boolean;
  aliases: string[];
}> = [
  { key: 'sku', label: 'SKU', required: true, aliases: ['sku', 'product code', 'item code', 'code'] },
  { key: 'productName', label: 'Product Name (display check)', aliases: ['product name', 'name', 'title', 'item name'] },
  { key: 'branch', label: 'Branch', aliases: ['branch', 'department', 'site', 'office'] },
  { key: 'warehouseLocation', label: 'Warehouse / Location', aliases: ['warehouse/location', 'warehouse', 'location', 'bin', 'shelf', 'store'] },
  { key: 'quantity', label: 'Quantity / Counted Quantity', required: true, aliases: ['counted quantity', 'counted qty', 'quantity', 'qty', 'count', 'units'] },
  { key: 'serialNumber', label: 'Serial Number(s)', aliases: ['serial number', 'serial numbers', 'serial', 'serials', 'sn'] },
  { key: 'stockReference', label: 'Stock Reference', aliases: ['stock reference', 'reference', 'ref', 'grn', 'po', 'receipt ref'] },
  { key: 'transactionDate', label: 'Transaction Date', aliases: ['transaction date', 'date', 'receipt date', 'count date'] },
  { key: 'manufacturerWarrantyStart', label: 'Mfr. Warranty Start (supplier)', aliases: ['manufacturer warranty start', 'mfr warranty start', 'supplier warranty start', 'warranty start'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'reason', 'comment', 'remarks'] },
];

interface PlannedRow {
  rowNum: number;
  sku: string;
  productName: string;
  isSerialized: boolean;
  branchLabel: string;
  warehouseLocation: string;
  qtyBefore: number;
  inputQty: number;
  qtyDelta: number;
  qtyAfter: number;
  serialNumbers: string[];
  stockReference: string;
  transactionDate: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
}

interface ValidationPlan {
  mode: InventoryImportMode;
  rows: PlannedRow[];
  validRows: PlannedRow[];
  invalidRows: PlannedRow[];
  summary: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    totalUnitsDelta: number;
    serialUnitCount: number;
  };
}

interface ApplyResult {
  batch: { id: string; sourceFilename: string; importMode: InventoryImportMode; createdAt: string };
  appliedCount: number;
  failedCount: number;
  serialUnitsCreated: number;
  movementsCreated: number;
}

function guessMapping(headers: string[]): Partial<Record<StockFieldKey, string>> {
  const mapping: Partial<Record<StockFieldKey, string>> = {};
  const used = new Set<string>();
  for (const field of FIELD_DEFS) {
    const exact = headers.find((h) => !used.has(h) && field.aliases.includes(h.trim().toLowerCase()));
    if (exact) {
      mapping[field.key] = exact;
      used.add(exact);
      continue;
    }
    const partial = headers.find((h) => !used.has(h) && field.aliases.some((a) => h.trim().toLowerCase().includes(a)));
    if (partial) {
      mapping[field.key] = partial;
      used.add(partial);
    }
  }
  return mapping;
}

function downloadStockTemplate(mode: InventoryImportMode) {
  const qtyHeader = mode === 'stocktake' ? 'Counted Quantity' : 'Quantity';
  const headers = [
    'SKU',
    'Product Name',
    'Branch',
    'Warehouse/Location',
    qtyHeader,
    'Serial Number',
    'Stock Reference',
    'Transaction Date',
    'Manufacturer Warranty Start',
    'Notes',
  ];
  const sampleRows = [
    [
      'PC-DESK-001',
      'Business Desktop PC',
      'Addis HQ',
      'Main Store A',
      mode === 'stocktake' ? '15' : '2',
      'DL-OPT-0001;DL-OPT-0002',
      mode === 'stocktake' ? 'ST-2026-Q4' : 'GRN-2026-104',
      new Date().toISOString().slice(0, 10),
      '2026-09-15',
      mode === 'stocktake' ? 'Verified physical shelf count' : 'Supplier batch receipt',
    ],
    [
      'TNR-HP-58A',
      'LaserJet Black Toner Cartridge',
      'Addis HQ',
      'Consumables Rack 2',
      mode === 'stocktake' ? '18' : '25',
      '',
      mode === 'stocktake' ? 'ST-2026-Q4' : 'GRN-2026-104',
      new Date().toISOString().slice(0, 10),
      '',
      'Non-serialized bulk consumable',
    ],
  ];
  const csv = [headers, ...sampleRows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `inventory_${mode}_template.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MODE_OPTIONS: Array<{ id: InventoryImportMode; label: string; help: string }> = [
  { id: 'opening-balance', label: 'Set Opening Balance', help: 'Initializes stock from a verified opening balance.' },
  { id: 'receipt', label: 'Receive Stock', help: 'Adds imported quantity to existing available stock.' },
  { id: 'stocktake', label: 'Stocktake Adjustment', help: 'Reconciles system balance to Counted Quantity (computes delta).' },
];

export const ImportStockPanel: React.FC<{
  branches: Branch[];
  defaultBranchId: string;
  onCancel: () => void;
  onApplied: () => Promise<void>;
}> = ({ branches, defaultBranchId, onCancel, onApplied }) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<InventoryImportMode>('receipt');
  const [branchId, setBranchId] = useState(
    branches.find((b) => defaultBranchId && normalizeDepartmentId(b.id) === normalizeDepartmentId(defaultBranchId))?.id ||
      branches[0]?.id ||
      '',
  );
  const [referenceCode, setReferenceCode] = useState('');
  const [batchNotes, setBatchNotes] = useState('');
  const [filename, setFilename] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Array<Record<string, unknown>>>([]);
  const [mapping, setMapping] = useState<Partial<Record<StockFieldKey, string>>>({});
  const [plan, setPlan] = useState<ValidationPlan | null>(null);
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [error, setError] = useState('');
  const [validating, setValidating] = useState(false);
  const [applying, setApplying] = useState(false);

  const mappedRows = useMemo(
    () =>
      rawRows.map((row) => {
        const val = (k: StockFieldKey) => {
          const col = mapping[k];
          return col ? row[col] : '';
        };
        return {
          sku: val('sku'),
          productName: val('productName'),
          branch: val('branch'),
          warehouseLocation: val('warehouseLocation'),
          quantity: val('quantity'),
          countedQuantity: mode === 'stocktake' ? val('quantity') : undefined,
          serialNumber: val('serialNumber'),
          stockReference: val('stockReference'),
          transactionDate: val('transactionDate'),
          manufacturerWarrantyStart: val('manufacturerWarrantyStart'),
          notes: val('notes'),
        };
      }),
    [rawRows, mapping, mode],
  );

  async function handleFilePick(file: File | null) {
    if (!file) return;
    setError('');
    setPlan(null);
    setResult(null);
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.xlsx') && !lower.endsWith('.xls')) {
      setError('Upload a .csv, .xlsx, or .xls spreadsheet file.');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const sheetName = workbook.SheetNames[0];
      if (!sheetName) throw new Error('The spreadsheet has no sheets.');
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheetName], {
        defval: '',
        raw: false,
      });
      if (rows.length === 0) throw new Error('No stock rows found in this file.');
      if (rows.length > 500) throw new Error('Please split into batches of 500 rows or fewer.');
      const cols = Object.keys(rows[0] || {}).filter((c) => c.trim() !== '');
      setFilename(file.name);
      setHeaders(cols);
      setRawRows(rows);
      setMapping(guessMapping(cols));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read spreadsheet file.');
    }
  }

  async function handleValidate() {
    if (!mapping.sku || !mapping.quantity) {
      setError('Map both SKU and Quantity columns before validating.');
      return;
    }
    setValidating(true);
    setError('');
    setPlan(null);
    setResult(null);
    try {
      const res = await apiRequestJson<ValidationPlan>('/api/catalog/inventory/import/validate', {
        method: 'POST',
        body: JSON.stringify({ mode, branchId, rows: mappedRows }),
      });
      setPlan(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setValidating(false);
    }
  }

  async function handleApply(skipInvalid: boolean) {
    if (!plan || plan.summary.validCount === 0) return;
    setApplying(true);
    setError('');
    try {
      const res = await apiRequestJson<ApplyResult>('/api/catalog/inventory/import/apply', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          branchId,
          sourceFilename: filename || 'stock_import.csv',
          referenceCode: referenceCode.trim() || undefined,
          notes: batchNotes.trim() || undefined,
          skipInvalid,
          rows: mappedRows,
        }),
      });
      setResult(res);
      toast.success(`Applied ${res.appliedCount} stock update(s) (batch ${res.batch.id}).`);
      await onApplied();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply stock import.');
    } finally {
      setApplying(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-soft text-brand">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-ink">Import Inventory Stock</h2>
            <p className="text-xs text-muted">
              Updates physical stock quantities against existing catalogue SKUs only. Never creates duplicate products.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadStockTemplate(mode)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge bg-wash px-3 py-1.5 text-xs font-semibold text-ink hover:bg-mist"
          >
            <Download className="h-3.5 w-3.5" />
            Download CSV Template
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

      {/* Explicit import mode selector */}
      <div className="grid gap-2 sm:grid-cols-3">
        {MODE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => {
              setMode(opt.id);
              setPlan(null);
            }}
            className={`rounded-xl border p-3 text-left transition ${
              mode === opt.id
                ? 'border-brand bg-brand-soft'
                : 'border-line bg-wash hover:border-edge'
            }`}
          >
            <div className="text-xs font-bold text-ink">{opt.label}</div>
            <div className="mt-0.5 text-[11px] text-muted">{opt.help}</div>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-xs font-medium text-copy">
          Default branch (if blank in CSV)
          <select
            value={branchId}
            onChange={(e) => { setBranchId(e.target.value); setPlan(null); }}
            className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-xs text-ink"
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{getDepartmentLabel(b.id, b.name)}</option>
            ))}
          </select>
        </label>
        <label className="block text-xs font-medium text-copy">
          Batch reference (optional)
          <input
            type="text"
            value={referenceCode}
            onChange={(e) => setReferenceCode(e.target.value)}
            placeholder="e.g. GRN-2026-104 or ST-Q4"
            className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-xs text-ink"
          />
        </label>
        <label className="block text-xs font-medium text-copy">
          Notes (optional)
          <input
            type="text"
            value={batchNotes}
            onChange={(e) => setBatchNotes(e.target.value)}
            placeholder="Reason for this stock batch"
            className="mt-1 block w-full rounded-lg border border-edge bg-wash px-3 py-2 text-xs text-ink"
          />
        </label>
      </div>

      {/* File picker */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); void handleFilePick(e.dataTransfer.files?.[0] ?? null); }}
        className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-edge bg-wash px-6 py-6 text-center"
      >
        <Upload className="h-6 w-6 text-brand" />
        <div className="text-xs font-semibold text-ink">
          {filename ? `Loaded: ${filename} (${rawRows.length} rows)` : 'Drop your stock CSV / Excel file here'}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.xlsx,.xls"
          onChange={(e) => { void handleFilePick(e.target.files?.[0] ?? null); e.target.value = ''; }}
          className="sr-only"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-dark"
        >
          <Upload className="h-3.5 w-3.5" />
          {filename ? 'Choose Another File' : 'Select Spreadsheet'}
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div role="status" className="rounded-lg border border-success/30 bg-success-soft px-4 py-3 text-xs text-success-dark">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Batch <code>{result.batch.id}</code> applied: {result.appliedCount} row(s), {result.movementsCreated} movement(s), {result.serialUnitsCreated} serial unit(s) recorded
              {result.failedCount > 0 ? `, ${result.failedCount} invalid row(s) skipped.` : '.'}
            </span>
          </div>
        </div>
      )}

      {headers.length > 0 && !result && (
        <>
          <div className="space-y-2">
            <div className="text-xs font-bold text-ink">Match your columns</div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {FIELD_DEFS.map((field) => (
                <label key={field.key} className="block text-[11px] font-medium text-copy">
                  {field.key === 'quantity' && mode === 'stocktake' ? 'Counted Quantity' : field.label}
                  {field.required && <span className="text-danger"> *</span>}
                  <select
                    value={mapping[field.key] ?? ''}
                    onChange={(e) => {
                      setMapping((prev) => ({ ...prev, [field.key]: e.target.value || undefined }));
                      setPlan(null);
                    }}
                    className="mt-1 block w-full rounded-lg border border-edge bg-surface px-2 py-1.5 text-xs text-ink"
                  >
                    <option value="">— Ignore —</option>
                    {headers.map((col) => <option key={col} value={col}>{col}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={validating}
              onClick={() => void handleValidate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand bg-brand-soft px-4 py-2 text-xs font-semibold text-brand-dark hover:bg-brand hover:text-white disabled:opacity-60"
            >
              {validating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {validating ? 'Validating…' : 'Validate & Preview Changes'}
            </button>
          </div>
        </>
      )}

      {plan && !result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-ink">
              Validation Preview — {plan.summary.validCount} valid · {plan.summary.invalidCount} invalid · Net change: {plan.summary.totalUnitsDelta >= 0 ? `+${plan.summary.totalUnitsDelta}` : plan.summary.totalUnitsDelta} unit(s)
              {plan.summary.serialUnitCount > 0 ? ` · ${plan.summary.serialUnitCount} serial(s)` : ''}
            </span>
          </div>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-line bg-wash text-ink">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">SKU / Product</th>
                  <th className="px-3 py-2">Branch / Location</th>
                  <th className="px-3 py-2 text-right">Current</th>
                  <th className="px-3 py-2 text-right">Delta</th>
                  <th className="px-3 py-2 text-right">New Balance</th>
                  <th className="px-3 py-2">Serials</th>
                  <th className="px-3 py-2">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-surface">
                {plan.rows.slice(0, 50).map((row) => (
                  <tr key={row.rowNum} className={row.valid ? '' : 'bg-danger-soft/30'}>
                    <td className="px-3 py-2 tabular-nums text-muted">{row.rowNum}</td>
                    <td className="px-3 py-2">
                      <div className="font-mono text-[11px] font-semibold text-ink">{row.sku}</div>
                      <div className="text-[11px] text-muted">{row.productName}</div>
                    </td>
                    <td className="px-3 py-2 text-copy">
                      {row.branchLabel}{row.warehouseLocation ? ` · ${row.warehouseLocation}` : ''}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{row.qtyBefore}</td>
                    <td className={`px-3 py-2 text-right font-semibold tabular-nums ${row.qtyDelta < 0 ? 'text-danger' : row.qtyDelta > 0 ? 'text-success-dark' : 'text-muted'}`}>
                      {row.qtyDelta >= 0 ? `+${row.qtyDelta}` : row.qtyDelta}
                    </td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums text-ink">{row.qtyAfter}</td>
                    <td className="px-3 py-2 text-[11px] text-copy">
                      {row.serialNumbers.length > 0 ? `${row.serialNumbers.length} serial(s)` : row.isSerialized ? 'Required' : 'Qty only'}
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      {row.valid ? (
                        <span className="font-semibold text-success-dark">Valid</span>
                      ) : (
                        <span className="text-danger">{row.errors.join(' ')}</span>
                      )}
                      {row.warnings.length > 0 && <div className="text-warning">{row.warnings.join(' ')}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" disabled={applying} onClick={onCancel} className="rounded-lg border border-edge px-4 py-2 text-xs font-semibold text-copy">
              Cancel
            </button>
            {plan.invalidRows.length > 0 && plan.validRows.length > 0 && (
              <button
                type="button"
                disabled={applying}
                onClick={() => void handleApply(true)}
                className="rounded-lg border border-warning bg-warning-soft px-4 py-2 text-xs font-semibold text-warning hover:opacity-90 disabled:opacity-50"
              >
                Confirm & Apply {plan.summary.validCount} Valid Only
              </button>
            )}
            <button
              type="button"
              disabled={applying || plan.summary.validCount === 0 || plan.invalidRows.length > 0}
              onClick={() => void handleApply(false)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-dark disabled:opacity-50"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {applying ? 'Applying…' : `Confirm & Apply ${plan.summary.validCount} Row(s)`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
