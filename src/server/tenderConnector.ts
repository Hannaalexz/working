import type { TenderOpportunityRecord } from '../types/enterprise.js';

export interface TenderConnectorResponse {
  configured: boolean;
  mode: 'live-api' | 'demo-fixture' | 'unconfigured';
  tenders: TenderOpportunityRecord[];
  missingIntegrationFields: string[];
  notice: string;
}

const DEMO_TENDER_FIXTURES: TenderOpportunityRecord[] = [
  {
    id: 'alta_tnd_demo_01',
    source: 'demo-fixture',
    isExternalLive: false,
    tenderRef: 'ALTA-2026-041',
    title: 'Branch Office Multifunction Printing & Scanning Upgrade',
    procuringOrganization: 'Demo Commercial Bank Ethiopia',
    deadline: '2026-12-30',
    category: 'Printing & Imaging',
    branchId: 'branch_addis_hq',
    requiredItemsSummary: 'Enterprise MFPs, high-speed ADF scanners, and starter toner cartridges.',
    requiredDocuments: [
      'Valid Ethiopian business license and TIN',
      'Authorized OEM reseller letter',
      'Manufacturer datasheets & warranty terms',
    ],
    suppliedEligibilityFacts: [
      'Valid Ethiopian business license and TIN required',
      'Minimum 24-month on-site warranty & preventive maintenance',
      'Authorized OEM reseller letter required at submission',
    ],
    eligibilityStatusSupplied: 'Conditional',
    advisoryReadinessSummary:
      'Advisory only: 120-day supply history matches print/scan scope. Confirm OEM letter and bid bond before submission.',
    advisoryComplianceReadiness: 'Requires clarification',
    internalStatus: 'Reviewing',
    externalUrl: 'https://tenders.alta.example/tenders/ALTA-2026-041',
    lastSyncedAt: '2026-12-21T00:00:00.000Z',
  },
  {
    id: 'alta_tnd_demo_02',
    source: 'demo-fixture',
    isExternalLive: false,
    tenderRef: 'ALTA-2026-047',
    title: 'University Computer Lab Workstations & Dual Display Bundle',
    procuringOrganization: 'Demo Tech Institute',
    deadline: '2027-01-12',
    category: 'Computers & Displays',
    branchId: 'branch_addis_hq',
    requiredItemsSummary: 'Laptops with dual monitors, USB-C docking stations, and 3-year coverage.',
    requiredDocuments: [
      'Dual-display dock datasheet',
      'Windows 11 Pro OS compatibility sheet',
      '3-year warranty coverage statement',
    ],
    suppliedEligibilityFacts: [
      'Dual-monitor docking capability required per workstation',
      'Windows 11 Pro OS compatibility documentation mandatory',
      '3-year parts and labor coverage requested',
    ],
    eligibilityStatusSupplied: 'Unknown',
    advisoryReadinessSummary:
      'Advisory only: Verify dual-display dock datasheets and OS driver evidence in Compliance Matrix before quoting.',
    advisoryComplianceReadiness: 'Requires clarification',
    internalStatus: 'Preparing Proposal',
    externalUrl: 'https://tenders.alta.example/tenders/ALTA-2026-047',
    lastSyncedAt: '2026-12-21T00:00:00.000Z',
  },
];

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    // Block SSRF targets: loopback, link-local metadata, private RFC1918 IPv4 literals
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeOptionalLink(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read-only integration boundary for the external ALTA Tender Application.
 * Never rebuilds tender management inside AMU; consumes approved read-only JSON
 * when AMU_TENDER_API_URL is configured (with optional AMU_TENDER_API_KEY).
 */
export async function fetchTenderOpportunities(options?: {
  allowDemoFixtures?: boolean;
}): Promise<TenderConnectorResponse> {
  const apiUrl = (process.env.AMU_TENDER_API_URL || '').trim();
  const apiKey = (process.env.AMU_TENDER_API_KEY || '').trim();
  const allowDemoFixtures = options?.allowDemoFixtures ?? true;

  const missingIntegrationFields: string[] = [];
  if (!apiUrl) missingIntegrationFields.push('AMU_TENDER_API_URL (approved read-only endpoint)');
  if (!apiKey) missingIntegrationFields.push('AMU_TENDER_API_KEY (read-only bearer token)');

  if (!apiUrl) {
    return {
      configured: false,
      mode: allowDemoFixtures ? 'demo-fixture' : 'unconfigured',
      tenders: allowDemoFixtures ? DEMO_TENDER_FIXTURES : [],
      missingIntegrationFields,
      notice: allowDemoFixtures
        ? 'ALTA Tender API is not yet configured. Showing sample read-only fixture records clearly labeled as demo data — supplied eligibility facts are separated from Sales Intelligence advisory notes.'
        : 'ALTA Tender API is not configured. Set AMU_TENDER_API_URL and AMU_TENDER_API_KEY to enable live read-only sync.',
    };
  }

  if (!isSafeExternalUrl(apiUrl)) {
    return {
      configured: false,
      mode: 'unconfigured',
      tenders: [],
      missingIntegrationFields: ['Valid public HTTP/HTTPS AMU_TENDER_API_URL (non-private host)'],
      notice: 'Configured AMU_TENDER_API_URL was blocked by outbound URL safety checks.',
    };
  }

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(apiUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const payload = (await res.json()) as unknown;
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray((payload as { tenders?: unknown[] })?.tenders)
        ? (payload as { tenders: unknown[] }).tenders
        : [];

    const tenders: TenderOpportunityRecord[] = rawList
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 100)
      .map((item, idx) => ({
        id: String(item.id ?? `alta_${idx}`),
        source: 'alta-tender-api',
        isExternalLive: true,
        tenderRef: String(item.tenderRef ?? item.reference ?? `TND-${idx + 1}`),
        title: String(item.title ?? 'Untitled Tender'),
        procuringOrganization: String(
          item.procuringOrganization ?? item.issuingAuthority ?? item.buyer ?? 'External Authority',
        ),
        deadline: String(item.deadline ?? ''),
        category: String(item.category ?? 'General'),
        branchId: typeof item.branchId === 'string' ? item.branchId : undefined,
        requiredItemsSummary: String(item.requiredItemsSummary ?? item.scope ?? ''),
        requiredDocuments: Array.isArray(item.requiredDocuments)
          ? item.requiredDocuments.map((d) => String(d)).slice(0, 20)
          : [],
        suppliedEligibilityFacts: Array.isArray(item.eligibilityFacts)
          ? item.eligibilityFacts.map((f) => String(f)).slice(0, 20)
          : Array.isArray(item.suppliedEligibilityFacts)
            ? item.suppliedEligibilityFacts.map((f) => String(f)).slice(0, 20)
            : [],
        eligibilityStatusSupplied:
          item.eligibilityStatusSupplied === 'Eligible' ||
          item.eligibilityStatusSupplied === 'Conditional' ||
          item.eligibilityStatusSupplied === 'Ineligible'
            ? item.eligibilityStatusSupplied
            : 'Unknown',
        advisoryReadinessSummary:
          'Advisory only: Readiness notes do not override official eligibility decisions from the ALTA Tender Application.',
        advisoryComplianceReadiness: 'Requires clarification',
        internalStatus:
          item.internalStatus === 'Preparing Proposal' ||
          item.internalStatus === 'Submitted Externally' ||
          item.internalStatus === 'No-Bid'
            ? item.internalStatus
            : 'Reviewing',
        externalUrl: sanitizeOptionalLink(item.externalUrl ?? item.url),
        lastSyncedAt: new Date().toISOString(),
      }));

    return {
      configured: true,
      mode: 'live-api',
      tenders,
      missingIntegrationFields: [],
      notice: `Loaded ${tenders.length} read-only tender record(s) from the configured ALTA Tender API.`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return {
      configured: true,
      mode: allowDemoFixtures ? 'demo-fixture' : 'unconfigured',
      tenders: allowDemoFixtures ? DEMO_TENDER_FIXTURES : [],
      missingIntegrationFields: [],
      notice: `Could not reach ALTA Tender API (${msg}). ${allowDemoFixtures ? 'Showing sample demo fixture records.' : 'No live tender records available.'}`,
    };
  }
}
