import type {
  DocumentMetadataSuggestions,
  ExtractedRequirementItem,
  ExtractedSpecEvidence,
  FilteredProduct,
  KnowledgeCategory,
} from '../types/enterprise.ts';
import type { ParsedPage } from './interfaces.ts';

export {
  COMMERCIAL_RESOURCE_CATEGORIES,
  CUSTOMER_REQUIREMENT_CATEGORIES,
  DOCUMENT_SCOPE_OPTIONS,
  PRODUCT_DOC_CATEGORIES,
  derivePlainProcessingStatus,
  deriveResourceGroup,
} from '../lib/documentMetadata.ts';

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

const TECHNOLOGY_KEYWORDS = [
  'PoE+', 'PoE', 'SFP+', 'SFP', '10GbE', '2.5GbE', 'Gigabit Ethernet', 'Wi-Fi 6E', 'Wi-Fi 6',
  'NVMe', 'RAID', 'DDR5', 'DDR4', 'USB-C', 'Thunderbolt', 'DisplayPort', 'HDMI',
  'Online Double-Conversion', 'Pure Sine Wave', 'Lithium-Ion', 'VRLA', 'SNMP',
  'Duplex', 'PCL', 'PostScript', 'IPSec', 'SSL-VPN', 'SD-WAN', 'FIPS', 'ENERGY STAR', 'ISO',
];

const KNOWN_MANUFACTURERS = [
  'Dell', 'HP', 'HPE', 'Lenovo', 'Canon', 'Epson', 'Fortinet', 'Synology',
  'Ubiquiti', 'UniFi', 'Vertiv', 'APC', 'Schneider Electric', 'Cisco', 'MikroTik',
  'Brother', 'Ricoh', 'Xerox', 'Kyocera', 'Microsoft', 'VMware', 'Intel', 'AMD',
];

const CATEGORY_SIGNALS: Array<{ category: string; regex: RegExp }> = [
  { category: 'Multifunction Printer', regex: /\b(?:mfp|multifunction|all-in-one printer|imagerunner)\b/i },
  { category: 'Office Printer', regex: /\b(?:laserjet|office printer|ppm|print speed)\b/i },
  { category: 'Servers & Storage', regex: /\b(?:poweredge|thinksystem|rack server|tower server|diskstation|nas\b|nvme|raid)\b/i },
  { category: 'Networking Equipment', regex: /\b(?:fortigate|switch|poe|sfp|firewall|router|access point|unifi|sd-wan)\b/i },
  { category: 'Power Protection & UPS', regex: /\b(?:ups|uninterruptible|kva|double-conversion|sine wave|battery backup|surge)\b/i },
  { category: 'Computers & Laptops', regex: /\b(?:laptop|notebook|workstation|desktop pc|thinkpad|latitude|elitebook)\b/i },
  { category: 'Monitors & Displays', regex: /\b(?:monitor|display|27-inch|24-inch|ips panel|4k uhd)\b/i },
  { category: 'Scanner', regex: /\b(?:scanner|adf|optical resolution|scan-to-email)\b/i },
];

export function inferDocumentTypeFromText(
  text: string,
  filename: string,
): KnowledgeCategory {
  const hay = `${filename} ${text.slice(0, 2000)}`.toLowerCase();
  if (/\b(?:rfp|request for proposal)\b/.test(hay)) return 'Customer RFP';
  if (/\b(?:rfq|request for quotation)\b/.test(hay)) return 'Customer RFQ';
  if (/\bwarranty\b/.test(hay)) return 'Warranty Policy';
  if (/\b(?:installation guide|quick install|getting started|rack mount guide)\b/.test(hay)) return 'Installation Guide';
  if (/\b(?:troubleshooting|error codes|diagnostics guide)\b/.test(hay)) return 'Troubleshooting Guide';
  if (/\b(?:user manual|service manual|reference guide|owner'?s manual)\b/.test(hay)) return 'Product Manual';
  if (/\b(?:certificate|certification|iso\s*\d+|compliance certificate|declaration of conformity)\b/.test(hay)) return 'Technical Certificate';
  if (/\b(?:standard|ieee\s*\d+|iec\s*\d+|ansi|rfc\s*\d+)\b/.test(hay)) return 'Technical Standard';
  if (/\b(?:catalog|catalogue|product portfolio|buyers guide)\b/.test(hay)) return 'Product Catalogue';
  if (/\b(?:datasheet|data sheet|spec sheet|technical specifications)\b/.test(hay)) return 'Product Datasheet';
  return 'General Reference';
}

/**
 * Extracts ALL distinct model numbers, part codes, and SKUs detected across pages
 * rather than stopping at the first match.
 */
export function extractModelNumbersAndCodes(
  pages: ParsedPage[],
  filename = '',
  title = '',
): { modelNumbers: string[]; productCodes: string[] } {
  const full = `${title}\n${filename}\n${pages.map((p) => p.text).join('\n')}`;
  const modelSet = new Set<string>();
  const codeSet = new Set<string>();

  // Match hardware model patterns (e.g. R740, R940, T150, SR630 V3, DS923+, M507dn, 40F, 60F, PSI5-1500RT120, USW-Pro-24-PoE)
  const modelRegex = /\b(?:(?:SR|ST|SE)\d{3,4}(?:\s*V\d)?|(?:R|T|M)\d{3,4}(?:xd|xs|dn|dtn|x|s|n)?|DS\d{3,4}\+?|FG-\d{2,4}[A-Z]|FortiGate\s*\d{2,4}[A-Z]|PSI5-[A-Z0-9]+|USW-[A-Za-z0-9-]+|UAP-[A-Za-z0-9-]+|Smart-UPS\s+[A-Z0-9-]+|iR-ADV\s*[A-Z0-9-]+|C\d{4}[A-Z]?|M\d{3}[a-z]{0,4}|LI3-[A-Z0-9-]+|edge-\d+[a-z0-9-]*)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = modelRegex.exec(full)) !== null) {
    const clean = m[0].replace(/\s+/g, ' ').trim();
    if (clean.length >= 3 && clean.length <= 32) {
      modelSet.add(clean);
    }
    if (modelSet.size >= 40) break;
  }

  // Match explicit SKU / part-number patterns (e.g. SKU: ABC-123, P/N 12345-678)
  const skuRegex = /\b(?:SKU|Part\s*(?:No\.?|Number|#)|P\/N|Model\s*(?:No\.?|#)|Product\s*Code)\s*[:#=-]?\s*([A-Z0-9][A-Z0-9\-/_.]{3,28})/gi;
  while ((m = skuRegex.exec(full)) !== null) {
    const code = m[1].trim().replace(/[.,;)]+$/, '');
    if (/[0-9]/.test(code) && code.length >= 4) {
      codeSet.add(code);
    }
    if (codeSet.size >= 40) break;
  }

  // Also capture standalone uppercase hyphenated codes with digits (e.g. PWR-UPS-2200R, PRT-MFP-8500)
  const genericCodeRegex = /\b[A-Z]{2,5}-[A-Z0-9]{2,6}(?:-[A-Z0-9]{1,8})+\b/g;
  while ((m = genericCodeRegex.exec(full)) !== null) {
    const code = m[0].trim();
    if (/[0-9]/.test(code) && code.length >= 6 && code.length <= 28 && !/^\d{4}-\d{2}-\d{2}$/.test(code)) {
      codeSet.add(code);
    }
    if (codeSet.size >= 40) break;
  }

  return {
    modelNumbers: Array.from(modelSet),
    productCodes: Array.from(codeSet),
  };
}

/**
 * Produces reviewable metadata & candidate product link suggestions from parsed pages.
 * NEVER auto-links catalogue products — every candidate stays marked `suggested` until
 * a human confirms or rejects it.
 */
export function buildDeterministicMetadataSuggestions(options: {
  pages: ParsedPage[];
  title: string;
  sourceFilename: string;
  manufacturer?: string;
  catalogProducts?: FilteredProduct[];
}): DocumentMetadataSuggestions {
  const fullText = options.pages.map((p) => p.text).join('\n\n');
  const lowerFull = fullText.toLowerCase();
  const { modelNumbers, productCodes } = extractModelNumbersAndCodes(
    options.pages,
    options.sourceFilename,
    options.title,
  );

  const detectedManufacturer =
    options.manufacturer?.trim() ||
    KNOWN_MANUFACTURERS.find((brand) =>
      new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(
        `${options.title} ${options.sourceFilename} ${fullText.slice(0, 2500)}`,
      ),
    );

  const suggestedCategories = CATEGORY_SIGNALS
    .filter((s) => s.regex.test(fullText))
    .map((s) => s.category)
    .slice(0, 5);

  const suggestedTechnologies = TECHNOLOGY_KEYWORDS
    .filter((kw) => lowerFull.includes(kw.toLowerCase()))
    .slice(0, 12);

  const warrantyMatch = fullText.match(
    /(?:limited\s+)?warranty[^.\n]{0,120}(?:\d+\s*(?:year|yr|month|mo)s?|\bstandard\b)/i,
  );

  const limitationLines: string[] = [];
  for (const line of fullText.split(/\r?\n/)) {
    const clean = line.trim();
    if (
      clean.length >= 18 &&
      clean.length <= 220 &&
      /\b(?:not\s+included|sold\s+separately|optional\s+only|excluded|limitation|does\s+not\s+support|requires\s+separate)\b/i.test(clean)
    ) {
      if (!limitationLines.includes(clean)) limitationLines.push(clean);
      if (limitationLines.length >= 6) break;
    }
  }

  // Suggest candidate catalogue products based on exact SKU/model tokens ONLY as 'suggested'
  const candidateProductMatches: DocumentMetadataSuggestions['candidateProductMatches'] = [];
  if (options.catalogProducts && options.catalogProducts.length > 0) {
    const allTokensLower = new Set(
      [...modelNumbers, ...productCodes].map((t) => t.toLowerCase()),
    );
    for (const prod of options.catalogProducts) {
      const pSku = prod.sku.toLowerCase();
      const pModel = (prod.model || '').trim().toLowerCase();
      const exactSku = lowerFull.includes(pSku) || allTokensLower.has(pSku);
      const exactModel =
        pModel.length >= 4 &&
        (allTokensLower.has(pModel) ||
          new RegExp(`\\b${pModel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(fullText));

      if (exactSku || exactModel) {
        candidateProductMatches.push({
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          reason: exactSku
            ? `Exact SKU "${prod.sku}" found in document text`
            : `Model "${prod.model}" referenced in document text`,
          status: 'suggested',
        });
      }
      if (candidateProductMatches.length >= 12) break;
    }
  }

  return {
    suggestedTitle: options.title || options.sourceFilename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '),
    suggestedCategory: inferDocumentTypeFromText(fullText, options.sourceFilename),
    suggestedManufacturer: detectedManufacturer || undefined,
    suggestedBrand: detectedManufacturer || undefined,
    suggestedModelNumbers: modelNumbers,
    suggestedProductCodes: productCodes,
    suggestedCategories,
    suggestedTechnologies,
    suggestedWarranty: warrantyMatch ? warrantyMatch[0].replace(/\s+/g, ' ').trim().slice(0, 140) : undefined,
    suggestedLimitations: limitationLines,
    candidateProductMatches,
    source: 'deterministic',
    generatedAt: new Date().toISOString(),
    reviewStatus: 'needs-review',
  };
}

