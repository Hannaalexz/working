import {
  buildSubmissionManifestMarkdown,
  isSubmissionDocFullyApproved,
  safeFilenameSlug,
  type SubmissionDocument,
  type SubmissionPackageMeta,
} from './submissionPackage.ts';

function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildDocumentHeaderBanner(doc: SubmissionDocument, meta: SubmissionPackageMeta): string {
  const approved = isSubmissionDocFullyApproved(doc);
  const statusLine = approved ? 'APPROVED FOR SUBMISSION' : 'DRAFT — NOT FULLY APPROVED';
  return [
    `---`,
    `title: ${doc.title}`,
    ...(meta.organization ? [`organization: ${meta.organization}`] : []),
    ...(meta.reference ? [`reference: ${meta.reference}`] : []),
    `version: v${doc.version}`,
    `status: ${statusLine}`,
    `updated: ${doc.updatedAt.slice(0, 10)}`,
    `---`,
    ``,
  ].join('\n');
}

export function exportSubmissionDocMarkdown(
  doc: SubmissionDocument,
  meta: SubmissionPackageMeta,
) {
  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const filename = `${prefix}_${safeFilenameSlug(doc.type)}_v${doc.version}.md`;
  const text = buildDocumentHeaderBanner(doc, meta) + doc.content;
  triggerBrowserDownload(new Blob([text], { type: 'text/markdown;charset=utf-8' }), filename);
}

export function exportSubmissionManifestMarkdown(
  docs: SubmissionDocument[],
  meta: SubmissionPackageMeta,
  approvedOnly: boolean,
) {
  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const dateStr = new Date().toISOString().slice(0, 10);
  const md = buildSubmissionManifestMarkdown(meta, docs, approvedOnly);
  triggerBrowserDownload(
    new Blob([md], { type: 'text/markdown;charset=utf-8' }),
    `${prefix}_SUBMISSION_INDEX_${dateStr}.md`,
  );
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/__(.+?)__/g, '$1');
}

async function renderSubmissionDocToPdfBytes(
  doc: SubmissionDocument,
  meta: SubmissionPackageMeta,
): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;
  const approved = isSubmissionDocFullyApproved(doc);

  // Header band
  pdf.setFillColor(57, 38, 144);
  pdf.rect(0, 0, pageWidth, 84, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(15);
  pdf.text(doc.title, margin, 36, { maxWidth: contentWidth - 130 });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  const subParts = [
    meta.organization || meta.solutionTitle,
    meta.reference ? `Ref: ${meta.reference}` : null,
    meta.deadline ? `Due: ${meta.deadline}` : null,
  ].filter(Boolean);
  pdf.text(subParts.join('  ·  ') || 'Submission Document', margin, 56, {
    maxWidth: contentWidth - 130,
  });

  // Status badge pill on top right
  pdf.setFillColor(approved ? 8 : 164, approved ? 121 : 84, approved ? 97 : 11);
  pdf.roundedRect(pageWidth - margin - 118, 26, 118, 22, 4, 4, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text(
    approved ? 'APPROVED' : 'DRAFT - REVIEW',
    pageWidth - margin - 59,
    40,
    { align: 'center' },
  );
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.text(`Version v${doc.version}  ·  ${doc.updatedAt.slice(0, 10)}`, pageWidth - margin, 62, {
    align: 'right',
  });

  let y = 112;
  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 52) {
      pdf.addPage();
      y = 52;
    }
  };

  // Watermark notice if not fully approved
  if (!approved) {
    pdf.setFillColor(255, 243, 217);
    pdf.roundedRect(margin, y, contentWidth, 24, 4, 4, 'F');
    pdf.setTextColor(164, 84, 11);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text(
      'DRAFT DOCUMENT — Pending full Technical, Commercial, and Management approval before final submission.',
      margin + 10,
      y + 15,
    );
    y += 38;
  }

  let inCodeBlock = false;
  const rawLines = doc.content.split(/\r?\n/);

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      y += 4;
      continue;
    }

    if (inCodeBlock) {
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(7.8);
      pdf.setTextColor(40, 50, 75);
      const wrapped = pdf.splitTextToSize(rawLine || ' ', contentWidth - 16) as string[];
      ensureSpace(wrapped.length * 10 + 4);
      pdf.setFillColor(244, 246, 251);
      pdf.rect(margin, y - 9, contentWidth, wrapped.length * 10 + 4, 'F');
      for (const wl of wrapped) {
        pdf.text(wl, margin + 8, y);
        y += 10;
      }
      continue;
    }

    if (!trimmed) {
      y += 7;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      ensureSpace(26);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(14);
      pdf.setTextColor(23, 33, 62);
      const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(2)), contentWidth) as string[];
      for (const wl of wrapped) {
        pdf.text(wl, margin, y);
        y += 18;
      }
      pdf.setDrawColor(210, 218, 232);
      pdf.line(margin, y - 10, pageWidth - margin, y - 10);
      y += 4;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      ensureSpace(24);
      y += 4;
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(11.5);
      pdf.setTextColor(57, 45, 164);
      const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(3)), contentWidth) as string[];
      for (const wl of wrapped) {
        pdf.text(wl, margin, y);
        y += 15;
      }
      continue;
    }

    if (trimmed.startsWith('### ')) {
      ensureSpace(20);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(10);
      pdf.setTextColor(23, 33, 62);
      const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(4)), contentWidth) as string[];
      for (const wl of wrapped) {
        pdf.text(wl, margin, y);
        y += 13;
      }
      continue;
    }

    if (trimmed.startsWith('|')) {
      // Skip separator row like |---|---|
      if (/^\|[\s:-]+\|/.test(trimmed) && !/[a-zA-Z0-9]/.test(trimmed)) continue;
      const cells = trimmed
        .split('|')
        .slice(1, -1)
        .map((c) => stripInlineMarkdown(c.trim()));
      const lineText = cells.join('   |   ');
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(8.2);
      pdf.setTextColor(57, 70, 100);
      const wrapped = pdf.splitTextToSize(lineText, contentWidth - 10) as string[];
      ensureSpace(wrapped.length * 11 + 4);
      pdf.setFillColor(248, 249, 253);
      pdf.rect(margin, y - 9, contentWidth, wrapped.length * 11 + 3, 'F');
      for (const wl of wrapped) {
        pdf.text(wl, margin + 5, y);
        y += 11;
      }
      y += 2;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(57, 70, 100);
      const body = stripInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''));
      const wrapped = pdf.splitTextToSize(`•  ${body}`, contentWidth - 12) as string[];
      ensureSpace(wrapped.length * 13);
      for (const wl of wrapped) {
        pdf.text(wl, margin + 8, y);
        y += 13;
      }
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      ensureSpace(12);
      pdf.setDrawColor(223, 229, 241);
      pdf.line(margin, y, pageWidth - margin, y);
      y += 8;
      continue;
    }

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    pdf.setTextColor(57, 70, 100);
    const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed), contentWidth) as string[];
    ensureSpace(wrapped.length * 13);
    for (const wl of wrapped) {
      pdf.text(wl, margin, y);
      y += 13;
    }
  }

  // Approval footer block
  ensureSpace(64);
  y += 14;
  pdf.setDrawColor(210, 218, 232);
  pdf.line(margin, y, pageWidth - margin, y);
  y += 16;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(23, 33, 62);
  pdf.text('Review & Approval Record', margin, y);
  y += 13;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.2);
  pdf.setTextColor(89, 104, 135);
  for (const stage of ['technical', 'commercial', 'management'] as const) {
    const rev = doc.reviews[stage];
    const label = stage.charAt(0).toUpperCase() + stage.slice(1);
    const summary =
      rev.status === 'approved'
        ? `Approved${rev.reviewerName ? ` by ${rev.reviewerName}` : ''}${rev.reviewedAt ? ` (${rev.reviewedAt.slice(0, 10)})` : ''}`
        : rev.status === 'changes-requested'
          ? `Changes requested${rev.comment ? ` — ${rev.comment}` : ''}`
          : 'Pending review';
    pdf.text(`${label}: ${summary}`, margin, y);
    y += 12;
  }

  // Page numbers
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(120, 130, 155);
    pdf.text(
      `Submission Package  ·  ${doc.title}  ·  Page ${p} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 24,
      { align: 'center' },
    );
  }

  return new Uint8Array(pdf.output('arraybuffer'));
}

export async function exportSubmissionDocPdf(
  doc: SubmissionDocument,
  meta: SubmissionPackageMeta,
) {
  const bytes = await renderSubmissionDocToPdfBytes(doc, meta);
  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const filename = `${prefix}_${safeFilenameSlug(doc.type)}_v${doc.version}.pdf`;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  triggerBrowserDownload(new Blob([copy], { type: 'application/pdf' }), filename);
}

export async function exportSubmissionPackageZip(
  docs: SubmissionDocument[],
  meta: SubmissionPackageMeta,
  options: { approvedOnly: boolean; includeManifest?: boolean },
): Promise<{ exportedCount: number; filename: string }> {
  const selected = docs.filter(
    (d) => d.includedInPackage && (!options.approvedOnly || isSubmissionDocFullyApproved(d)),
  );
  if (selected.length === 0) {
    return { exportedCount: 0, filename: '' };
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const pdfFolder = zip.folder('pdf');
  const mdFolder = zip.folder('markdown');

  for (let i = 0; i < selected.length; i += 1) {
    const doc = selected[i];
    const num = String(i + 1).padStart(2, '0');
    const base = `${num}_${safeFilenameSlug(doc.type)}_v${doc.version}`;
    const pdfBytes = await renderSubmissionDocToPdfBytes(doc, meta);
    pdfFolder?.file(`${base}.pdf`, pdfBytes);
    mdFolder?.file(`${base}.md`, buildDocumentHeaderBanner(doc, meta) + doc.content);
  }

  if (options.includeManifest !== false) {
    zip.file(
      'SUBMISSION_INDEX.md',
      buildSubmissionManifestMarkdown(meta, docs, options.approvedOnly),
    );
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const dateStr = new Date().toISOString().slice(0, 10);
  const tag = options.approvedOnly ? 'APPROVED' : 'PACKAGE';
  const filename = `${prefix}_SUBMISSION_${tag}_${dateStr}.zip`;
  triggerBrowserDownload(blob, filename);
  return { exportedCount: selected.length, filename };
}

export function exportCombinedSubmissionMarkdown(
  docs: SubmissionDocument[],
  meta: SubmissionPackageMeta,
  options: { approvedOnly: boolean },
): { exportedCount: number; filename: string } {
  const selected = docs.filter(
    (d) => d.includedInPackage && (!options.approvedOnly || isSubmissionDocFullyApproved(d)),
  );
  if (selected.length === 0) {
    return { exportedCount: 0, filename: '' };
  }
  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const dateStr = new Date().toISOString().slice(0, 10);
  const tag = options.approvedOnly ? 'APPROVED' : 'COMBINED';
  const toc = [
    `# ${meta.solutionTitle || 'Bid Submission Package'}`,
    '',
    ...(meta.organization ? [`- **Customer / Organization:** ${meta.organization}`] : []),
    ...(meta.reference ? [`- **Reference:** ${meta.reference}`] : []),
    ...(meta.deadline ? [`- **Deadline:** ${meta.deadline}`] : []),
    `- **Generated:** ${dateStr}`,
    `- **Documents Included:** ${selected.length}`,
    '',
    '## Contents',
    ...selected.map((doc, idx) => `${idx + 1}. ${doc.title} (v${doc.version})`),
    '',
    '---',
    '',
  ].join('\n');

  const body = selected
    .map((doc, idx) => {
      const status = isSubmissionDocFullyApproved(doc) ? 'APPROVED' : 'DRAFT';
      return [
        `## Document ${idx + 1}: ${doc.title} (${status} · v${doc.version})`,
        '',
        doc.content.trim(),
        '',
        '---',
        '',
      ].join('\n');
    })
    .join('\n');

  const filename = `${prefix}_ALL_DOCS_${tag}_${dateStr}.md`;
  triggerBrowserDownload(
    new Blob([toc + body], { type: 'text/markdown;charset=utf-8' }),
    filename,
  );
  return { exportedCount: selected.length, filename };
}

export async function exportCombinedSubmissionPdf(
  docs: SubmissionDocument[],
  meta: SubmissionPackageMeta,
  options: { approvedOnly: boolean },
): Promise<{ exportedCount: number; filename: string }> {
  const selected = docs.filter(
    (d) => d.includedInPackage && (!options.approvedOnly || isSubmissionDocFullyApproved(d)),
  );
  if (selected.length === 0) {
    return { exportedCount: 0, filename: '' };
  }

  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;
  const dateStr = new Date().toISOString().slice(0, 10);

  // Cover page
  pdf.setFillColor(57, 38, 144);
  pdf.rect(0, 0, pageWidth, 165, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(22);
  pdf.text(meta.solutionTitle || 'Bid Submission Package', margin, 74, {
    maxWidth: contentWidth,
  });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(11);
  const coverSub = [
    meta.organization ? `Prepared for: ${meta.organization}` : null,
    meta.reference ? `Ref: ${meta.reference}` : null,
    meta.deadline ? `Deadline: ${meta.deadline}` : null,
  ].filter(Boolean);
  pdf.text(coverSub.join('  ·  ') || 'Combined Submission Package', margin, 118, {
    maxWidth: contentWidth,
  });
  pdf.setFontSize(9.5);
  pdf.text(`Generated ${dateStr}  ·  ${selected.length} document${selected.length === 1 ? '' : 's'}`, margin, 140);

  let coverY = 212;
  pdf.setTextColor(23, 33, 62);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13);
  pdf.text('Enclosed Documents', margin, coverY);
  coverY += 20;
  pdf.setDrawColor(210, 218, 232);
  pdf.line(margin, coverY - 8, pageWidth - margin, coverY - 8);

  for (let i = 0; i < selected.length; i += 1) {
    const doc = selected[i];
    const approved = isSubmissionDocFullyApproved(doc);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(23, 33, 62);
    pdf.text(`${i + 1}.  ${doc.title}`, margin, coverY);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(approved ? 8 : 164, approved ? 121 : 84, approved ? 97 : 11);
    pdf.text(approved ? 'Approved' : 'Draft', pageWidth - margin, coverY, { align: 'right' });
    coverY += 22;
  }

  // Render each document onto fresh pages
  for (let i = 0; i < selected.length; i += 1) {
    const doc = selected[i];
    const approved = isSubmissionDocFullyApproved(doc);
    pdf.addPage();

    pdf.setFillColor(57, 38, 144);
    pdf.rect(0, 0, pageWidth, 64, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text(`${i + 1}. ${doc.title}`, margin, 36, { maxWidth: contentWidth - 110 });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.text(approved ? 'APPROVED' : `DRAFT · v${doc.version}`, pageWidth - margin, 36, {
      align: 'right',
    });

    let y = 92;
    const ensureSpace = (needed: number) => {
      if (y + needed > pageHeight - 48) {
        pdf.addPage();
        y = 52;
      }
    };

    const rawLines = doc.content.split(/\r?\n/);
    let inCodeBlock = false;
    for (const rawLine of rawLines) {
      const trimmed = rawLine.trim();
      if (trimmed.startsWith('```')) {
        inCodeBlock = !inCodeBlock;
        y += 4;
        continue;
      }
      if (inCodeBlock) {
        pdf.setFont('courier', 'normal');
        pdf.setFontSize(7.8);
        pdf.setTextColor(40, 50, 75);
        const wrapped = pdf.splitTextToSize(rawLine || ' ', contentWidth - 16) as string[];
        ensureSpace(wrapped.length * 10 + 4);
        pdf.setFillColor(244, 246, 251);
        pdf.rect(margin, y - 9, contentWidth, wrapped.length * 10 + 4, 'F');
        for (const wl of wrapped) {
          pdf.text(wl, margin + 8, y);
          y += 10;
        }
        continue;
      }
      if (!trimmed) {
        y += 6;
        continue;
      }
      if (trimmed.startsWith('# ')) {
        ensureSpace(24);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(13.5);
        pdf.setTextColor(23, 33, 62);
        const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(2)), contentWidth) as string[];
        for (const wl of wrapped) {
          pdf.text(wl, margin, y);
          y += 17;
        }
        pdf.setDrawColor(210, 218, 232);
        pdf.line(margin, y - 9, pageWidth - margin, y - 9);
        y += 3;
        continue;
      }
      if (trimmed.startsWith('## ')) {
        ensureSpace(22);
        y += 4;
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(57, 45, 164);
        const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(3)), contentWidth) as string[];
        for (const wl of wrapped) {
          pdf.text(wl, margin, y);
          y += 14;
        }
        continue;
      }
      if (trimmed.startsWith('### ')) {
        ensureSpace(18);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(9.8);
        pdf.setTextColor(23, 33, 62);
        const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed.slice(4)), contentWidth) as string[];
        for (const wl of wrapped) {
          pdf.text(wl, margin, y);
          y += 13;
        }
        continue;
      }
      if (trimmed.startsWith('|')) {
        if (/^\|[\s:-]+\|/.test(trimmed) && !/[a-zA-Z0-9]/.test(trimmed)) continue;
        const cells = trimmed
          .split('|')
          .slice(1, -1)
          .map((c) => stripInlineMarkdown(c.trim()));
        const lineText = cells.join('   |   ');
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.2);
        pdf.setTextColor(57, 70, 100);
        const wrapped = pdf.splitTextToSize(lineText, contentWidth - 10) as string[];
        ensureSpace(wrapped.length * 11 + 4);
        pdf.setFillColor(248, 249, 253);
        pdf.rect(margin, y - 9, contentWidth, wrapped.length * 11 + 3, 'F');
        for (const wl of wrapped) {
          pdf.text(wl, margin + 5, y);
          y += 11;
        }
        y += 2;
        continue;
      }
      if (/^[-*]\s+/.test(trimmed)) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9.3);
        pdf.setTextColor(57, 70, 100);
        const body = stripInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''));
        const wrapped = pdf.splitTextToSize(`•  ${body}`, contentWidth - 12) as string[];
        ensureSpace(wrapped.length * 13);
        for (const wl of wrapped) {
          pdf.text(wl, margin + 8, y);
          y += 13;
        }
        continue;
      }
      if (/^---+$/.test(trimmed)) {
        ensureSpace(10);
        pdf.setDrawColor(223, 229, 241);
        pdf.line(margin, y, pageWidth - margin, y);
        y += 8;
        continue;
      }
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.3);
      pdf.setTextColor(57, 70, 100);
      const wrapped = pdf.splitTextToSize(stripInlineMarkdown(trimmed), contentWidth) as string[];
      ensureSpace(wrapped.length * 13);
      for (const wl of wrapped) {
        pdf.text(wl, margin, y);
        y += 13;
      }
    }
  }

  // Continuous page numbers across the combined package
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(120, 130, 155);
    pdf.text(
      `${meta.solutionTitle || 'Submission Package'}  ·  Page ${p} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 24,
      { align: 'center' },
    );
  }

  const prefix = meta.reference ? safeFilenameSlug(meta.reference) : safeFilenameSlug(meta.solutionTitle, 'Proposal');
  const tag = options.approvedOnly ? 'APPROVED' : 'COMBINED';
  const filename = `${prefix}_ALL_DOCS_${tag}_${dateStr}.pdf`;
  const bytes = new Uint8Array(pdf.output('arraybuffer'));
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  triggerBrowserDownload(new Blob([copy], { type: 'application/pdf' }), filename);
  return { exportedCount: selected.length, filename };
}

