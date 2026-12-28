import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import type { Quotation } from '../types/enterprise.ts';

function sanitizeSpreadsheetCell(value: unknown): string {
  const raw = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
  if (/^[=+\-@\t\r]/.test(raw) && !/^-\d+(\.\d+)?$/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

export function exportRowsToCsv(filename: string, rows: Array<Record<string, unknown>>): void {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.map((h) => `"${sanitizeSpreadsheetCell(h).replace(/"/g, '""')}"`).join(','),
    ...rows.map((row) =>
      headers
        .map((h) => {
          const safe = sanitizeSpreadsheetCell(row[h]);
          return `"${safe.replace(/"/g, '""')}"`;
        })
        .join(','),
    ),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${filename}.csv`);
}

export function exportRowsToExcel(filename: string, sheetName: string, rows: Array<Record<string, unknown>>): void {
  const safeRows = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = typeof v === 'number' || typeof v === 'boolean' ? v : sanitizeSpreadsheetCell(v);
    }
    return out;
  });
  const worksheet = XLSX.utils.json_to_sheet(safeRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${filename}.xlsx`);
}

export function exportTableToPdf(
  filename: string,
  title: string,
  subtitle: string,
  rows: Array<Record<string, unknown>>,
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(title, 40, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`${subtitle} · Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, 40, 60);

  let y = 90;
  doc.setTextColor(15);

  if (rows.length === 0) {
    doc.text('No records available for the selected filters.', 40, y);
    doc.save(`${filename}.pdf`);
    return;
  }

  const headers = Object.keys(rows[0]).slice(0, 7);
  const colWidth = Math.floor(760 / Math.max(1, headers.length));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  headers.forEach((h, idx) => {
    doc.text(h.slice(0, 22), 40 + idx * colWidth, y);
  });
  y += 8;
  doc.setDrawColor(210);
  doc.line(40, y, 800, y);
  y += 16;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  for (const row of rows.slice(0, 32)) {
    if (y > 540) {
      doc.addPage();
      y = 48;
    }
    headers.forEach((h, idx) => {
      const val = row[h] ?? '';
      const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
      doc.text(str.slice(0, 26), 40 + idx * colWidth, y);
    });
    y += 18;
  }

  doc.save(`${filename}.pdf`);
}

export function exportQuotationPdf(
  quotation: Quotation,
  options: { isDraftProposal?: boolean; isSynthetic?: boolean } = {},
): void {
  const isDraft = options.isDraftProposal ?? true;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(
    isDraft
      ? 'AMU SALES INTELLIGENCE — ADVISORY DRAFT PROPOSAL'
      : 'AMU SALES INTELLIGENCE — QUOTATION SNAPSHOT',
    40,
    50,
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(140, 70, 0);
  doc.text(
    `${options.isSynthetic !== false ? 'Synthetic Demo Data · ' : ''}Advisory Draft Only — Official quotations, pricing & approvals must be issued in Odoo 18.`,
    40,
    66,
  );

  doc.setFontSize(10);
  doc.setTextColor(80);
  doc.text(`Reference #: ${quotation.quoteNumber} (v${quotation.version})`, 40, 88);
  doc.text(`Status: ${quotation.status} (Draft / Non-Official)`, 40, 103);
  doc.text(`Customer: ${quotation.customerName}`, 40, 118);
  doc.text(`Branch: ${quotation.branchId}`, 40, 133);
  doc.text(`Payment Terms: ${quotation.paymentTerms || 'Net 30'}`, 40, 148);

  let y = 180;
  doc.setTextColor(15);
  doc.setFont('helvetica', 'bold');
  doc.text('SKU', 40, y);
  doc.text('Description', 140, y);
  doc.text('Qty', 370, y);
  doc.text('Unit Price', 420, y);
  doc.text('Line Total', 500, y);
  y += 8;
  doc.line(40, y, 555, y);
  y += 18;

  doc.setFont('helvetica', 'normal');
  for (const item of quotation.items) {
    doc.text(item.sku, 40, y);
    doc.text(item.name.slice(0, 36), 140, y);
    doc.text(String(item.quantity), 370, y);
    doc.text(`ETB ${item.unitPrice.toLocaleString()}`, 415, y);
    doc.text(`ETB ${item.lineTotal.toLocaleString()}`, 495, y);
    y += 20;
  }

  y += 12;
  doc.line(340, y, 555, y);
  y += 20;
  doc.text(`Subtotal: ETB ${quotation.subtotal.toLocaleString()}`, 390, y);
  y += 16;
  doc.text(
    `Discount (${quotation.discountPct}%): -ETB ${((quotation.subtotal * quotation.discountPct) / 100).toFixed(2)}`,
    390,
    y,
  );
  y += 16;
  doc.text(`Tax (15%): ETB ${quotation.taxAmount.toLocaleString()}`, 390, y);
  y += 16;
  doc.text(`Delivery: ETB ${(quotation.deliveryFee ?? 0).toLocaleString()}`, 390, y);
  y += 18;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`EST. TOTAL: ETB ${quotation.totalAmount.toLocaleString()}`, 390, y);

  if (quotation.notes) {
    y += 34;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(90);
    doc.text(`Notes: ${quotation.notes.slice(0, 140)}`, 40, y);
  }

  doc.save(`${quotation.quoteNumber}-v${quotation.version}-draft.pdf`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
