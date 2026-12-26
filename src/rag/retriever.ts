import type { KnowledgeDoc } from '../types/enterprise.ts';
import type {
  CitationReference,
  EmbeddingProvider,
  InsufficientEvidenceReason,
  KnowledgeChunk,
  KnowledgeRetriever,
  RetrievalQuery,
  RetrievalThresholdConfig,
  RetrievedChunkResult,
  RetrievedContext,
  VectorIndex,
} from './interfaces.ts';
import {
  isChunkMetadataAuthorized,
  matchesVectorFilters,
  VectorIndexConfigMismatchError,
} from './vectorIndex.ts';

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'had', 'in', 'is',
  'it', 'its', 'of', 'on', 'or', 'that', 'the', 'this', 'these', 'those', 'they', 'them', 'their',
  'to', 'with', 'what', 'whats', 'which', 'how', 'can', 'could', 'would', 'should', 'does', 'did',
  'do', 'doing', 'many', 'much', 'when', 'where', 'who', 'why', 'compare', 'between', 'difference',
  'versus', 'vs', 'tell', 'me', 'my', 'our', 'ours', 'us', 'we', 'you', 'your', 'please', 'about',
  'give', 'show', 'list', 'find', 'check', 'get', 'got', 'need', 'want', 'know', 'any', 'some',
  'there', 'here', 'been', 'was', 'were', 'will', 'may', 'might', 'also', 'just', 'really',
  'say', 'says', 'explain', 'help', 'look', 'looking',
]);

function normalizeAlphaTerm(token: string): string {
  // Never alter model/SKU/spec tokens containing digits, hyphens, dots, or slashes.
  if (!/^[a-z]{4,}$/.test(token)) return token;
  if (token.endsWith('ies') && token.length >= 5) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.endsWith('ses') || token.endsWith('ches') || token.endsWith('shes') || token.endsWith('xes')) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && !token.endsWith('is')) {
    return token.slice(0, -1);
  }
  return token;
}

const KNOWN_OEM_VENDOR_ALIASES: Record<string, string> = {
  dell: 'dell',
  emc: 'dell',
  poweredge: 'dell',
  latitude: 'dell',
  optiplex: 'dell',
  precision: 'dell',
  ultrasharp: 'dell',
  hp: 'hp',
  laserjet: 'hp',
  officejet: 'hp',
  hpe: 'hpe',
  proliant: 'hpe',
  aruba: 'hpe',
  lenovo: 'lenovo',
  thinksystem: 'lenovo',
  thinkpad: 'lenovo',
  thinkvision: 'lenovo',
  thinkcentre: 'lenovo',
  canon: 'canon',
  imagerunner: 'canon',
  ubiquiti: 'ubiquiti',
  unifi: 'ubiquiti',
  fortinet: 'fortinet',
  fortigate: 'fortinet',
  fortiwifi: 'fortinet',
  fortiswitch: 'fortinet',
  synology: 'synology',
  diskstation: 'synology',
  rackstation: 'synology',
  vertiv: 'vertiv',
  liebert: 'vertiv',
  apc: 'apc',
  'smart-ups': 'apc',
  eaton: 'eaton',
  cisco: 'cisco',
  catalyst: 'cisco',
  meraki: 'cisco',
  netgear: 'netgear',
  mikrotik: 'mikrotik',
  cyberpower: 'cyberpower',
  brother: 'brother',
  epson: 'epson',
};

const DISTINCT_SERIES_TOKENS = new Set([
  'latitude', 'optiplex', 'inspiron', 'xps', 'vostro', 'precision', 'poweredge', 'powerstore',
  'thinksystem', 'thinkpad', 'thinkcentre', 'thinkvision', 'laserjet', 'deskjet', 'officejet',
  'proliant', 'imagerunner', 'pixma', 'unifi', 'fortigate', 'fortiwifi', 'fortiswitch',
  'diskstation', 'rackstation', 'smart-ups', 'back-ups', 'liebert', 'catalyst', 'meraki',
  'micropod', 'ultrastar', 'ultrasharp',
]);

const DEVICE_CLASS_GROUPS: Record<string, string[]> = {
  laptop: ['laptop', 'laptops', 'notebook', 'notebooks', 'ultrabook'],
  monitor: ['monitor', 'monitors', 'display', 'displays'],
  printer: ['printer', 'printers', 'mfp', 'multifunction', 'copier'],
  switch: ['switch', 'switches', 'poe+', 'poe'],
  firewall: ['firewall', 'firewalls', 'ngfw', 'sd-wan'],
  ups: ['ups', 'uninterruptible', 'battery', 'avr'],
  storage: ['nas', 'san', 'all-flash', 'storage'],
  server: ['server', 'servers', 'rackmount'],
};

const NON_MODEL_SPEC_TOKEN_REGEX =
  /^(?:ddr[345]|pcie\d*|gen\d+|g\d+|v\d+|usb\d*(?:\.\d+)?|usb-c|hdmi\d*(?:\.\d+)?|dp\d*|sata\d*|nvme|m\.?2|rj45|sfp\+?|\d*sfp\d*|qsfp\+?|\d*qsfp\d*|iec\d*(?:-?\d+)?|c13|c14|c19|c20|l\d+-\d+[pr]?|5-\d+[pr]|ieee|802\.[0-9a-z]+|\d+(?:\.\d+)?(?:g|gb|tb|pb|mb|kb|gib|tib|pib|mib|hz|khz|mhz|ghz|w|kw|mw|va|kva|v|vac|vdc|a|mm|cm|m|kg|lb|lbs|in|u|ru|ms|s|ns|dpi|ppm|ipm|dba|db|gbps|mbps|gbe|mpps|mt|px|mp|c|yr|yrs)|x86|\d+-?port|3g|4g|5g|lte|wi-fi\d*|wifi\d*|sha\d+|aes\d+|tls\d*(?:\.\d+)?|fips\d*|24x7|\d+x\d+)$/i;

const HARDWARE_POLICY_EXEMPT_CATEGORIES = new Set([
  'Pricing Policy',
  'Warranty Policy',
  'Operations Procedure',
  'Sales Playbook',
]);

export function tokenizeSearchText(text: string): string[] {
  return String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9\-_.+]+/i)
    .map((t) => t.replace(/^[.\-_+]+|[.\-_+]+$/g, '').trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  return intersection / (setA.size + setB.size - intersection);
}

interface QueryEntityProfile {
  vendors: Set<string>;
  modelCodes: string[];
  adjacentGenerations: Array<{ modelToken: string; generation: string }>;
  seriesTokens: string[];
  deviceClasses: string[];
}

function extractQueryEntityProfile(
  query: string,
  qTokens: string[],
  knownManufacturers: Set<string>,
): QueryEntityProfile {
  const vendors = new Set<string>();
  const modelCodeSet = new Set<string>();
  const adjacentGenerations: Array<{ modelToken: string; generation: string }> = [];
  const seriesSet = new Set<string>();
  const classSet = new Set<string>();

  for (const t of qTokens) {
    const mappedVendor = KNOWN_OEM_VENDOR_ALIASES[t];
    if (mappedVendor) vendors.add(mappedVendor);
    else if (knownManufacturers.has(t)) vendors.add(t);

    if (DISTINCT_SERIES_TOKENS.has(t)) {
      seriesSet.add(t);
    }

    if (/^(?:v\d+|gen\d+|g\d+)$/i.test(t)) {
      continue;
    }

    const hasDigit = /\d/.test(t);
    const hasLetter = /[a-z]/i.test(t);
    if (hasDigit && hasLetter && t.length >= 3 && !NON_MODEL_SPEC_TOKEN_REGEX.test(t)) {
      modelCodeSet.add(t);
    }

    for (const [cls, synonyms] of Object.entries(DEVICE_CLASS_GROUPS)) {
      if (synonyms.includes(t)) {
        classSet.add(cls);
      }
    }
  }

  // Capture standalone 3-4 digit model numbers preceded by a brand or series word AND adjacent model+generation pairs
  const rawWords = String(query ?? '')
    .toLowerCase()
    .split(/[^a-z0-9\-+.]+/i)
    .filter(Boolean);
  for (let i = 1; i < rawWords.length; i++) {
    const prev = rawWords[i - 1];
    const curr = rawWords[i];
    if (/^(?:v\d+|gen\d+|g\d+)$/i.test(curr) && modelCodeSet.has(prev)) {
      adjacentGenerations.push({ modelToken: prev, generation: curr });
    }
    if (!/^\d{3,4}$/.test(curr)) continue;
    const numVal = Number(curr);
    if (numVal >= 2015 && numVal <= 2030) continue; // likely year
    if (KNOWN_OEM_VENDOR_ALIASES[prev] || DISTINCT_SERIES_TOKENS.has(prev) || knownManufacturers.has(prev)) {
      modelCodeSet.add(curr);
    }
  }

  return {
    vendors,
    modelCodes: Array.from(modelCodeSet),
    adjacentGenerations,
    seriesTokens: Array.from(seriesSet),
    deviceClasses: Array.from(classSet),
  };
}

function doesTokenAppearInDocCorpus(token: string, combinedDocText: string, docTokens: Set<string>): boolean {
  if (docTokens.has(token)) return true;
  if (token.length >= 3 && combinedDocText.includes(token)) return true;
  return false;
}

export interface QueryChunkAlignment {
  aligned: boolean;
  mismatchReason?: InsufficientEvidenceReason;
  matchedModelAnchor: boolean;
  matchedContentTerms: number;
}

export function assessQueryChunkAlignment(
  profile: QueryEntityProfile,
  qTokens: string[],
  chunk: KnowledgeChunk,
  fullDocumentTextLower?: string,
): QueryChunkAlignment {
  const mfgRaw = (chunk.metadata.manufacturer || '').trim().toLowerCase();
  const normalizedDocVendor = KNOWN_OEM_VENDOR_ALIASES[mfgRaw] || mfgRaw;
  const docHeaderText = [
    chunk.metadata.documentTitle,
    chunk.metadata.model || '',
    chunk.metadata.productSku || '',
    chunk.metadata.manufacturer || '',
  ]
    .join(' ')
    .toLowerCase();
  const combinedDocText = `${docHeaderText}\n${fullDocumentTextLower || chunk.text.toLowerCase()}`;
  const docTokens = new Set(tokenizeSearchText(combinedDocText));

  // Count content tokens matched on the chunk (with compound sub-token match for C20/IEC60320-C20 etc.)
  const chunkLower = chunk.text.toLowerCase();
  const chunkTokenSet = new Set(tokenizeSearchText(chunk.text));
  const chunkStemSet = new Set<string>();
  for (const ct of chunkTokenSet) chunkStemSet.add(normalizeAlphaTerm(ct));
  const uniqueQ = Array.from(new Set(qTokens));
  let matchedContentTerms = 0;
  for (const qt of uniqueQ) {
    if (qt === mfgRaw || (KNOWN_OEM_VENDOR_ALIASES[qt] === normalizedDocVendor && qt === normalizedDocVendor)) {
      continue;
    }
    const qStem = normalizeAlphaTerm(qt);
    if (
      chunkTokenSet.has(qt) ||
      (qStem !== qt && chunkStemSet.has(qStem)) ||
      (qStem.length >= 4 && chunkStemSet.has(qStem)) ||
      (chunk.metadata.model || '').toLowerCase().includes(qt) ||
      (chunk.metadata.productSku || '').toLowerCase().includes(qt) ||
      (qt.length >= 3 && chunkLower.includes(qt))
    ) {
      matchedContentTerms++;
    }
  }

  const isHardwareScopedDoc = Boolean(
    chunk.metadata.manufacturer ||
      chunk.metadata.model ||
      chunk.metadata.productSku ||
      !HARDWARE_POLICY_EXEMPT_CATEGORIES.has(chunk.metadata.category),
  );

  // 1. Vendor conflict check (for hardware docs when query explicitly names one or more OEMs)
  if (isHardwareScopedDoc && profile.vendors.size > 0 && normalizedDocVendor) {
    let matchesQueriedVendor = profile.vendors.has(normalizedDocVendor);
    if (!matchesQueriedVendor) {
      for (const qVendor of profile.vendors) {
        if (combinedDocText.includes(qVendor)) {
          matchesQueriedVendor = true;
          break;
        }
      }
    }
    if (!matchesQueriedVendor) {
      return {
        aligned: false,
        mismatchReason: 'PRODUCT_MODEL_MISMATCH',
        matchedModelAnchor: false,
        matchedContentTerms,
      };
    }
  }

  // 2. Specific alphanumeric model / SKU anchor check (e.g., R740 vs R760, 5440 vs R740, SR630 vs SR650)
  let matchedModelAnchor = false;
  if (isHardwareScopedDoc && profile.modelCodes.length > 0) {
    matchedModelAnchor = profile.modelCodes.some((code) =>
      doesTokenAppearInDocCorpus(code, combinedDocText, docTokens),
    );
    if (!matchedModelAnchor) {
      return {
        aligned: false,
        mismatchReason: 'PRODUCT_MODEL_MISMATCH',
        matchedModelAnchor: false,
        matchedContentTerms,
      };
    }

    // Check generation mismatch ONLY for the specific model token bound to that generation (safe for multi-model comparisons)
    for (const { modelToken, generation } of profile.adjacentGenerations) {
      if (!doesTokenAppearInDocCorpus(modelToken, combinedDocText, docTokens)) continue;
      const docHasQueriedGen = docTokens.has(generation) || combinedDocText.includes(generation);
      const docHasDifferentGen = Array.from(docTokens).some((t) => /^(?:v\d+|gen\d+|g\d+)$/.test(t));
      if (!docHasQueriedGen && docHasDifferentGen) {
        return {
          aligned: false,
          mismatchReason: 'PRODUCT_MODEL_MISMATCH',
          matchedModelAnchor: false,
          matchedContentTerms,
        };
      }
    }
  }

  // 3. Series / product-line mismatch check (e.g., querying "Dell Latitude" when doc is PowerEdge)
  if (isHardwareScopedDoc && profile.seriesTokens.length > 0 && !matchedModelAnchor) {
    const matchedSeries = profile.seriesTokens.some((s) =>
      doesTokenAppearInDocCorpus(s, combinedDocText, docTokens),
    );
    if (!matchedSeries) {
      return {
        aligned: false,
        mismatchReason: 'PRODUCT_MODEL_MISMATCH',
        matchedModelAnchor: false,
        matchedContentTerms,
      };
    }
  }

  // 4. Device-class sanity check (e.g., querying "Dell laptop battery weight" against a rack server)
  if (isHardwareScopedDoc && profile.deviceClasses.length > 0 && !matchedModelAnchor) {
    const matchesAnyClass = profile.deviceClasses.some((cls) =>
      (DEVICE_CLASS_GROUPS[cls] || []).some((syn) => docTokens.has(syn) || combinedDocText.includes(syn)),
    );
    if (!matchesAnyClass) {
      return {
        aligned: false,
        mismatchReason: 'PRODUCT_MODEL_MISMATCH',
        matchedModelAnchor: false,
        matchedContentTerms,
      };
    }
  }

  return {
    aligned: true,
    matchedModelAnchor,
    matchedContentTerms,
  };
}

export function computeLexicalScore(
  query: string,
  chunk: KnowledgeChunk,
  idfMap: Map<string, number>,
): number {
  const qTokens = tokenizeSearchText(query);
  if (qTokens.length === 0) return 0;

  const textLower = chunk.text.toLowerCase();
  const titleLower = chunk.metadata.documentTitle.toLowerCase();
  const sectionLower = (chunk.metadata.section || '').toLowerCase();
  const skuLower = (chunk.metadata.productSku || '').toLowerCase();
  const modelLower = (chunk.metadata.model || '').toLowerCase();
  const mfgLower = (chunk.metadata.manufacturer || '').toLowerCase();

  const chunkTokens = tokenizeSearchText(chunk.text);
  const tfMap = new Map<string, number>();
  const stemTfMap = new Map<string, number>();
  for (const t of chunkTokens) {
    tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    const stem = normalizeAlphaTerm(t);
    stemTfMap.set(stem, (stemTfMap.get(stem) ?? 0) + 1);
  }

  let bm25Sum = 0;
  let matchedDistinct = 0;
  let matchedNonVendorDistinct = 0;
  let hasExactSkuOrModel = false;
  const avgDocLen = 140;
  const k1 = 1.4;
  const b = 0.75;
  const docLen = Math.max(20, chunkTokens.length);
  const uniqueQTokens = Array.from(new Set(qTokens));

  for (const qt of uniqueQTokens) {
    let tokenContribution = 0;
    const qStem = normalizeAlphaTerm(qt);
    const tf = tfMap.get(qt) ?? 0;
    const stemTf = tf === 0 ? (stemTfMap.get(qStem) ?? 0) : 0;
    if (tf > 0) {
      const idf = idfMap.get(qt) ?? 1.0;
      const numerator = tf * (k1 + 1);
      const denominator = tf + k1 * (1 - b + (b * docLen) / avgDocLen);
      tokenContribution += idf * (numerator / denominator);
    } else if (stemTf > 0) {
      const idf = idfMap.get(qt) ?? 1.0;
      const numerator = stemTf * (k1 + 1);
      const denominator = stemTf + k1 * (1 - b + (b * docLen) / avgDocLen);
      tokenContribution += 0.9 * idf * (numerator / denominator);
    } else if (qt.length >= 3 && textLower.includes(qt)) {
      // Matches compound spec tokens like "c20" inside "iec60320-c20"
      tokenContribution += 0.7;
    }

    // Add metadata bonuses cleanly while giving model/SKU anchors higher authority than bare brand repetitions
    const isVendorWord = Boolean(mfgLower && (mfgLower === qt || KNOWN_OEM_VENDOR_ALIASES[qt] === mfgLower));
    if (skuLower && skuLower.includes(qt)) {
      tokenContribution += skuLower === qt ? 2.1 : 1.5;
      if (skuLower === qt) hasExactSkuOrModel = true;
    } else if (modelLower && modelLower.includes(qt)) {
      tokenContribution += modelLower === qt ? 1.8 : 1.3;
      if (modelLower === qt) hasExactSkuOrModel = true;
    } else if (sectionLower.includes(qt)) {
      tokenContribution += 0.8;
    } else if (titleLower.includes(qt)) {
      tokenContribution += isVendorWord ? 0.55 : 0.85;
    } else if (isVendorWord) {
      tokenContribution += 0.4;
    }

    const capped = Math.min(2.6, tokenContribution);
    if (capped > 0) {
      bm25Sum += capped;
      matchedDistinct++;
      if (!isVendorWord) matchedNonVendorDistinct++;
    }
  }

  const trimmedQuery = query.trim().toLowerCase();
  if (trimmedQuery.length >= 4 && textLower.includes(trimmedQuery)) {
    bm25Sum += 1.65;
  }

  const maxTheoretical = Math.max(2.4, uniqueQTokens.length * 2.05);
  const normalizedBm25 = Math.min(1, bm25Sum / maxTheoretical);
  const coverageRatio = matchedDistinct / uniqueQTokens.length;
  let combinedLex = 0.7 * normalizedBm25 + 0.3 * coverageRatio;

  // Penalize low-coverage coincidence (e.g., 1 non-brand token matching on a 4+ word query)
  if (uniqueQTokens.length >= 4 && matchedNonVendorDistinct <= 1 && !hasExactSkuOrModel) {
    combinedLex *= 0.28;
  } else if (uniqueQTokens.length >= 3 && matchedDistinct <= 1 && !hasExactSkuOrModel) {
    combinedLex *= 0.35;
  }

  return Math.min(1, Number(combinedLex.toFixed(4)));
}

export class HybridKnowledgeRetriever implements KnowledgeRetriever {
  private readonly getChunksAndDocs: () => Promise<{
    docs: KnowledgeDoc[];
    chunks: KnowledgeChunk[];
  }>;
  private readonly vectorIndex?: VectorIndex;
  private readonly embeddingProvider?: EmbeddingProvider;

  constructor(options: {
    getChunksAndDocs: () => Promise<{ docs: KnowledgeDoc[]; chunks: KnowledgeChunk[] }>;
    vectorIndex?: VectorIndex;
    embeddingProvider?: EmbeddingProvider;
  }) {
    this.getChunksAndDocs = options.getChunksAndDocs;
    this.vectorIndex = options.vectorIndex;
    this.embeddingProvider = options.embeddingProvider;
  }

  async retrieve(request: RetrievalQuery): Promise<RetrievedContext> {
    const notices: string[] = [];
    const topK = Math.max(1, Math.min(20, request.topK ?? 6));
    const thresholdsUsed: RetrievalThresholdConfig = {
      minSimilarity: request.minSimilarity ?? 0.35,
      minLexicalScore: request.minLexicalScore ?? 0.16,
      minHybridScore: request.minHybridScore ?? 0.28,
      minVectorOnlySimilarity: request.minVectorOnlySimilarity ?? 0.7,
      minCoverageRatioForMultiTerm: request.minCoverageRatio ?? 0.25,
    };

    const { docs, chunks } = await this.getChunksAndDocs();
    const docById = new Map(docs.map((d) => [d.id, d]));

    const authorizedChunks = chunks.filter((c) => {
      const parentDoc = docById.get(c.documentId);
      if (parentDoc?.status === 'failed') return false;
      if (parentDoc?.isArchived && !request.includeArchived) return false;
      if (request.linkedProductId) {
        const verifiedIds = parentDoc?.linkedProductIds ?? [];
        const assocIds = (parentDoc?.productAssociations ?? [])
          .filter((a) => a.verificationStatus !== 'rejected')
          .map((a) => a.productId);
        if (!verifiedIds.includes(request.linkedProductId) && !assocIds.includes(request.linkedProductId)) {
          return false;
        }
      }
      if (request.documentScope) {
        const effectiveScope = parentDoc?.documentScope ?? c.metadata.documentScope ?? 'general-reference';
        if (effectiveScope !== request.documentScope) return false;
      }
      if (!isChunkMetadataAuthorized(c.metadata, request.authContext, request.branchFilter)) {
        return false;
      }
      return matchesVectorFilters(c.metadata, {
        category: request.category,
        manufacturer: request.manufacturer,
        productSku: request.productSku,
        model: request.model,
        documentScope: request.documentScope,
      });
    });

    const queryTokens = tokenizeSearchText(request.query);
    if (authorizedChunks.length === 0 || queryTokens.length === 0) {
      return {
        query: request.query,
        retrievalMode: 'lexical-only',
        embeddingConfigured: Boolean(this.embeddingProvider?.isAvailable()),
        embeddingModel: this.embeddingProvider?.config.modelId,
        embeddingDimensions: this.embeddingProvider?.config.dimensions,
        totalCandidateChunks: authorizedChunks.length,
        rejectedCandidateCount: 0,
        results: [],
        citations: [],
        insufficientEvidence: true,
        insufficientEvidenceReason:
          authorizedChunks.length === 0 ? 'NO_AUTHORIZED_CHUNKS' : 'EMPTY_QUERY',
        thresholdsUsed,
        notices:
          authorizedChunks.length === 0
            ? ['No authorized knowledge chunks matched your metadata and permission scope.']
            : ['Query lacked searchable keywords; provide product SKU, model, or topic terms.'],
      };
    }

    const knownManufacturers = new Set<string>();
    const fullTextPartsByDoc = new Map<string, string[]>();
    for (const ch of authorizedChunks) {
      const mfg = (ch.metadata.manufacturer || '').trim().toLowerCase();
      if (mfg) knownManufacturers.add(mfg);
      const arr = fullTextPartsByDoc.get(ch.documentId) ?? [];
      arr.push(ch.text.toLowerCase());
      fullTextPartsByDoc.set(ch.documentId, arr);
    }
    const fullTextByDoc = new Map<string, string>();
    for (const [docId, parts] of fullTextPartsByDoc.entries()) {
      fullTextByDoc.set(docId, parts.join('\n'));
    }
    const entityProfile = extractQueryEntityProfile(request.query, queryTokens, knownManufacturers);
    const uniqueQueryTokens = Array.from(new Set(queryTokens));

    // Compute IDF over authorized chunks
    const docFreq = new Map<string, number>();
    for (const ch of authorizedChunks) {
      const uniqueTerms = new Set(tokenizeSearchText(ch.text));
      for (const term of uniqueTerms) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
    }
    const idfMap = new Map<string, number>();
    const N = authorizedChunks.length;
    for (const qt of uniqueQueryTokens) {
      const df = docFreq.get(qt) ?? 0;
      const idf = Math.log((N - df + 0.5) / (df + 0.5) + 1);
      idfMap.set(qt, Math.max(0.25, idf));
    }

    // Attempt semantic vector retrieval only if provider + compatible index exist
    const vectorScoresByChunkId = new Map<string, number>();
    let usedVector = false;

    if (this.embeddingProvider && this.vectorIndex && this.embeddingProvider.isAvailable()) {
      try {
        const indexConfig = await this.vectorIndex.getConfig();
        const indexCount = await this.vectorIndex.count();
        if (!indexConfig || indexCount === 0) {
          notices.push('Vector index contains no embedded chunks yet; executed lexical-only retrieval.');
        } else {
          const queryEmb = await this.embeddingProvider.embedQuery(request.query);
          const hits = await this.vectorIndex.search({
            queryVector: queryEmb.values,
            modelId: queryEmb.modelId,
            dimensions: queryEmb.dimensions,
            topK: topK * 4,
            minSimilarity: thresholdsUsed.minSimilarity,
            filters: {
              category: request.category,
              manufacturer: request.manufacturer,
              productSku: request.productSku,
              model: request.model,
            },
            authContext: request.authContext,
          });
          for (const hit of hits) {
            vectorScoresByChunkId.set(hit.chunkId, hit.similarity);
          }
          usedVector = true;
        }
      } catch (err) {
        if (err instanceof VectorIndexConfigMismatchError) {
          notices.push(err.message);
        } else {
          notices.push(
            `Semantic embedding search unavailable (${err instanceof Error ? err.message : 'provider error'}); degraded explicitly to lexical-only retrieval.`,
          );
        }
      }
    } else {
      notices.push('Embedding provider unconfigured; executed lexical-only retrieval.');
    }

    // Hybrid combination, entity alignment, and threshold enforcement
    const candidates: RetrievedChunkResult[] = [];
    let rejectedByEntityMismatch = 0;
    let rejectedByLowCoverage = 0;

    for (const chunk of authorizedChunks) {
      let lexicalScore = computeLexicalScore(request.query, chunk, idfMap);
      const vectorScore = vectorScoresByChunkId.get(chunk.id) ?? null;

      // Slightly boost chunks containing a queried model/part code not already present in the document title/model (e.g. sub-SKU tables like MP2-220L)
      if (entityProfile.modelCodes.length > 0) {
        const chunkBodyTokens = new Set(tokenizeSearchText(chunk.text));
        const chunkBodyLower = chunk.text.toLowerCase();
        const headerLower = `${chunk.metadata.documentTitle} ${chunk.metadata.model || ''}`.toLowerCase();
        const hitsSpecificSubModelInChunk = entityProfile.modelCodes.some(
          (code) =>
            !headerLower.includes(code) &&
            doesTokenAppearInDocCorpus(code, chunkBodyLower, chunkBodyTokens),
        );
        if (hitsSpecificSubModelInChunk) {
          lexicalScore = Math.min(1, Number((lexicalScore + 0.18).toFixed(4)));
        }
      }

      const passesLexical = lexicalScore >= thresholdsUsed.minLexicalScore;
      const passesStrongVectorOnly =
        vectorScore !== null &&
        vectorScore >= Math.max(thresholdsUsed.minSimilarity, thresholdsUsed.minVectorOnlySimilarity) &&
        (lexicalScore >= 0.04 || vectorScore >= 0.88);
      const combinedScore =
        vectorScore !== null
          ? Number((0.6 * lexicalScore + 0.4 * vectorScore).toFixed(4))
          : lexicalScore;
      const passesHybrid =
        vectorScore !== null &&
        vectorScore >= thresholdsUsed.minSimilarity &&
        lexicalScore >= 0.08 &&
        combinedScore >= Math.max(thresholdsUsed.minLexicalScore, thresholdsUsed.minHybridScore);

      if (!passesLexical && !passesStrongVectorOnly && !passesHybrid) continue;

      const alignment = assessQueryChunkAlignment(
        entityProfile,
        uniqueQueryTokens,
        chunk,
        fullTextByDoc.get(chunk.documentId),
      );
      if (!alignment.aligned) {
        rejectedByEntityMismatch++;
        continue;
      }

      // Guard long multi-word queries where only a single non-brand token matched
      const contentCoverage = alignment.matchedContentTerms / uniqueQueryTokens.length;
      if (
        uniqueQueryTokens.length >= 4 &&
        alignment.matchedContentTerms < 2 &&
        !alignment.matchedModelAnchor &&
        !passesStrongVectorOnly
      ) {
        rejectedByLowCoverage++;
        continue;
      }
      if (
        uniqueQueryTokens.length >= 5 &&
        contentCoverage < thresholdsUsed.minCoverageRatioForMultiTerm &&
        !alignment.matchedModelAnchor &&
        !passesStrongVectorOnly
      ) {
        rejectedByLowCoverage++;
        continue;
      }

      const retrievalMethod: CitationReference['retrievalMethod'] =
        vectorScore !== null && lexicalScore >= thresholdsUsed.minLexicalScore
          ? 'hybrid'
          : vectorScore !== null
            ? 'vector'
            : 'lexical';

      const parentDoc = docById.get(chunk.documentId);
      const effectiveScope = parentDoc?.documentScope ?? chunk.metadata.documentScope;
      const verifiedProductIds = parentDoc?.linkedProductIds ?? [];
      const hasSuggestedOnly =
        verifiedProductIds.length === 0 &&
        Boolean(parentDoc?.productAssociations?.some((a) => a.verificationStatus === 'suggested'));
      const associationStatus: CitationReference['associationStatus'] =
        verifiedProductIds.length > 0 || effectiveScope === 'specific-product' || effectiveScope === 'multiple-products'
          ? 'verified-product'
          : hasSuggestedOnly
            ? 'suggested-product'
            : effectiveScope === 'product-category'
              ? 'category-reference'
              : effectiveScope === 'supplier-portfolio'
                ? 'supplier-reference'
                : 'general-reference';

      const citation: CitationReference = {
        chunkId: chunk.id,
        documentId: chunk.documentId,
        documentTitle: chunk.metadata.documentTitle,
        category: chunk.metadata.category,
        documentScope: effectiveScope,
        applicableCategories: parentDoc?.applicableCategories ?? chunk.metadata.applicableCategories,
        linkedProductIds: verifiedProductIds.length > 0 ? verifiedProductIds : undefined,
        associationStatus,
        pageNumber: chunk.metadata.pageNumber,
        section: chunk.metadata.section,
        sourceFilename: chunk.metadata.sourceFilename,
        sourceUrl: chunk.metadata.sourceUrl,
        sourceUrlType: chunk.metadata.sourceUrlType,
        provenance: chunk.metadata.provenance,
        productSku: chunk.metadata.productSku,
        manufacturer: chunk.metadata.manufacturer,
        model: chunk.metadata.model,
        version: chunk.metadata.version,
        retrievedAt: chunk.metadata.retrievedAt,
        score: combinedScore,
        retrievalMethod,
        excerpt: chunk.text.slice(0, 260),
      };

      candidates.push({
        chunk,
        lexicalScore,
        vectorScore,
        combinedScore,
        citation,
      });
    }

    candidates.sort((a, b) => b.combinedScore - a.combinedScore);

    // Near-duplicate chunk suppression
    const nearUniqueCandidates: RetrievedChunkResult[] = [];
    const acceptedTokens: string[][] = [];
    for (const item of candidates) {
      const tokens = tokenizeSearchText(item.chunk.text);
      const isNearDup = acceptedTokens.some((prev) => jaccardSimilarity(prev, tokens) > 0.78);
      if (isNearDup) continue;
      nearUniqueCandidates.push(item);
      acceptedTokens.push(tokens);
    }

    // For multi-product / comparison queries or when multiple competitive documents qualify, guarantee per-document representation first
    const isComparisonQuery =
      entityProfile.modelCodes.length >= 2 ||
      entityProfile.vendors.size >= 2 ||
      /\b(compare|versus|vs|difference|between)\b/i.test(request.query);
    let deduplicated: RetrievedChunkResult[] = [];
    if (isComparisonQuery && nearUniqueCandidates.length > 1) {
      const seenDocFirstPass = new Set<string>();
      const topScore = nearUniqueCandidates[0].combinedScore;
      const deferred: RetrievedChunkResult[] = [];
      for (const item of nearUniqueCandidates) {
        if (
          !seenDocFirstPass.has(item.chunk.documentId) &&
          item.combinedScore >= topScore * 0.42
        ) {
          seenDocFirstPass.add(item.chunk.documentId);
          deduplicated.push(item);
          if (deduplicated.length >= topK) break;
        } else {
          deferred.push(item);
        }
      }
      for (const item of deferred) {
        if (deduplicated.length >= topK) break;
        deduplicated.push(item);
      }
    } else {
      deduplicated = nearUniqueCandidates.slice(0, topK);
    }

    const rejectedCandidateCount = rejectedByEntityMismatch + rejectedByLowCoverage;
    let insufficientEvidenceReason: InsufficientEvidenceReason | undefined;
    if (deduplicated.length === 0) {
      if (rejectedByEntityMismatch > 0) {
        insufficientEvidenceReason = 'PRODUCT_MODEL_MISMATCH';
        notices.push(
          `Insufficient evidence: ${rejectedByEntityMismatch} candidate chunk(s) matched peripheral terms only and were rejected due to manufacturer, model, or product-category mismatch.`,
        );
      } else if (rejectedByLowCoverage > 0) {
        insufficientEvidenceReason = 'LOW_QUERY_COVERAGE';
        notices.push(
          'Insufficient evidence: candidate chunks lacked sufficient multi-term specification coverage.',
        );
      } else {
        insufficientEvidenceReason = 'NO_MATCH_ABOVE_THRESHOLD';
        notices.push(
          'Insufficient evidence: no authorized knowledge chunks met the configured relevance thresholds.',
        );
      }
    }

    return {
      query: request.query,
      retrievalMode: usedVector ? 'hybrid' : 'lexical-only',
      embeddingConfigured: Boolean(this.embeddingProvider?.isAvailable()),
      embeddingModel: this.embeddingProvider?.config.modelId,
      embeddingDimensions: this.embeddingProvider?.config.dimensions,
      totalCandidateChunks: authorizedChunks.length,
      rejectedCandidateCount,
      results: deduplicated,
      citations: deduplicated.map((r) => r.citation),
      insufficientEvidence: deduplicated.length === 0,
      insufficientEvidenceReason,
      thresholdsUsed,
      notices,
    };
  }
}
