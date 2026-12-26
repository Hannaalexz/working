import type { ExternalOpportunitySourceType } from '../types/enterprise.ts';

export interface ConfiguredTenderWebsite {
  id: string;
  name: string;
  url: string;
  sourceType: ExternalOpportunitySourceType;
  enabled: boolean;
}

export interface NotificationSettings {
  stockAlerts: boolean;
  customerAlerts: boolean;
  tenderAlerts: boolean;
  warrantyAlerts: boolean;
  quotationAlerts: boolean;
}

export interface WorkspaceSettings {
  companyName: string;
  defaultRegion: string;
  defaultCurrency: 'USD' | 'ETB' | 'EUR';
  contactEmail: string;
  includeDemoListings: boolean;
  tenderWebsites: ConfiguredTenderWebsite[];
  notifications: NotificationSettings;
}

export const WORKSPACE_SETTINGS_EVENT = 'amu:workspace-settings-updated';
const STORAGE_KEY = 'amu_workspace_settings_v1';

export const DEFAULT_TENDER_WEBSITES: ConfiguredTenderWebsite[] = [
  {
    id: 'world-bank-proc',
    name: 'World Bank Procurement Notices',
    url: 'https://search.worldbank.org/api/v2/procnotices',
    sourceType: 'institutional-procurement',
    enabled: true,
  },
  {
    id: 'egp-ethiopia',
    name: 'eGP Ethiopia Public Tenders',
    url: 'https://production.egp.gov.et/',
    sourceType: 'government-tender',
    enabled: false,
  },
  {
    id: 'un-procurement',
    name: 'UN Global Marketplace Notices',
    url: 'https://www.ungm.org/Public/Notice',
    sourceType: 'public-portal',
    enabled: false,
  },
];

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  companyName: 'AMU',
  defaultRegion: 'Ethiopia',
  defaultCurrency: 'USD',
  contactEmail: '',
  includeDemoListings: true,
  tenderWebsites: DEFAULT_TENDER_WEBSITES,
  notifications: {
    stockAlerts: true,
    customerAlerts: true,
    tenderAlerts: true,
    warrantyAlerts: true,
    quotationAlerts: true,
  },
};

export function loadWorkspaceSettings(): WorkspaceSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WORKSPACE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<WorkspaceSettings>;
    const websites = Array.isArray(parsed.tenderWebsites)
      ? parsed.tenderWebsites.filter(
          (w): w is ConfiguredTenderWebsite =>
            Boolean(w && typeof w.id === 'string' && typeof w.name === 'string' && typeof w.url === 'string'),
        )
      : DEFAULT_TENDER_WEBSITES;
    return {
      companyName:
        typeof parsed.companyName === 'string' && parsed.companyName.trim()
          ? parsed.companyName.trim()
          : DEFAULT_WORKSPACE_SETTINGS.companyName,
      defaultRegion:
        typeof parsed.defaultRegion === 'string'
          ? parsed.defaultRegion.trim()
          : DEFAULT_WORKSPACE_SETTINGS.defaultRegion,
      defaultCurrency:
        parsed.defaultCurrency === 'ETB' || parsed.defaultCurrency === 'EUR' || parsed.defaultCurrency === 'USD'
          ? parsed.defaultCurrency
          : 'USD',
      contactEmail: typeof parsed.contactEmail === 'string' ? parsed.contactEmail.trim() : '',
      includeDemoListings:
        typeof parsed.includeDemoListings === 'boolean' ? parsed.includeDemoListings : true,
      tenderWebsites: websites,
      notifications: {
        stockAlerts: parsed.notifications?.stockAlerts ?? true,
        customerAlerts: parsed.notifications?.customerAlerts ?? true,
        tenderAlerts: parsed.notifications?.tenderAlerts ?? true,
        warrantyAlerts: parsed.notifications?.warrantyAlerts ?? true,
        quotationAlerts: parsed.notifications?.quotationAlerts ?? true,
      },
    };
  } catch {
    return DEFAULT_WORKSPACE_SETTINGS;
  }
}

export function saveWorkspaceSettings(next: WorkspaceSettings): WorkspaceSettings {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(WORKSPACE_SETTINGS_EVENT, { detail: next }));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function makeWebsiteId(): string {
  return `site_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function formatSourceTypeLabel(type: ExternalOpportunitySourceType): string {
  switch (type) {
    case 'government-tender':
      return 'Government Tender';
    case 'institutional-procurement':
      return 'Institutional';
    case 'corporate-announcement':
      return 'Corporate';
    case 'public-feed':
      return 'RSS / JSON Feed';
    default:
      return 'Public Portal';
  }
}
