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

function formatEtb(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `ETB ${safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBranchLabel(branchId: string, branchName?: string): string {
  if (branchName && branchName.trim()) return branchName.trim();
  const known: Record<string, string> = {
    branch_addis_hq: 'Addis Ababa HQ',
    branch_adama: 'Adama',
    branch_hawassa: 'Hawassa',
  };
  const key = (branchId || '').trim().toLowerCase();
  if (known[key]) return known[key];
  if (!key) return 'Main Branch';
  return key
    .replace(/^branch_/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function sanitizeCustomerNotes(raw?: string): string {
  if (!raw) return '';
  const cleanedLines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (
        /solution builder handoff|compatibility status|odoo\s*18|synthetic demo|advisory draft|draft only|non-official|not committed|ai copilot|prepared from amu|\bsol_[a-z0-9_]+\b|\bdraft-intake\b|\bapproved-for-quote\b/i.test(
          line,
        )
      ) {
        return false;
      }
      return true;
    })
    .map((line) => line.replace(/\s*\([^)]*(?:sol_|kb_demo_|cust_demo_|intake_)[^)]*\)/gi, '').trim())
    .filter(Boolean);
  return cleanedLines.join('\n').trim();
}

export function exportQuotationPdf(
  quotation: Quotation,
  options: { isDraftProposal?: boolean; isSynthetic?: boolean; branchName?: string } = {},
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 595.28
  const pageHeight = doc.internal.pageSize.getHeight(); // 841.89
  const marginX = 44;
  const contentWidth = pageWidth - marginX * 2;
  const rightEdge = pageWidth - marginX;

  const issueDate = new Date(quotation.quotationDate || Date.now()).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const validityDate = quotation.validityDate
    ? new Date(quotation.validityDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : '';
  const branchLabel = formatBranchLabel(quotation.branchId, options.branchName);
  const paymentTerms = quotation.paymentTerms?.trim() || 'Net 30';
  const customerNotes = sanitizeCustomerNotes(quotation.notes);

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 86, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('QUOTATION', marginX, 46);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(branchLabel, marginX, 64);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(quotation.quoteNumber, rightEdge, 44, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(`Date: ${issueDate}`, rightEdge, 62, { align: 'right' });

  // Two-column metadata summary card
  let y = 108;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, y, contentWidth, 68, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('PREPARED FOR', marginX + 14, y + 20);
  doc.text('QUOTE DETAILS', marginX + contentWidth / 2 + 12, y + 20);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  const custLines = doc.splitTextToSize(quotation.customerName || 'Customer', contentWidth / 2 - 26);
  doc.text(custLines.slice(0, 2), marginX + 14, y + 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Payment Terms: ${paymentTerms}`, marginX + contentWidth / 2 + 12, y + 38);
  doc.text(
    validityDate ? `Valid Until: ${validityDate}` : 'Currency: Ethiopian Birr (ETB)',
    marginX + contentWidth / 2 + 12,
    y + 53,
  );

  y += 92;

  // Table column positions
  const colSkuX = marginX + 8;
  const colDescX = marginX + 102;
  const descMaxWidth = 216;
  const colQtyRight = marginX + 356;
  const colUnitRight = marginX + 432;
  const colTotalRight = rightEdge - 8;

  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y, contentWidth, 26, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, y + 26, rightEdge, y + 26);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text('SKU', colSkuX, y + 16);
    doc.text('DESCRIPTION', colDescX, y + 16);
    doc.text('QTY', colQtyRight, y + 16, { align: 'right' });
    doc.text('UNIT PRICE', colUnitRight, y + 16, { align: 'right' });
    doc.text('LINE TOTAL', colTotalRight, y + 16, { align: 'right' });
    y += 26;
  };

  drawTableHeader();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);

  quotation.items.forEach((item, idx) => {
    const descLines = doc.splitTextToSize(item.name || item.sku, descMaxWidth);
    const rowHeight = Math.max(24, descLines.length * 12 + 12);

    if (y + rowHeight > pageHeight - 170) {
      doc.addPage();
      y = 48;
      drawTableHeader();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, contentWidth, rowHeight, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y + rowHeight, rightEdge, y + rowHeight);

    const textY = y + 15;
    doc.setTextColor(71, 85, 105);
    doc.text(item.sku || '—', colSkuX, textY);

    doc.setTextColor(15, 23, 42);
    doc.text(descLines, colDescX, textY);

    doc.setTextColor(51, 65, 85);
    doc.text(String(item.quantity), colQtyRight, textY, { align: 'right' });
    doc.text(formatEtb(item.unitPrice), colUnitRight, textY, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(formatEtb(item.lineTotal), colTotalRight, textY, { align: 'right' });
    doc.setFont('helvetica', 'normal');

    y += rowHeight;
  });

  // Ensure space for totals + notes + signatures
  if (y > pageHeight - 230) {
    doc.addPage();
    y = 48;
  }

  // Totals summary block
  y += 18;
  const totalsLeft = rightEdge - 220;
  const discountAmount = (quotation.subtotal * (quotation.discountPct || 0)) / 100;
  const deliveryFee = quotation.deliveryFee ?? 0;

  const drawSummaryRow = (label: string, value: string, muted = false) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(muted ? 100 : 51, muted ? 116 : 65, muted ? 139 : 85);
    doc.text(label, totalsLeft, y);
    doc.setTextColor(15, 23, 42);
    doc.text(value, rightEdge - 8, y, { align: 'right' });
    y += 18;
  };

  drawSummaryRow('Subtotal', formatEtb(quotation.subtotal));
  if ((quotation.discountPct || 0) > 0 && discountAmount > 0) {
    drawSummaryRow(`Discount (${quotation.discountPct}%)`, `-${formatEtb(discountAmount)}`);
  }
  if ((quotation.taxAmount || 0) > 0) {
    drawSummaryRow('VAT (15%)', formatEtb(quotation.taxAmount));
  }
  if (deliveryFee > 0) {
    drawSummaryRow('Delivery', formatEtb(deliveryFee));
  }

  y += 4;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(totalsLeft - 10, y - 14, 230, 30, 4, 4, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text('TOTAL', totalsLeft, y + 5);
  doc.text(formatEtb(quotation.totalAmount), rightEdge - 8, y + 5, { align: 'right' });
  y += 38;

  // Optional clean customer-facing notes
  if (customerNotes) {
    const noteLines = doc.splitTextToSize(customerNotes, contentWidth - 20);
    const notesHeight = noteLines.length * 12 + 28;
    if (y + notesHeight > pageHeight - 100) {
      doc.addPage();
      y = 48;
    }
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, y, contentWidth, notesHeight, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(100, 116, 139);
    doc.text('NOTES', marginX + 10, y + 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(noteLines, marginX + 10, y + 28);
    y += notesHeight + 20;
  }

  // Signature block positioned cleanly near bottom of last page
  const sigY = Math.max(y + 18, pageHeight - 96);
  if (sigY < pageHeight - 50) {
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, sigY, marginX + 155, sigY);
    doc.line(marginX + 185, sigY, marginX + 340, sigY);
    doc.line(rightEdge - 125, sigY, rightEdge, sigY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Authorized Signature', marginX, sigY + 12);
    doc.text('Customer Acceptance', marginX + 185, sigY + 12);
    doc.text('Date', rightEdge - 125, sigY + 12);
  }

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${quotation.quoteNumber} · ${branchLabel} · Page ${p} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 24,
      { align: 'center' },
    );
  }

  doc.save(`${quotation.quoteNumber}.pdf`);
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
