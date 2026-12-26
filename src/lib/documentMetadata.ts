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
      tone: 'warning',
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
