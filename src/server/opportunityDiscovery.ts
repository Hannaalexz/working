import type {
  DiscoveredOpportunityRecord,
  ExternalOpportunitySourceType,
  ExternalOpportunityType,
  OpportunitySourceDefinition,
  OpportunitySourceStatus,
} from '../types/enterprise.ts';
import { deduplicateOpportunities } from './inventoryLogic.ts';

export interface OpportunityDiscoveryFilters {
  q?: string;
  sourceId?: string;
  category?: string;
  organization?: string;
  country?: string;
  opportunityType?: string;
  publishedAfter?: string;
  deadlineBefore?: string;
  includeDemo?: boolean;
}

export interface OpportunityDiscoveryResult {
  opportunities: DiscoveredOpportunityRecord[];
  sourcesQueried: Array<{
    sourceId: string;
    sourceName: string;
    status: 'live-ok' | 'unavailable' | 'demo-fixture' | 'manual-url-only';
    resultCount: number;
    message?: string;
  }>;
  liveCount: number;
  demoCount: number;
  hasLiveData: boolean;
  notice: string;
  retrievedAt: string;
}

/**
 * Extensible contract for future external procurement API adapters
 * (e.g., if AMU later connects to an institutional or internal tender API).
 */
export interface ExternalOpportunityAdapter {
  readonly source: OpportunitySourceDefinition;
  search(filters: OpportunityDiscoveryFilters): Promise<DiscoveredOpportunityRecord[]>;
}

export const PUBLIC_OPPORTUNITY_SOURCES: OpportunitySourceDefinition[] = [
  {
    id: 'world-bank-proc',
    name: 'World Bank Procurement Notices',
    sourceType: 'institutional-procurement',
    region: 'Global / East Africa',
    baseUrl: 'https://search.worldbank.org/api/v2/procnotices',
    accessMethod: 'public-json-api',
    description: 'Official public keyless JSON API for international institutional procurement notices.',
    supportsKeywordSearch: true,
    enabledByDefault: true,
    status: 'not-yet-verified',
  },
  {
    id: 'public-gov-portal',
    name: 'Ethiopia e-GP Government Portal',
    sourceType: 'government-tender',
    region: 'Ethiopia',
    baseUrl: 'https://egp.gov.et/',
    accessMethod: 'public-web-page',
    description: 'Public Ethiopian Electronic Government Procurement portal. Full bid documents may require portal registration.',
    supportsKeywordSearch: false,
    enabledByDefault: false,
    status: 'not-yet-verified',
  },
  {
    id: 'et-2merkato',
    name: '2merkato Tenders',
    sourceType: 'corporate-announcement',
    region: 'Ethiopia',
    baseUrl: 'https://tender.2merkato.com/',
    accessMethod: 'public-web-page',
    description: 'Ethiopian tender aggregator. Some full notices require a registered account; upload restricted documents manually.',
    supportsKeywordSearch: false,
    enabledByDefault: false,
    status: 'not-yet-verified',
  },
  {
    id: 'et-afrotender',
    name: 'AfroTender Ethiopia',
    sourceType: 'public-portal',
    region: 'Ethiopia / Africa',
    baseUrl: 'https://afrotender.com/',
    accessMethod: 'public-web-page',
    description: 'Regional tender listing portal. Restricted content is never bypassed.',
    supportsKeywordSearch: false,
    enabledByDefault: false,
    status: 'not-yet-verified',
  },
  {
    id: 'et-ethiopiatenders',
    name: 'EthiopiaTenders',
    sourceType: 'public-portal',
    region: 'Ethiopia',
    baseUrl: 'https://www.ethiopiatenders.com/',
    accessMethod: 'public-web-page',
    description: 'Ethiopian tender directory. Upload downloaded tender PDFs manually when login/subscription is required.',
    supportsKeywordSearch: false,
    enabledByDefault: false,
    status: 'not-yet-verified',
  },
  {
    id: 'demo-fixtures',
    name: 'Demonstration Fixtures',
    sourceType: 'public-portal',
    region: 'Demo / Ethiopia',
    baseUrl: 'https://egp.gov.et/',
    accessMethod: 'demo-fixture',
    description: 'Clearly labeled sample procurement notices linked to real Ethiopian tender portals for preview and workflow evaluation.',
    supportsKeywordSearch: true,
    enabledByDefault: true,
    status: 'working',
  },
];

const sourceStatusCache = new Map<
  string,
  {
    status: OpportunitySourceStatus;
    lastCheckedAt: string;
    lastSuccessfulCheckAt?: string;
    statusMessage: string;
  }
>();

export function getOpportunitySourcesWithStatus(): OpportunitySourceDefinition[] {
  return PUBLIC_OPPORTUNITY_SOURCES.map((src) => {
    const cached = sourceStatusCache.get(src.id);
    if (!cached) return src;
    return {
      ...src,
      status: cached.status,
      lastCheckedAt: cached.lastCheckedAt,
      ...(cached.lastSuccessfulCheckAt ? { lastSuccessfulCheckAt: cached.lastSuccessfulCheckAt } : {}),
      statusMessage: cached.statusMessage,
    };
  });
}

export async function checkPublicOpportunitySources(
  fetcher: (url: string, init?: RequestInit) => Promise<Response> = fetch,
): Promise<OpportunitySourceDefinition[]> {
  for (const src of PUBLIC_OPPORTUNITY_SOURCES) {
    if (src.accessMethod === 'demo-fixture') {
      const now = new Date().toISOString();
      sourceStatusCache.set(src.id, {
        status: 'working',
        lastCheckedAt: now,
        lastSuccessfulCheckAt: now,
        statusMessage: 'Local synthetic demo fixtures available.',
      });
      continue;
    }
    const prev = sourceStatusCache.get(src.id);
    const now = new Date().toISOString();
    try {
      if (!isSafePublicUrl(src.baseUrl)) {
        sourceStatusCache.set(src.id, {
          status: 'unavailable',
          lastCheckedAt: now,
          lastSuccessfulCheckAt: prev?.lastSuccessfulCheckAt,
          statusMessage: 'Blocked by public URL safety check.',
        });
        continue;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetcher(src.baseUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': 'AMU-Sales-Intelligence/1.0 (public notice check)' },
        });
        const snippet = (await res.text()).slice(0, 2000).toLowerCase();
        if (res.status === 401 || res.status === 403 || /captcha|sign in required|please log in|member login|subscription required/.test(snippet)) {
          sourceStatusCache.set(src.id, {
            status: 'login-required',
            lastCheckedAt: now,
            lastSuccessfulCheckAt: prev?.lastSuccessfulCheckAt,
            statusMessage: `HTTP ${res.status} — portal appears to require login/account or blocks automated reads. Upload tender documents manually.`,
          });
        } else if (res.ok) {
          sourceStatusCache.set(src.id, {
            status: 'working',
            lastCheckedAt: now,
            lastSuccessfulCheckAt: now,
            statusMessage: `Reachable (HTTP ${res.status}). Notice summaries still require verifying official bid documents.`,
          });
        } else {
          sourceStatusCache.set(src.id, {
            status: 'unavailable',
            lastCheckedAt: now,
            lastSuccessfulCheckAt: prev?.lastSuccessfulCheckAt,
            statusMessage: `Unavailable (HTTP ${res.status}).`,
          });
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      sourceStatusCache.set(src.id, {
        status: 'unavailable',
        lastCheckedAt: now,
        lastSuccessfulCheckAt: prev?.lastSuccessfulCheckAt,
        statusMessage: `Could not reach source (${err instanceof Error ? err.message : 'network error'}).`,
      });
    }
  }
  return getOpportunitySourcesWithStatus();
}

const DEMO_DISCOVERED_OPPORTUNITIES: DiscoveredOpportunityRecord[] = [
  {
    id: 'demo_opp_wb_it_01',
    sourceId: 'demo-fixtures',
    sourceName: 'Demonstration Fixtures',
    sourceType: 'institutional-procurement',
    discoveryMode: 'demo-fixture',
    isDemoFixture: true,
    sourceUrl: 'https://tender.2merkato.com/',
    originalLink: 'https://tender.2merkato.com/',
    referenceNumber: 'DEMO-OPP-2026-01',
    title: 'Sample: Regional Bank Branch Multifunction Printing & Scanning Upgrade',
    procuringOrganization: 'Sample Financial Institution (Demo)',
    country: 'Ethiopia',
    region: 'Addis Ababa',
    category: 'Printing & Imaging',
    opportunityType: 'RFP',
    publicationDate: '2026-12-10',
    deadline: '2027-01-08',
    description:
      'Supply, delivery, and installation of networked multifunction printers, high-speed ADF document scanners, and starter high-yield black toner cartridges across 6 branch offices. Minimum 24-month warranty and manufacturer authorization letter required.',
    rawSourceText:
      'Supply, delivery, and installation of networked multifunction printers (minimum 45 ppm duplex), high-speed ADF document scanners, and high-yield black toner cartridges across 6 branch offices. Minimum 24-month on-site warranty required. Required documents: valid business license, TIN certificate, manufacturer authorization letter, and technical datasheets. Submission deadline: 2027-01-08.',
    extractionWarnings: ['Demonstration fixture — not a live public tender record.'],
    discoveredAt: '2026-12-21T00:00:00.000Z',
  },
  {
    id: 'demo_opp_edu_02',
    sourceId: 'demo-fixtures',
    sourceName: 'Demonstration Fixtures',
    sourceType: 'government-tender',
    discoveryMode: 'demo-fixture',
    isDemoFixture: true,
    sourceUrl: 'https://www.egp.gov.et/',
    originalLink: 'https://www.egp.gov.et/',
    referenceNumber: 'DEMO-OPP-2026-02',
    title: 'Sample: University Computer Lab Workstations, Monitors & UPS Protection',
    procuringOrganization: 'Sample Public University (Demo)',
    country: 'Ethiopia',
    region: 'Adama / Oromia',
    category: 'IT Hardware & Power',
    opportunityType: 'Public Tender',
    publicationDate: '2026-12-14',
    deadline: '2027-01-19',
    description:
      'Procurement of 25 business laptops with dual-display USB-C docking stations, 27-inch monitors, and desktop UPS power protection units. Must support Windows 11 Pro and include 3-year warranty documentation.',
    rawSourceText:
      'Procurement of 25 business laptops (16GB RAM, 512GB SSD), dual-display USB-C docking stations, 27-inch monitors, and desktop UPS backup power units. OS compatibility: Windows 11 Pro. Required documents: tax clearance, audited financial statement, manufacturer datasheet for dock dual-monitor support, and 3-year warranty letter. Submission deadline: 2027-01-19.',
    extractionWarnings: ['Demonstration fixture — not a live public tender record.'],
    discoveredAt: '2026-12-21T00:00:00.000Z',
  },
  {
    id: 'demo_opp_corp_03',
    sourceId: 'demo-fixtures',
    sourceName: 'Demonstration Fixtures',
    sourceType: 'corporate-announcement',
    discoveryMode: 'demo-fixture',
    isDemoFixture: true,
    sourceUrl: 'https://afrotender.com/',
    originalLink: 'https://afrotender.com/',
    referenceNumber: 'DEMO-OPP-2026-03',
    title: 'Sample: Corporate Headquarters Server Rack & Network Cabling Refresh',
    procuringOrganization: 'Sample Logistics Enterprise (Demo)',
    country: 'Ethiopia',
    region: 'Hawassa',
    category: 'Infrastructure & Networking',
    opportunityType: 'RFQ',
    publicationDate: '2026-12-16',
    deadline: '2027-01-04',
    description:
      'RFQ for rack-mounted enterprise servers, 10G SFP+ twinax cables, managed switching equipment, and rackmount UPS capacity covering full power load. No specific warranty term stated in summary.',
    rawSourceText:
      'Request for quotation for rack-mounted enterprise servers, 10G SFP+ DAC cables, and UPS backup protection sized for peak rack wattage. Bidder must supply product datasheets and local installation references. Submission deadline: 2027-01-04.',
    extractionWarnings: ['Demonstration fixture — not a live public tender record.'],
    discoveredAt: '2026-12-21T00:00:00.000Z',
  },
];

// Rate limiter tracking last request timestamp per host (polite crawling policy)
const lastHostFetchAt = new Map<string, number>();
const MIN_HOST_INTERVAL_MS = 1200;
const MAX_FETCH_BYTES = 1_500_000;
const FETCH_TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 3;
const POLITE_USER_AGENT = 'AMU-OpportunityDiscovery/1.0 (+public-procurement-read-only)';

export function isSafePublicUrl(raw: string): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      host.startsWith('0.') ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^fc[0-9a-f]{2}:/i.test(host) ||
      /^fd[0-9a-f]{2}:/i.test(host) ||
      /^fe80:/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function sanitizeExternalLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function resolveExternalLink(raw: unknown, baseUrl: string): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (/^(?:javascript|mailto|tel|data):/i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed, baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

async function waitForHostRateLimit(host: string): Promise<void> {
  const prev = lastHostFetchAt.get(host) ?? 0;
  const elapsed = Date.now() - prev;
  if (elapsed < MIN_HOST_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_HOST_INTERVAL_MS - elapsed));
  }
  lastHostFetchAt.set(host, Date.now());
}

async function readResponseTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const copyLen = Math.min(chunk.byteLength, merged.byteLength - offset);
    if (copyLen <= 0) break;
    merged.set(chunk.subarray(0, copyLen), offset);
    offset += copyLen;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

async function safeFetchPublicText(
  initialUrl: string,
  accept = 'application/json, application/rss+xml, application/atom+xml, application/xml, text/html, text/plain',
): Promise<{ finalUrl: string; contentType: string; text: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isSafePublicUrl(currentUrl)) {
      throw new Error('Outbound URL was blocked by public-network safety checks.');
    }
    const parsed = new URL(currentUrl);
    await waitForHostRateLimit(parsed.hostname.toLowerCase());

    const res = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: accept,
        'User-Agent': POLITE_USER_AGENT,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirect response (HTTP ${res.status}) missing location header.`);
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isSafePublicUrl(nextUrl)) {
        throw new Error('Redirect target was blocked by public-network safety checks.');
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      throw new Error(`Source requires authentication or blocks automated access (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      throw new Error(`External source returned HTTP ${res.status}.`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const text = await readResponseTextCapped(res, MAX_FETCH_BYTES);
    return { finalUrl: currentUrl, contentType, text };
  }

  throw new Error('Too many redirects from external source.');
}

async function checkRobotsAllowed(targetUrl: string): Promise<{ allowed: boolean; note?: string }> {
  try {
    const parsed = new URL(targetUrl);
    const robotsUrl = `${parsed.protocol}//${parsed.host}/robots.txt`;
    if (!isSafePublicUrl(robotsUrl)) return { allowed: false, note: 'Unsafe host.' };
    const { text } = await safeFetchPublicText(robotsUrl, 'text/plain');
    const lines = text.split(/\r?\n/);
    let inWildcard = false;
    const targetPath = parsed.pathname || '/';
    for (const rawLine of lines) {
      const line = rawLine.replace(/#.*$/, '').trim();
      if (!line) continue;
      const [keyRaw, ...rest] = line.split(':');
      const key = (keyRaw || '').trim().toLowerCase();
      const val = rest.join(':').trim();
      if (key === 'user-agent') {
        inWildcard = val === '*';
      } else if (inWildcard && key === 'disallow' && val) {
        if (val === '/' || targetPath.startsWith(val)) {
          return {
            allowed: false,
            note: `Blocked by site robots.txt policy (Disallow: ${val}).`,
          };
        }
      }
    }
    return { allowed: true };
  } catch {
    // Missing/unreadable robots.txt does not block legitimate single-page public access
    return { allowed: true };
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|br)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function inferOpportunityType(text: string): ExternalOpportunityType {
  const lower = text.toLowerCase();
  if (/expression of interest|\beoi\b/.test(lower)) return 'Expression of Interest';
  if (/framework agreement/.test(lower)) return 'Framework Agreement';
  if (/request for quotation|\brfq\b/.test(lower)) return 'RFQ';
  if (/request for proposal|\brfp\b/.test(lower)) return 'RFP';
  if (/grant|consulting service/.test(lower)) return 'Grant / Institutional';
  if (/corporate|supplier notice/.test(lower)) return 'Corporate Procurement';
  return 'Public Tender';
}

function extractExplicitIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const iso = raw.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const parsed = Date.parse(raw);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return undefined;
}

function extractStatedDeadlineFromText(text: string): string | undefined {
  const m = text.match(
    /(?:deadline|closing\s+date|submission\s+(?:date|deadline)|due\s+date|bids?\s+due)\s*[:=-]?\s*((?:20\d{2}-\d{2}-\d{2})|(?:\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+20\d{2}))/i,
  );
  if (!m?.[1]) return undefined;
  return extractExplicitIsoDate(m[1]);
}

function matchesFilters(
  opp: DiscoveredOpportunityRecord,
  filters: OpportunityDiscoveryFilters,
): boolean {
  if (filters.sourceId && filters.sourceId !== 'all' && opp.sourceId !== filters.sourceId) {
    return false;
  }
  if (filters.q && filters.q.trim()) {
    const terms = filters.q.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const hay = `${opp.title} ${opp.description} ${opp.procuringOrganization} ${opp.category} ${opp.country ?? ''} ${opp.region ?? ''} ${opp.referenceNumber ?? ''}`.toLowerCase();
    if (!terms.every((t) => hay.includes(t))) return false;
  }
  if (filters.category && filters.category !== 'all') {
    if (!opp.category.toLowerCase().includes(filters.category.toLowerCase())) return false;
  }
  if (filters.organization && filters.organization.trim()) {
    if (!opp.procuringOrganization.toLowerCase().includes(filters.organization.trim().toLowerCase())) {
      return false;
    }
  }
  if (filters.country && filters.country.trim()) {
    const c = filters.country.trim().toLowerCase();
    const hay = `${opp.country ?? ''} ${opp.region ?? ''}`.toLowerCase();
    if (!hay.includes(c)) return false;
  }
  if (filters.opportunityType && filters.opportunityType !== 'all') {
    if (opp.opportunityType !== filters.opportunityType) return false;
  }
  if (filters.publishedAfter && opp.publicationDate) {
    if (opp.publicationDate < filters.publishedAfter) return false;
  }
  if (filters.deadlineBefore && opp.deadline) {
    if (opp.deadline > filters.deadlineBefore) return false;
  }
  return true;
}

function mapWorldBankNotice(raw: Record<string, unknown>, idKey: string): DiscoveredOpportunityRecord | null {
  const title = String(raw.project_name || raw.bid_description || raw.notice_text || '').trim();
  if (!title) return null;
  const noticeId = String(raw.id ?? idKey);
  const directUrl =
    sanitizeExternalLink(raw.url) ||
    `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(noticeId)}`;
  const description = String(raw.bid_description || raw.notice_text || title).replace(/\s+/g, ' ').trim();
  const publicationDate = extractExplicitIsoDate(raw.noticedate);
  const deadline = extractExplicitIsoDate(raw.submission_deadline_date);
  const country = typeof raw.project_ctry_name === 'string'
    ? raw.project_ctry_name
    : Array.isArray(raw.project_ctry_name)
      ? raw.project_ctry_name.map(String).join(', ')
      : undefined;
  const org = String(raw.borrower_contract_reference_no ? raw.project_name || 'World Bank Project' : raw.project_name || 'World Bank Notice').trim();
  const ref = typeof raw.bid_reference_no === 'string' && raw.bid_reference_no.trim()
    ? raw.bid_reference_no.trim()
    : undefined;

  return {
    id: `wb_${noticeId}`,
    sourceId: 'world-bank-proc',
    sourceName: 'World Bank Procurement Notices',
    sourceType: 'institutional-procurement',
    discoveryMode: 'live-public-api',
    isDemoFixture: false,
    sourceUrl: 'https://search.worldbank.org/api/v2/procnotices',
    originalLink: directUrl,
    referenceNumber: ref,
    title: title.slice(0, 180),
    procuringOrganization: org.slice(0, 140),
    country,
    region: typeof raw.regionname === 'string' ? raw.regionname : undefined,
    category: String(raw.procurement_group || raw.sector || raw.notice_type || 'Institutional Procurement'),
    opportunityType: inferOpportunityType(`${raw.notice_type ?? ''} ${title} ${description}`),
    publicationDate,
    deadline,
    description: description.slice(0, 600),
    rawSourceText: `${title}\n${description}\nNotice type: ${String(raw.notice_type ?? '')}\nCountry: ${country ?? ''}\nPublished: ${publicationDate ?? ''}\nDeadline: ${deadline ?? ''}`.slice(0, 4000),
    discoveredAt: new Date().toISOString(),
  };
}

/**
 * Live adapter for the official public keyless World Bank Procurement Notices JSON API.
 */
const worldBankAdapter: ExternalOpportunityAdapter = {
  source: PUBLIC_OPPORTUNITY_SOURCES[0],
  async search(filters) {
    const params = new URLSearchParams({
      format: 'json',
      rows: '15',
      os: '0',
    });
    if (filters.q && filters.q.trim()) {
      params.set('qterm', filters.q.trim());
    }
    if (filters.country && filters.country.trim()) {
      params.set('project_ctry_name', filters.country.trim());
    }
    const url = `https://search.worldbank.org/api/v2/procnotices?${params.toString()}`;
    const { text } = await safeFetchPublicText(url, 'application/json');
    const parsed = JSON.parse(text) as { procnotices?: Record<string, unknown> };
    const mapObj = parsed.procnotices && typeof parsed.procnotices === 'object' ? parsed.procnotices : {};
    const results: DiscoveredOpportunityRecord[] = [];
    for (const [key, val] of Object.entries(mapObj)) {
      if (!val || typeof val !== 'object') continue;
      const mapped = mapWorldBankNotice(val as Record<string, unknown>, key);
      if (mapped) results.push(mapped);
    }
    return results;
  },
};

function parseRssOrAtomFeed(
  xml: string,
  sourceUrl: string,
  sourceType: ExternalOpportunitySourceType,
): DiscoveredOpportunityRecord[] {
  const results: DiscoveredOpportunityRecord[] = [];
  const itemMatches = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  const host = new URL(sourceUrl).hostname;

  const extractTag = (block: string, tag: string): string => {
    const m = block.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'));
    return m?.[1] ? stripHtmlToText(m[1]).trim() : '';
  };

  for (let i = 0; i < Math.min(itemMatches.length, 20); i++) {
    const block = itemMatches[i];
    const title = extractTag(block, 'title');
    if (!title) continue;
    const desc = extractTag(block, 'description') || extractTag(block, 'summary') || extractTag(block, 'content');
    const linkMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
    const linkRaw = linkMatch?.[1] || extractTag(block, 'link');
    const safeLink = resolveExternalLink(linkRaw, sourceUrl) || sourceUrl;
    const pubDate = extractExplicitIsoDate(extractTag(block, 'pubDate') || extractTag(block, 'updated') || extractTag(block, 'published'));
    const combinedText = `${title}\n${desc}`;
    const deadline = extractStatedDeadlineFromText(combinedText);

    results.push({
      id: `feed_${host.replace(/[^a-z0-9]/gi, '_')}_${i}_${Date.now().toString(36)}`,
      sourceId: 'public-feed-url',
      sourceName: `Public Feed (${host})`,
      sourceType,
      discoveryMode: 'live-public-feed',
      isDemoFixture: false,
      sourceUrl,
      originalLink: safeLink,
      title: title.slice(0, 180),
      procuringOrganization: extractTag(block, 'author') || host,
      category: extractTag(block, 'category') || 'Public Announcement',
      opportunityType: inferOpportunityType(combinedText),
      publicationDate: pubDate,
      deadline,
      description: desc.slice(0, 600) || title,
      rawSourceText: combinedText.slice(0, 4000),
      extractionWarnings: deadline ? undefined : ['No submission deadline explicitly detected in feed entry.'],
      discoveredAt: new Date().toISOString(),
    });
  }
  return results;
}

/**
 * Discovers candidate opportunities from any accessible public webpage, RSS/Atom feed,
 * or open JSON feed URL. Respects robots.txt, rate limits, redirect safety, and size limits.
 * Never fabricates deadlines, eligibility facts, or references not present in the source text.
 */
export async function discoverOpportunitiesFromPublicUrl(
  rawUrl: string,
  sourceType: ExternalOpportunitySourceType = 'public-portal',
): Promise<{
  opportunities: DiscoveredOpportunityRecord[];
  notice: string;
  blockedByPolicy?: boolean;
}> {
  if (!isSafePublicUrl(rawUrl)) {
    return {
      opportunities: [],
      blockedByPolicy: true,
      notice: 'URL was rejected by public-network safety checks. Use a valid public http:// or https:// URL.',
    };
  }

  const robots = await checkRobotsAllowed(rawUrl);
  if (!robots.allowed) {
    return {
      opportunities: [],
      blockedByPolicy: true,
      notice: robots.note || 'Blocked by website robots.txt policy.',
    };
  }

  const { finalUrl, contentType, text } = await safeFetchPublicText(rawUrl);
  const host = new URL(finalUrl).hostname;

  if (contentType.includes('json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
    const parsed = JSON.parse(text) as unknown;
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { items?: unknown[] })?.items)
        ? (parsed as { items: unknown[] }).items
        : Array.isArray((parsed as { opportunities?: unknown[] })?.opportunities)
          ? (parsed as { opportunities: unknown[] }).opportunities
          : Array.isArray((parsed as { tenders?: unknown[] })?.tenders)
            ? (parsed as { tenders: unknown[] }).tenders
            : [];

    const mapped: DiscoveredOpportunityRecord[] = rawList
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 20)
      .map((item, idx) => {
        const title = String(item.title ?? item.name ?? 'Untitled Notice').trim();
        const desc = String(item.description ?? item.summary ?? title).trim();
        const deadline = extractExplicitIsoDate(item.deadline ?? item.closingDate ?? item.dueDate);
        return {
          id: `json_${host.replace(/[^a-z0-9]/gi, '_')}_${idx}_${Date.now().toString(36)}`,
          sourceId: 'public-json-url',
          sourceName: `Public JSON Feed (${host})`,
          sourceType,
          discoveryMode: 'live-public-feed',
          isDemoFixture: false,
          sourceUrl: finalUrl,
          originalLink: resolveExternalLink(item.url ?? item.link ?? item.originalLink, finalUrl) || finalUrl,
          referenceNumber: typeof item.referenceNumber === 'string' ? item.referenceNumber : typeof item.reference === 'string' ? item.reference : undefined,
          title: title.slice(0, 180),
          procuringOrganization: String(item.organization ?? item.procuringOrganization ?? item.buyer ?? host),
          country: typeof item.country === 'string' ? item.country : undefined,
          category: String(item.category ?? 'Public Procurement'),
          opportunityType: inferOpportunityType(`${title} ${desc}`),
          publicationDate: extractExplicitIsoDate(item.publicationDate ?? item.publishedAt ?? item.date),
          deadline,
          description: desc.slice(0, 600),
          rawSourceText: `${title}\n${desc}`.slice(0, 4000),
          extractionWarnings: deadline ? undefined : ['No submission deadline stated in feed item.'],
          discoveredAt: new Date().toISOString(),
        };
      });

    return {
      opportunities: mapped,
      notice: mapped.length > 0
        ? `Extracted ${mapped.length} live opportunity item(s) from ${host}.`
        : `Connected to ${host}, but no standard opportunity items were found in the JSON response.`,
    };
  }

  if (contentType.includes('xml') || /<(?:rss|feed)\b/i.test(text.slice(0, 400))) {
    const feedItems = parseRssOrAtomFeed(text, finalUrl, sourceType);
    return {
      opportunities: feedItems,
      notice: feedItems.length > 0
        ? `Extracted ${feedItems.length} live notice(s) from public feed ${host}.`
        : `No RSS/Atom notice entries found in ${host}.`,
    };
  }

  // Public HTML page extraction (read-only, single page, no auth/CAPTCHA bypass)
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const metaDescMatch = text.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  const plainText = stripHtmlToText(text);

  if (plainText.length < 40) {
    return {
      opportunities: [],
      notice: `Page ${host} returned minimal readable text (it may require JavaScript rendering or login).`,
    };
  }

  // Extract individual tender notice links from HTML listing pages so users go straight to each exact tender
  const tenderLinks: DiscoveredOpportunityRecord[] = [];
  const seenHref = new Set<string>();
  const anchorRegex = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const noticeKeywords = /\b(tender|rfp|rfq|bid|procurement|solicitation|notice|eoi|expression of interest|supply of|purchase of|laptop|printer|server|network|switch|scanner|ups|it equipment|hardware|software|ict)\b/i;
  let match: RegExpExecArray | null;
  while ((match = anchorRegex.exec(text)) !== null && tenderLinks.length < 20) {
    const rawHref = match[1];
    const label = stripHtmlToText(match[2]).replace(/\s+/g, ' ').trim();
    if (label.length < 18 || label.length > 220) continue;
    if (/^(home|about|contact|login|sign in|register|privacy|terms|cookies|faq|read more|view all|next|previous|download)$/i.test(label)) {
      continue;
    }
    const resolved = resolveExternalLink(rawHref, finalUrl);
    if (!resolved || resolved === finalUrl || seenHref.has(resolved)) continue;
    if (!noticeKeywords.test(`${label} ${rawHref}`)) continue;
    seenHref.add(resolved);
    tenderLinks.push({
      id: `link_${host.replace(/[^a-z0-9]/gi, '_')}_${tenderLinks.length}_${Date.now().toString(36)}`,
      sourceId: 'public-page-url',
      sourceName: host,
      sourceType,
      discoveryMode: 'live-public-page',
      isDemoFixture: false,
      sourceUrl: finalUrl,
      originalLink: resolved,
      title: label.slice(0, 180),
      procuringOrganization: host,
      category: 'Public Web Notice',
      opportunityType: inferOpportunityType(label),
      description: label,
      rawSourceText: label,
      discoveredAt: new Date().toISOString(),
    });
  }

  if (tenderLinks.length >= 2) {
    return {
      opportunities: tenderLinks,
      notice: `Found ${tenderLinks.length} tender link(s) on ${host}.`,
    };
  }

  const pageTitle = titleMatch?.[1] ? stripHtmlToText(titleMatch[1]).slice(0, 160) : `Public Notice — ${host}`;
  const description = (metaDescMatch?.[1] ? stripHtmlToText(metaDescMatch[1]) : plainText.slice(0, 500)).trim();
  const deadline = extractStatedDeadlineFromText(plainText);
  const pubDate = extractExplicitIsoDate(
    plainText.match(/(?:published|posted|date)\s*[:=-]?\s*(20\d{2}-\d{2}-\d{2})/i)?.[1],
  );

  const opp: DiscoveredOpportunityRecord = {
    id: `page_${host.replace(/[^a-z0-9]/gi, '_')}_${Date.now().toString(36)}`,
    sourceId: 'public-page-url',
    sourceName: `Public Webpage (${host})`,
    sourceType,
    discoveryMode: 'live-public-page',
    isDemoFixture: false,
    sourceUrl: finalUrl,
    originalLink: finalUrl,
    title: pageTitle,
    procuringOrganization: host,
    category: 'Public Web Notice',
    opportunityType: inferOpportunityType(`${pageTitle} ${plainText.slice(0, 1200)}`),
    publicationDate: pubDate,
    deadline,
    description: description.slice(0, 600),
    rawSourceText: plainText.slice(0, 4000),
    extractionWarnings: [
      'Extracted from public HTML page text — verify scope, eligibility, and official deadline directly on the original website.',
      ...(deadline ? [] : ['No submission deadline was explicitly detected on the page.']),
    ],
    discoveredAt: new Date().toISOString(),
  };

  return {
    opportunities: [opp],
    notice: `Extracted 1 public webpage notice from ${host}. Review the original link before acting.`,
  };
}

export async function discoverPublicOpportunities(
  filters: OpportunityDiscoveryFilters = {},
): Promise<OpportunityDiscoveryResult> {
  const retrievedAt = new Date().toISOString();
  const includeDemo = filters.includeDemo ?? true;
  const sourcesQueried: OpportunityDiscoveryResult['sourcesQueried'] = [];
  const collected: DiscoveredOpportunityRecord[] = [];

  const queryLiveWorldBank = !filters.sourceId || filters.sourceId === 'all' || filters.sourceId === 'world-bank-proc';
  if (queryLiveWorldBank) {
    try {
      const liveItems = await worldBankAdapter.search(filters);
      const filteredLive = liveItems.filter((item) => matchesFilters(item, filters));
      collected.push(...filteredLive);
      sourcesQueried.push({
        sourceId: worldBankAdapter.source.id,
        sourceName: worldBankAdapter.source.name,
        status: 'live-ok',
        resultCount: filteredLive.length,
        message: `Connected to official public API (${liveItems.length} fetched, ${filteredLive.length} matching filters).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External API unreachable';
      sourcesQueried.push({
        sourceId: worldBankAdapter.source.id,
        sourceName: worldBankAdapter.source.name,
        status: 'unavailable',
        resultCount: 0,
        message: `World Bank public API unavailable (${msg}).`,
      });
    }
  }

  if (includeDemo && (!filters.sourceId || filters.sourceId === 'all' || filters.sourceId === 'demo-fixtures')) {
    const filteredDemo = DEMO_DISCOVERED_OPPORTUNITIES.filter((item) => matchesFilters(item, filters));
    collected.push(...filteredDemo);
    sourcesQueried.push({
      sourceId: 'demo-fixtures',
      sourceName: 'Demonstration Fixtures',
      status: 'demo-fixture',
      resultCount: filteredDemo.length,
      message: 'Sample records clearly labeled as demonstration fixtures.',
    });
  }

  const deduped = deduplicateOpportunities(collected);
  const liveCount = deduped.filter((o) => !o.isDemoFixture).length;
  const demoCount = deduped.filter((o) => o.isDemoFixture).length;
  const wbUnavailable = sourcesQueried.some((s) => s.sourceId === 'world-bank-proc' && s.status === 'unavailable');

  const notice =
    liveCount > 0 && demoCount > 0
      ? `Showing ${liveCount} live public notice(s) and ${demoCount} clearly labeled demonstration fixture(s).`
      : liveCount > 0
        ? `Showing ${liveCount} live public notice(s). Verify requirements and deadlines on the original source link.`
        : wbUnavailable
          ? `Live public procurement API could not be reached in this environment. ${demoCount > 0 ? `Showing ${demoCount} clearly labeled demonstration fixture(s).` : 'Try inspecting a public URL/feed or enabling demo fixtures.'}`
          : demoCount > 0
            ? `Showing ${demoCount} clearly labeled demonstration fixture(s). No live public records matched the current filters.`
            : 'No public opportunities matched your filters. Broaden filters or inspect a public procurement URL.';

  return {
    opportunities: deduped,
    sourcesQueried,
    liveCount,
    demoCount,
    hasLiveData: liveCount > 0,
    notice,
    retrievedAt,
  };
}
