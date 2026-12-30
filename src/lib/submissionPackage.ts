export type SubmissionDocumentType =
  | 'technical-proposal'
  | 'compliance-matrix'
  | 'solution-architecture'
  | 'cover-letter'
  | 'boq-schedule';

export type SubmissionReviewStage = 'technical' | 'commercial' | 'management';

export type SubmissionReviewStatus = 'pending' | 'approved' | 'changes-requested';

export interface SubmissionStageReview {
  status: SubmissionReviewStatus;
  reviewerName?: string;
  reviewedAt?: string;
  comment?: string;
}

export interface SubmissionDocumentComment {
  id: string;
  authorName: string;
  stage?: SubmissionReviewStage;
  text: string;
  createdAt: string;
}

export interface SubmissionDocument {
  id: string;
  type: SubmissionDocumentType;
  title: string;
  description: string;
  includedInPackage: boolean;
  version: number;
  content: string;
  analysisMode: 'gemini-live' | 'deterministic-fallback';
  generatedAt: string;
  updatedAt: string;
  editedSinceApproval?: boolean;
  reviews: Record<SubmissionReviewStage, SubmissionStageReview>;
  comments: SubmissionDocumentComment[];
}

export interface SubmissionPackageMeta {
  solutionTitle: string;
  organization?: string;
  reference?: string;
  deadline?: string;
  sourceType: 'rfp' | 'tender' | 'text-request' | string;
  complianceStatus?: string;
  compatibilityStatus?: string;
  preparedByName?: string;
  isSynthetic?: boolean;
}

export const SUBMISSION_REVIEW_STAGES: Array<{
  id: SubmissionReviewStage;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'technical',
    label: 'Technical Review',
    shortLabel: 'T',
    description: 'Check specs, compatibility, and that all RFP requirements are met.',
  },
  {
    id: 'commercial',
    label: 'Commercial Review',
    shortLabel: 'C',
    description: 'Check quantities, warranty terms, and that no prices are included.',
  },
  {
    id: 'management',
    label: 'Management Review',
    shortLabel: 'M',
    description: 'Final approval before downloading and sending the bid package.',
  },
];

export const SUBMISSION_DOCUMENT_META: Array<{
  type: SubmissionDocumentType;
  title: string;
  shortLabel: string;
  description: string;
  requiredByDefault: boolean;
}> = [
  {
    type: 'cover-letter',
    title: 'Executive Cover Letter',
    shortLabel: 'Cover Letter',
    description: 'Formal transmittal letter addressed to the procuring organization with tender reference and package summary.',
    requiredByDefault: true,
  },
  {
    type: 'technical-proposal',
    title: 'Technical Proposal',
    shortLabel: 'Technical Proposal',
    description: 'Full narrative covering executive summary, proposed solution, delivery approach, warranty, and support.',
    requiredByDefault: true,
  },
  {
    type: 'compliance-matrix',
    title: 'Compliance Matrix',
    shortLabel: 'Compliance Matrix',
    description: 'Requirement-by-requirement response table mapped to catalog products, SKUs, and evidence.',
    requiredByDefault: true,
  },
  {
    type: 'solution-architecture',
    title: 'Solution Architecture',
    shortLabel: 'Architecture',
    description: 'Logical architecture layout, group breakdown, power & UPS sizing, rack fit, and connectivity notes.',
    requiredByDefault: true,
  },
  {
    type: 'boq-schedule',
    title: 'Bill of Quantities (BOQ) Schedule',
    shortLabel: 'BOQ Schedule',
    description: 'Clean itemized schedule of proposed equipment, quantities, models, SKUs, and warranties.',
    requiredByDefault: true,
  },
];

export function createEmptySubmissionReviews(): Record<SubmissionReviewStage, SubmissionStageReview> {
  return {
    technical: { status: 'pending' },
    commercial: { status: 'pending' },
    management: { status: 'pending' },
  };
}

export function isSubmissionDocFullyApproved(doc: SubmissionDocument): boolean {
  if (doc.editedSinceApproval) return false;
  return (
    doc.reviews.technical.status === 'approved' &&
    doc.reviews.commercial.status === 'approved' &&
    doc.reviews.management.status === 'approved'
  );
}

export function getSubmissionDocOverallStatus(
  doc: SubmissionDocument,
): 'approved' | 'changes-requested' | 'in-review' | 'draft' {
  const statuses = [
    doc.reviews.technical.status,
    doc.reviews.commercial.status,
    doc.reviews.management.status,
  ];
  if (isSubmissionDocFullyApproved(doc)) return 'approved';
  if (statuses.includes('changes-requested')) return 'changes-requested';
  if (statuses.includes('approved')) return 'in-review';
  return 'draft';
}

export function getSubmissionPackageSummary(docs: SubmissionDocument[]) {
  const included = docs.filter((d) => d.includedInPackage);
  let approved = 0;
  let inReview = 0;
  let changesRequested = 0;
  let draft = 0;

  for (const doc of included) {
    const status = getSubmissionDocOverallStatus(doc);
    if (status === 'approved') approved += 1;
    else if (status === 'changes-requested') changesRequested += 1;
    else if (status === 'in-review') inReview += 1;
    else draft += 1;
  }

  return {
    total: docs.length,
    included: included.length,
    approved,
    inReview,
    changesRequested,
    draft,
    readyForFinalExport: included.length > 0 && approved === included.length,
  };
}

export function safeFilenameSlug(value: string, fallback = 'document'): string {
  const cleaned = value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return cleaned || fallback;
}

export function countDocumentWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function estimateDocumentPages(text: string): number {
  const words = countDocumentWords(text);
  if (words === 0) return 1;
  return Math.max(1, Math.ceil(words / 320));
}

export function extractDocumentSections(text: string): Array<{ id: string; title: string }> {
  const sections: Array<{ id: string; title: string }> = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('## ')) continue;
    const title = trimmed.slice(3).replace(/\*\*/g, '').trim();
    if (!title) continue;
    const base = safeFilenameSlug(title, 'section').toLowerCase();
    let id = `doc-sec-${base}`;
    let n = 2;
    while (seen.has(id)) {
      id = `doc-sec-${base}-${n}`;
      n += 1;
    }
    seen.add(id);
    sections.push({ id, title });
  }
  return sections;
}

export function buildSubmissionManifestMarkdown(
  meta: SubmissionPackageMeta,
  docs: SubmissionDocument[],
  approvedOnly: boolean,
): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const selected = docs.filter((d) =>
    d.includedInPackage && (!approvedOnly || isSubmissionDocFullyApproved(d)),
  );
  const lines: string[] = [
    `# Submission Package Index`,
    ``,
    `- **Title:** ${meta.solutionTitle || 'Untitled Tender Solution'}`,
    ...(meta.organization ? [`- **Organization:** ${meta.organization}`] : []),
    ...(meta.reference ? [`- **Reference:** ${meta.reference}`] : []),
    ...(meta.deadline ? [`- **Submission Deadline:** ${meta.deadline}`] : []),
    `- **Workflow:** ${meta.sourceType === 'rfp' ? 'RFP Bid Package (No Quotation Issued)' : meta.sourceType === 'tender' ? 'Tender Submission Package (No Quotation Issued)' : 'Solution Package'}`,
    `- **Compliance Status:** ${meta.complianceStatus || 'Not checked'}`,
    `- **Compatibility Status:** ${meta.compatibilityStatus || 'Not checked'}`,
    `- **Export Mode:** ${approvedOnly ? 'Approved documents only' : 'Includes draft / unapproved documents'}`,
    `- **Exported On:** ${dateStr}`,
    ...(meta.preparedByName ? [`- **Prepared By:** ${meta.preparedByName}`] : []),
    ...(meta.isSynthetic ? [`- **Data Notice:** Contains synthetic demo catalog data for testing only.`] : []),
    ``,
    `## Included Documents (${selected.length})`,
    ``,
    `| # | Document | Version | Status | Technical | Commercial | Management |`,
    `|---|----------|---------|--------|-----------|------------|------------|`,
  ];

  selected.forEach((doc, idx) => {
    const overall = getSubmissionDocOverallStatus(doc);
    const fmt = (s: SubmissionStageReview) =>
      s.status === 'approved'
        ? `Approved${s.reviewerName ? ` (${s.reviewerName})` : ''}`
        : s.status === 'changes-requested'
          ? 'Changes requested'
          : 'Pending';
    lines.push(
      `| ${idx + 1} | ${doc.title} | v${doc.version} | ${overall} | ${fmt(doc.reviews.technical)} | ${fmt(doc.reviews.commercial)} | ${fmt(doc.reviews.management)} |`,
    );
  });

  if (selected.length === 0) {
    lines.push(`| - | No documents matched export criteria | - | - | - | - | - |`);
  }

  lines.push(
    ``,
    `## Notes & Disclaimer`,
    ``,
    `- All product specifications and SKUs are grounded in the authorized product catalog.`,
    `- Final bid documents should always be verified against official manufacturer datasheets and the procuring entity's tender terms before submission.`,
  );

  return lines.join('\n');
}
