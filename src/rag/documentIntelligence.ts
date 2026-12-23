import type {
  ExtractedRequirementItem,
  ExtractedSpecEvidence,
  KnowledgeCategory,
  KnowledgeResourceGroup,
} from '../types/enterprise.ts';
import type { ParsedPage } from './interfaces.ts';

export const PRODUCT_DOC_CATEGORIES: KnowledgeCategory[] = [
  'Product Datasheet',
  'Product Catalogue',
  'Product Manual',
  'Installation Guide',
  'Troubleshooting Guide',
  'Warranty Policy',
  'Technical Certificate',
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

const SPEC_KEY_PATTERNS: Array<{ key: string; regex: RegExp }> = [
  { key: 'Processor / CPU', regex: /\b(?:processor|cpu)\s*[:=-]\s*([^\n.;]{3,90})/i },
  { key: 'Memory / RAM', regex: /\b(?:memory|ram)\s*[:=-]\s*([^\n.;]{2,60})/i },
  { key: 'Storage', regex: /\b(?:storage|ssd|hdd|nvme)\s*[:=-]\s*([^\n.;]{2,70})/i },
  { key: 'Display / Resolution', regex: /\b(?:display|screen|resolution)\s*[:=-]\s*([^\n.;]{3,80})/i },
  { key: 'Ports & Interfaces', regex: /\b(?:ports?|interfaces?|i\/o)\s*[:=-]\s*([^\n;]{3,110})/i },
  { key: 'Connectivity', regex: /\b(?:connectivity|wireless|network|ethernet)\s*[:=-]\s*([^\n.;]{3,90})/i },
  { key: 'Power / Watts', regex: /\b(?:power(?:\s+(?:supply|output|draw|consumption|delivery))?|wattage|ups\s+capacity)\s*[:=-]\s*([^\n.;]{2,70})/i },
  { key: 'Operating System', regex: /\b(?:operating\s+system|os\s+support|supported\s+os)\s*[:=-]\s*([^\n.;]{3,80})/i },
  { key: 'Form Factor', regex: /\b(?:form\s+factor|mounting|rack\s+units?)\s*[:=-]\s*([^\n.;]{2,60})/i },
  { key: 'Print Speed / Yield', regex: /\b(?:print\s+speed|duty\s+cycle|page\s+yield|yield)\s*[:=-]\s*([^\n.;]{2,60})/i },
  { key: 'Warranty', regex: /\b(?:warranty|support\s+coverage)\s*[:=-]\s*([^\n.;]{2,80})/i },
  { key: 'Standards / Certifications', regex: /\b(?:standards?|certifications?|compliance)\s*[:=-]\s*([^\n.;]{2,90})/i },
];

/**
 * Extracts deterministic, page-referenced technical specification snippets from
 * already-parsed RAG document pages. Treats text strictly as untrusted reference data.
 */
export function extractStructuredSpecsFromPages(
  pages: ParsedPage[],
  documentId: string,
  documentTitle: string,
): ExtractedSpecEvidence[] {
  const results: ExtractedSpecEvidence[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const safeText = String(page.text || '');
    for (const pattern of SPEC_KEY_PATTERNS) {
      const match = safeText.match(pattern.regex);
      if (!match || !match[1]) continue;
      const value = match[1].replace(/\s+/g, ' ').trim();
      if (!value || value.length < 2) continue;
      const dedupeKey = `${pattern.key}:${value.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const idx = match.index ?? 0;
      const snippet = safeText
        .slice(Math.max(0, idx - 20), Math.min(safeText.length, idx + match[0].length + 40))
        .replace(/\s+/g, ' ')
        .trim();

      results.push({
        key: pattern.key,
        value,
        pageNumber: page.pageNumber,
        evidenceSnippet: snippet.slice(0, 220),
        sourceDocumentId: documentId,
        sourceDocumentTitle: documentTitle,
      });
      if (results.length >= 24) return results;
    }
  }
  return results;
}

function classifyRequirementCategory(
  text: string,
): ExtractedRequirementItem['category'] {
  const lower = text.toLowerCase();
  if (/warranty|sla|support|maintenance|on-?site/.test(lower)) return 'warranty';
  if (/monitor|display|screen|resolution|4k|1080p|27"|24"/.test(lower)) return 'display';
  if (/dock|keyboard|mouse|headset|cable|adapter|bag|accessory|peripheral|toner|cartridge/.test(lower)) return 'accessories';
  if (/usb|hdmi|displayport|thunderbolt|ethernet|rj45|poe|wi-?fi|port|connector|interface/.test(lower)) return 'connectivity';
  if (/watt|ups|power|battery|charging|voltage|va\b|kva/.test(lower)) return 'power';
  if (/windows|linux|macos|driver|license|software|antivirus|os\b|operating system/.test(lower)) return 'software';
  if (/\b\d+\s*(?:units?|pcs|pieces|sets?|laptops?|monitors?|printers?)\b/.test(lower) && !/ram|gb|tb|watt/.test(lower)) {
    return 'quantity';
  }
  if (/cpu|processor|ram|memory|ssd|storage|laptop|server|printer|mfp|scanner|switch|router/.test(lower)) {
    return 'hardware';
  }
  return 'general';
}

/**
 * Deterministically extracts structured candidate customer requirements from
 * RFP/RFQ/requirement document pages. Always marks items `pending-review` so a
 * human reviewer validates and corrects them before final compliance evaluation.
 */
export function extractRequirementsFromPages(
  pages: ParsedPage[],
  documentId: string,
  documentTitle: string,
): ExtractedRequirementItem[] {
  const items: ExtractedRequirementItem[] = [];
  const seen = new Set<string>();
  let seq = 1;

  for (const page of pages) {
    const rawLines = String(page.text || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 12 && l.length <= 280);

    for (const line of rawLines) {
      // Ignore pure headings or disclaimer lines
      if (/^(?:page\s+\d+|table of contents|confidential|copyright)/i.test(line)) continue;
      const isBulletOrNumbered = /^(?:[-*•]|\d+[.)]|REQ[-\s]?\d+[:.]?)\s+/i.test(line);
      const hasRequirementSignal =
        /\b(?:must|shall|required|minimum|min\.?|at least|support|include|provide|compatible with|warranty|qty|quantity|display|monitor|dock|laptop|keyboard|mouse|ups|printer|scanner|port|ram|ssd|processor|cpu|os\b)\b/i.test(
          line,
        );

      if (!isBulletOrNumbered && !hasRequirementSignal) continue;
      const cleaned = line
        .replace(/^(?:[-*•]|\d+[.)]|REQ[-\s]?\d+[:.]?)\s+/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      const norm = cleaned.toLowerCase();
      if (cleaned.length < 10 || seen.has(norm)) continue;
      seen.add(norm);

      const mandatory = !/\b(?:optional|preferred|nice to have|desirable|if available)\b/i.test(
        cleaned,
      );
      const titleParts = cleaned.split(/[:—–-]/);
      const title =
        titleParts.length > 1 && titleParts[0].trim().length >= 3 && titleParts[0].trim().length <= 55
          ? titleParts[0].trim()
          : cleaned.slice(0, 56).trim() + (cleaned.length > 56 ? '…' : '');

      items.push({
        id: `req_${documentId}_${seq}`,
        requirementCode: `REQ-${String(seq).padStart(2, '0')}`,
        title,
        specification: cleaned,
        category: classifyRequirementCategory(cleaned),
        mandatory,
        sourceDocumentId: documentId,
        sourceDocumentTitle: documentTitle,
        sourcePage: page.pageNumber,
        sourceExcerpt: cleaned.slice(0, 220),
        reviewStatus: 'pending-review',
      });
      seq += 1;
      if (items.length >= 40) return items;
    }
  }
  return items;
}
