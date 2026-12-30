import type {
  KnowledgeCategory,
  KnowledgeDoc,
  KnowledgeDocumentScope,
  KnowledgeResourceGroup,
} from '../types/enterprise.ts';

export const PRODUCT_DOC_CATEGORIES: KnowledgeCategory[] = [
  'Product Datasheet',
  'Product Catalogue',
  'Product Manual',
  'Installation Guide',
  'Troubleshooting Guide',
  'Warranty Policy',
  'Technical Certificate',
  'Technical Standard',
  'General Reference',
  'Other',
];

export const COMMERCIAL_RESOURCE_CATEGORIES: KnowledgeCategory[] = [
  'Pricing Policy',
  'Sales Playbook',
  'Warranty Policy',
  'Service SOP',
];

export const CUSTOMER_REQUIREMENT_CATEGORIES: KnowledgeCategory[] = [
  'Customer RFP',
  'Customer RFQ',
  'Customer Requirements',
  'Clarification Document',
];

export const DOCUMENT_SCOPE_OPTIONS: Array<{
  value: KnowledgeDocumentScope;
  label: string;
  description: string;
}> = [
  {
    value: 'general-reference',
    label: 'General reference',
    description: 'Standards, guides, or educational material not tied to any specific product.',
  },
  {
    value: 'product-category',
    label: 'Product category',
    description: 'Applies broadly to a product family or category (e.g., all UPS units or printers).',
  },
  {
    value: 'multiple-products',
    label: 'Multiple products',
    description: 'Covers several catalogue products (e.g., a comparison sheet or series datasheet).',
  },
  {
    value: 'specific-product',
    label: 'Specific product',
    description: 'Describes one exact product or model in the catalogue.',
  },
  {
    value: 'supplier-portfolio',
    label: 'Supplier / manufacturer reference',
    description: 'Manufacturer portfolio, warranty policy, or catalogue covering a vendor range.',
  },
];

export function deriveResourceGroup(
  category: KnowledgeCategory,
  explicit?: KnowledgeResourceGroup,
): KnowledgeResourceGroup {
  if (explicit) return explicit;
  if (CUSTOMER_REQUIREMENT_CATEGORIES.includes(category)) {
    return 'customer-requirements';
  }
  if (
    category === 'Pricing Policy' ||
    category === 'Sales Playbook' ||
    category === 'Service SOP'
  ) {
    return 'commercial-resources';
  }
  return 'product-docs';
}

export function derivePlainProcessingStatus(
  doc: Pick<
    KnowledgeDoc,
    | 'status'
    | 'extractionStatus'
    | 'embeddingStatus'
    | 'indexingStatus'
    | 'chunkCount'
    | 'errorMessage'
    | 'embeddingError'
    | 'isArchived'
  >,
): {
  label:
    | 'Archived'
    | 'Uploaded'
    | 'Extracting'
    | 'Needs Review'
    | 'Ready for Search'
    | 'Keyword Search Only'
    | 'Embedding Pending'
    | 'Indexing'
    | 'Indexed'
    | 'Failed — Retry Available';
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  detail?: string;
} {
  if (doc.isArchived) {
    return {
      label: 'Archived',
      tone: 'neutral',
      detail: 'Hidden from active search by default; history retained.',
    };
  }
  if (doc.extractionStatus === 'needs-ocr') {
    return {
      label: 'Failed — Retry Available',
      tone: 'danger',
      detail: 'Scanned/image-only PDF detected — OCR required before indexing.',
    };
  }
  if (doc.status === 'failed' || doc.extractionStatus === 'failed') {
    return {
      label: 'Failed — Retry Available',
      tone: 'danger',
      detail: doc.errorMessage || 'Extraction failed. Check file or retry processing.',
    };
  }
  if (doc.extractionStatus === 'extracting') {
    return { label: 'Extracting', tone: 'info', detail: 'Extracting text and page references.' };
  }
  if (doc.indexingStatus === 'indexing' || doc.embeddingStatus === 'indexing') {
    return { label: 'Indexing', tone: 'info', detail: 'Building search chunks and vectors.' };
  }
  if (doc.status === 'pending') {
    return { label: 'Uploaded', tone: 'info', detail: 'Waiting for extraction and indexing.' };
  }
  if (doc.embeddingStatus === 'failed') {
    return {
      label: 'Keyword Search Only',
      tone: 'danger',
      detail: doc.embeddingError
        ? `Embeddings failed (${doc.embeddingError}). Keyword search still works; retry embeddings safely.`
        : 'Embedding generation failed; keyword search still works.',
    };
  }
  if (doc.embeddingStatus === 'pending') {
    return {
      label: 'Embedding Pending',
      tone: 'warning',
      detail: 'Text and chunks are ready; vector embeddings have not been generated yet.',
    };
  }
  if (doc.status === 'outdated' || doc.indexingStatus === 'outdated') {
    return {
      label: 'Needs Review',
      tone: 'warning',
      detail: doc.errorMessage || 'Embedding configuration changed; re-index recommended.',
    };
  }
  if (doc.indexingStatus === 'hybrid-indexed' || doc.embeddingStatus === 'indexed') {
    return { label: 'Indexed', tone: 'success', detail: 'Ready for keyword and semantic search.' };
  }
  if ((doc.chunkCount ?? 0) > 0) {
    return {
      label: 'Keyword Search Only',
      tone: 'info',
      detail: 'Extracted and searchable by keywords (0 vectors generated).',
    };
  }
  return { label: 'Ready for Search', tone: 'info' };
}

export interface RfpRfqClassificationResult {
  category: 'Customer RFP' | 'Customer RFQ';
  targetMenu: 'RFP Documents' | 'RFQ Documents';
  confidence: 'high' | 'medium' | 'fallback';
  reason: string;
}

/**
 * Classifies an uploaded customer procurement document as either Customer RFP
 * (checklist & bid document preparation, no quotation) or Customer RFQ
 * (editable quotation workflow) using both filename and extracted text.
 */
export function classifyRfpOrRfq(
  text: string,
  filename = '',
): RfpRfqClassificationResult {
  const cleanName = String(filename || '').toLowerCase();
  const cleanText = String(text || '').slice(0, 8000).toLowerCase();

  let rfpScore = 0;
  let rfqScore = 0;
  const rfpReasons: string[] = [];
  const rfqReasons: string[] = [];

  if (/\brfp\b|request[_\s-]*for[_\s-]*proposal/i.test(cleanName)) {
    rfpScore += 8;
    rfpReasons.push('filename mentions RFP');
  }
  if (/\brfq\b|request[_\s-]*for[_\s-]*quot/i.test(cleanName)) {
    rfqScore += 8;
    rfqReasons.push('filename mentions RFQ');
  }

  if (/\brequest\s+for\s+proposals?\b/.test(cleanText)) {
    rfpScore += 6;
    rfpReasons.push('contains "Request for Proposal"');
  }
  if (/\brequest\s+for\s+quot(?:ation|e)s?\b/.test(cleanText)) {
    rfqScore += 6;
    rfqReasons.push('contains "Request for Quotation"');
  }
  if (/\brfp\b/.test(cleanText)) {
    rfpScore += 4;
    if (!rfpReasons.length) rfpReasons.push('references RFP');
  }
  if (/\brfq\b/.test(cleanText)) {
    rfqScore += 4;
    if (!rfqReasons.length) rfqReasons.push('references RFQ');
  }

  if (/\b(?:technical\s+proposal|bid\s+(?:document|evaluation|submission|bond)|evaluation\s+criteria|terms\s+of\s+reference)\b/.test(cleanText)) {
    rfpScore += 3;
    rfpReasons.push('bid/proposal language');
  }
  if (/\b(?:mandatory\s+compliance|scope\s+of\s+supply|req-\d{2})\b/.test(cleanText)) {
    rfpScore += 2;
    if (!rfpReasons.length) rfpReasons.push('structured RFP requirements');
  }
  if (/\b(?:unit\s+price|proforma|price\s+quote|pricing\s+schedule|quote\s+validity|requested\s+line\s+items)\b/.test(cleanText)) {
    rfqScore += 3;
    rfqReasons.push('pricing/quotation line-item language');
  }

  if (rfpScore > rfqScore) {
    return {
      category: 'Customer RFP',
      targetMenu: 'RFP Documents',
      confidence: rfpScore >= 6 ? 'high' : 'medium',
      reason: rfpReasons.slice(0, 2).join('; ') || 'Matched RFP indicators',
    };
  }
  if (rfqScore > rfpScore) {
    return {
      category: 'Customer RFQ',
      targetMenu: 'RFQ Documents',
      confidence: rfqScore >= 6 ? 'high' : 'medium',
      reason: rfqReasons.slice(0, 2).join('; ') || 'Matched RFQ indicators',
    };
  }
  return {
    category: 'Customer RFQ',
    targetMenu: 'RFQ Documents',
    confidence: 'fallback',
    reason: 'No explicit RFP or RFQ keywords detected; defaulted to RFQ Documents (you can switch it anytime)',
  };
}

export interface DatasheetDetectionResult {
  isDatasheet: boolean;
  confidence: 'high' | 'medium' | 'none';
  reason: string;
}

/**
 * Detects whether an uploaded file looks like a product datasheet/brochure/manual
 * rather than a customer RFP or RFQ procurement request.
 */
export function detectProductDatasheet(
  text: string,
  filename = '',
): DatasheetDetectionResult {
  const cleanName = String(filename || '').toLowerCase();
  const cleanText = String(text || '').slice(0, 8000).toLowerCase();

  // Explicit procurement terms win over datasheet words (e.g., an RFP that asks for datasheets)
  const hasExplicitProcurement =
    /\brfp\b|\brfq\b|request[_\s-]for[_\s-](?:proposal|quot)/i.test(cleanName) ||
    /\brequest\s+for\s+(?:proposals?|quot(?:ation|e)s?)\b|\b(?:bid\s+submission|proforma\s+invoice|quote\s+validity|submission\s+deadline|tender\s+ref(?:erence)?)\b/.test(
      cleanText,
    );
  if (hasExplicitProcurement) {
    return { isDatasheet: false, confidence: 'none', reason: 'explicit RFP/RFQ document' };
  }

  const reasons: string[] = [];
  let score = 0;

  if (/\b(data[_\s-]*sheet|spec[_\s-]*sheet|brochure|catalog(?:ue)?|product[_\s-]*manual|user[_\s-]*guide|quick[_\s-]*start)\b/.test(cleanName)) {
    score += 8;
    reasons.push('filename indicates product datasheet/manual');
  }
  if (/\b(technical\s+specifications?|product\s+data\s*sheet|specification\s+sheet|key\s+features\s*(?:&|and)\s*specifications?|hardware\s+specifications?)\b/.test(cleanText)) {
    score += 5;
    reasons.push('contains technical specification sections');
  }

  const specFieldHits = [
    /\bpart\s*number\b|\bsku\b/,
    /\bmodel\s*(?:number|no\.?)?\b/,
    /\bpower\s+(?:consumption|supply|rating|input)\b|\bwatt(?:age|s)?\b|\bvac\b/,
    /\bdimensions?\b|\bweight\b|\bform\s+factor\b/,
    /\boperating\s+temperature\b|\bhumidity\b/,
    /\bprint\s+speed\b|\bresolution\b|\bduty\s+cycle\b|\bpage\s+yield\b/,
    /\bprocessor\b|\bram\b|\bstorage\b|\bdisplay\b|\bbattery\b/,
    /\bports?\b|\binterfaces?\b|\bconnectivity\b|\bthroughput\b/,
    /\bmanufacturer\b|\bdatasheet\b|\bdata\s+sheet\b/,
  ].filter((re) => re.test(cleanText)).length;

  if (specFieldHits >= 3) {
    score += specFieldHits >= 5 ? 6 : 4;
    reasons.push('contains structured product spec fields');
  }

  if (score >= 5) {
    return {
      isDatasheet: true,
      confidence: score >= 8 ? 'high' : 'medium',
      reason: reasons.slice(0, 2).join('; ') || 'matched product datasheet indicators',
    };
  }
  return { isDatasheet: false, confidence: 'none', reason: '' };
}

