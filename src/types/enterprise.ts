export enum EnterpriseRole {
  SYSTEM_ADMIN = 'System Administrator',
  EXECUTIVE = 'Executive Management',
  SALES_MANAGER = 'Sales Manager',
  SALES_REP = 'Sales Representative',
  INVENTORY_MANAGER = 'Inventory Manager',
  WAREHOUSE_OFFICER = 'Warehouse Officer',
  PROCUREMENT_OFFICER = 'Procurement Officer',
  CRM_MANAGER = 'Customer Relationship Manager',
  ASSET_MANAGER = 'Asset Manager',
  SERVICE_TECH = 'Service Technician',
  FINANCE_OFFICER = 'Finance Officer',
  AUDITOR = 'Read-Only Auditor',
}

export const ALL_ROLES: EnterpriseRole[] = Object.values(EnterpriseRole);

export interface RolePermissions {
  viewCostsAndMargins: boolean;
  viewCustomerPii: boolean;
  approveQuotations: boolean;
  approvePurchaseOrders: boolean;
  manageInventory: boolean;
  createQuotations: boolean;
  approveOutreach: boolean;
  manageAssetsAndService: boolean;
  manageUsersAndIntegrations: boolean;
  viewAuditLogs: boolean;
  exportReports: boolean;
}

export const ROLE_PERMISSIONS: Record<EnterpriseRole, RolePermissions> = {
  [EnterpriseRole.SYSTEM_ADMIN]: {
    viewCostsAndMargins: true,
    viewCustomerPii: true,
    approveQuotations: true,
    approvePurchaseOrders: true,
    manageInventory: true,
    createQuotations: true,
    approveOutreach: true,
    manageAssetsAndService: true,
    manageUsersAndIntegrations: true,
    viewAuditLogs: true,
    exportReports: true,
  },
  [EnterpriseRole.EXECUTIVE]: {
    viewCostsAndMargins: true,
    viewCustomerPii: true,
    approveQuotations: true,
    approvePurchaseOrders: true,
    manageInventory: true,
    createQuotations: true,
    approveOutreach: true,
    manageAssetsAndService: true,
    manageUsersAndIntegrations: true,
    viewAuditLogs: true,
    exportReports: true,
  },
  [EnterpriseRole.SALES_MANAGER]: {
    viewCostsAndMargins: true,
    viewCustomerPii: true,
    approveQuotations: true,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: true,
    approveOutreach: true,
    manageAssetsAndService: true,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.SALES_REP]: {
    viewCostsAndMargins: false,
    viewCustomerPii: true,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: true,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.INVENTORY_MANAGER]: {
    viewCostsAndMargins: true,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: true,
    manageInventory: true,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.WAREHOUSE_OFFICER]: {
    viewCostsAndMargins: false,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: true,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.PROCUREMENT_OFFICER]: {
    viewCostsAndMargins: true,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: true,
    manageInventory: true,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.CRM_MANAGER]: {
    viewCostsAndMargins: false,
    viewCustomerPii: true,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: true,
    approveOutreach: true,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.ASSET_MANAGER]: {
    viewCostsAndMargins: false,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: true,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: true,
  },
  [EnterpriseRole.SERVICE_TECH]: {
    viewCostsAndMargins: false,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: true,
    manageUsersAndIntegrations: false,
    viewAuditLogs: false,
    exportReports: false,
  },
  [EnterpriseRole.FINANCE_OFFICER]: {
    viewCostsAndMargins: true,
    viewCustomerPii: false,
    approveQuotations: true,
    approvePurchaseOrders: true,
    manageInventory: false,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: true,
    exportReports: true,
  },
  [EnterpriseRole.AUDITOR]: {
    viewCostsAndMargins: false,
    viewCustomerPii: false,
    approveQuotations: false,
    approvePurchaseOrders: false,
    manageInventory: false,
    createQuotations: false,
    approveOutreach: false,
    manageAssetsAndService: false,
    manageUsersAndIntegrations: false,
    viewAuditLogs: true,
    exportReports: true,
  },
};

export interface AuthContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  role: EnterpriseRole;
  branchId: string;
  allowedBranchIds: string[];
  allowAllBranches: boolean;
  active: boolean;
  permissions: RolePermissions;
}

export type DataSourceMode = 'synthetic-demo' | 'odoo-readonly';

export interface DataProvenance {
  source: 'synthetic-demo' | 'odoo-live';
  mode?: DataSourceMode;
  isSynthetic: boolean;
  authoritativeForBusinessOps: boolean;
  label: string;
  note: string;
  retrievedAt?: string;
  mappingWarnings?: string[];
}

export interface OdooModelMappingSummary {
  domain: string;
  odooModel: string;
  status: 'mapped-standard' | 'partial-custom-fields' | 'unconfirmed-custom-model' | 'missing-in-odoo';
  mappedFields: string[];
  missingOrUnconfirmedFields: string[];
  confirmationRequired: boolean;
  notes: string;
}

export interface IntegrationDiagnosticsResponse {
  mode: DataSourceMode;
  configPresent: boolean;
  missingEnvVars: string[];
  authMethod: 'jsonrpc-apikey' | 'jsonrpc-password' | 'none';
  connectionStatus:
    | 'standby-synthetic'
    | 'not-configured'
    | 'connected'
    | 'auth-failed'
    | 'unavailable';
  authenticationStatus: 'not-attempted' | 'authenticated' | 'failed';
  lastSuccessfulHealthCheckAt: string | null;
  lastRetrievalAt: string | null;
  latencyMs: number | null;
  serverVersion: string | null;
  errorSummary: string | null;
  readOnlyEnforced: true;
  mappingStatus: OdooModelMappingSummary[];
  missingRequiredModels: string[];
  missingRequiredFields: Array<{ domain: string; fields: string[] }>;
}

export interface WorkspaceRedactions {
  costsAndMarginsRedacted: boolean;
  customerPiiRedacted: boolean;
  serviceCostsRedacted: boolean;
  integrationEndpointsRedacted: boolean;
}

export type ProductCategory =
  | 'Multifunction Printer'
  | 'Office Printer'
  | 'IT Hardware'
  | 'Scanner'
  | 'Toner Cartridge'
  | 'Ink & Supplies'
  | 'Maintenance Kit';

export type CustomerSegment =
  | 'Corporate Enterprise'
  | 'Banking & Finance'
  | 'Government & NGO'
  | 'SME'
  | 'Education & Healthcare';

export type RetentionTier = 'High-Value' | 'Loyal' | 'At-Risk' | 'Inactive';

export type QuotationStatus =
  | 'Draft'
  | 'Pending Approval'
  | 'Approved'
  | 'Sent'
  | 'Accepted'
  | 'Rejected'
  | 'Expired'
  | 'Converted';

export type PurchaseOrderStatus =
  | 'Pending Approval'
  | 'Approved'
  | 'Ordered'
  | 'Received'
  | 'Cancelled';

export type ReplenishmentStatus =
  | 'Identified'
  | 'Queued for Approval'
  | 'Approved & Sent'
  | 'Converted'
  | 'Dismissed';

export type AssetStatus = 'Active' | 'Service Required' | 'Decommissioned' | 'Pending Refresh';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: EnterpriseRole;
  branchId: string;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Branch {
  id: string;
  name: string;
  city: string;
  warehouseCode: string;
  managerName: string;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  brand: string;
  model: string;
  category: ProductCategory;
  sellingPrice: number;
  costPrice: number;
  maxDiscountPct: number;
  warrantyMonths: number;
  yieldPages?: number;
  monthlyDutyCycle?: number;
  duplex?: boolean;
  networked?: boolean;
  supplierName: string;
  specsSummary: string;
  compatibleSkus?: string[];
  active: boolean;
}

export interface InventoryItem {
  id: string;
  productId: string;
  sku: string;
  branchId: string;
  availableQty: number;
  committedQty: number;
  onOrderQty: number;
  leadTimeDays: number;
  avgDailyDemand: number;
  demandStdDev?: number;
  reorderPoint: number;
  safetyStock: number;
  eoq: number;
  daysSinceLastSale?: number;
  updatedBy: string;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  productId: string;
  sku: string;
  productName: string;
  branchId: string;
  supplierName: string;
  quantity: number;
  unitCost: number;
  totalCost: number;
  status: PurchaseOrderStatus;
  rationale: string;
  requestedByUid: string;
  approvedByUid?: string;
}

export interface Customer {
  id: string;
  name: string;
  segment: CustomerSegment;
  city: string;
  branchId: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  assignedRepUid?: string;
  consentEmail: boolean;
  consentSms: boolean;
  consentWhatsapp: boolean;
  lifetimeValue: number;
  avgOrderValue?: number;
  purchaseFrequencyDays: number;
  lastPurchaseDate?: string;
  retentionTier: RetentionTier;
}

export interface QuotationItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface Quotation {
  id: string;
  quoteNumber: string;
  version: number;
  customerId: string;
  customerName: string;
  branchId: string;
  status: QuotationStatus;
  items: QuotationItem[];
  subtotal: number;
  discountPct: number;
  taxAmount: number;
  deliveryFee?: number;
  totalAmount: number;
  paymentTerms?: string;
  notes?: string;
  lostReason?: string;
  createdByUid: string;
  approvedByUid?: string;
}

export interface SalesOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  branchId: string;
  productId: string;
  sku: string;
  quantity: number;
  totalAmount: number;
  orderDate: string;
  quotationId?: string;
  createdByUid: string;
}

export interface ReplenishmentOpportunity {
  id: string;
  customerId: string;
  customerName: string;
  consumableSku: string;
  consumableName: string;
  installedModel?: string;
  predictionBasis: 'Device Telemetry' | 'Historical Interval' | 'Estimated Volume';
  expectedDate: string;
  recommendedQty: number;
  confidencePct: number;
  estimatedValue?: number;
  channel: 'Email' | 'SMS' | 'WhatsApp' | 'CRM Notification';
  draftMessage?: string;
  status: ReplenishmentStatus;
  ownerUid: string;
}

export interface Asset {
  id: string;
  assetTag: string;
  serialNumber: string;
  productId: string;
  sku: string;
  brand: string;
  model: string;
  customerId: string;
  customerName: string;
  branchId: string;
  installationLocation: string;
  installationDate: string;
  warrantyStart: string;
  warrantyExpiry: string;
  status: AssetStatus;
  assignedTechnician?: string;
  monthlyPageVolume?: number;
  compatibleConsumableSkus?: string[];
  createdByUid: string;
}

export interface ServiceRecord {
  id: string;
  assetId: string;
  serialNumber: string;
  customerId: string;
  customerName: string;
  faultDescription: string;
  diagnosis?: string;
  partsReplaced?: string;
  laborCost: number;
  serviceCost: number;
  warrantyClaimStatus: 'Covered Under Warranty' | 'Out of Warranty' | 'Claim Pending' | 'Resolved';
  technicianName: string;
  serviceDate: string;
  nextMaintenanceDate?: string;
  resolutionStatus: 'Open' | 'In Progress' | 'Resolved';
  createdByUid: string;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  category: 'Product Manual' | 'Warranty Policy' | 'Pricing Policy' | 'Service SOP' | 'Sales Playbook';
  contentText: string;
  uploadedByUid: string;
}

export interface AiConversation {
  id: string;
  ownerUid: string;
  title: string;
  moduleContext: string;
}

export interface AiMessage {
  id: string;
  ownerUid: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: string[];
  citations?: string[];
  tokenEstimate?: number;
}

export interface IntegrationConfig {
  id: string;
  name: string;
  category: 'ERP' | 'Accounting' | 'CRM' | 'WMS' | 'Messaging' | 'Device Monitoring' | 'Supplier EDI';
  status: 'Connected' | 'Standby' | 'Error' | 'Disabled';
  syncSchedule: string;
  endpointUrl?: string;
  lastSyncAt?: string;
  recordsSynced: number;
  updatedByUid: string;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt?: unknown;
}

export interface PendingAiProposal {
  proposalType: 'quotation_draft' | 'purchase_order' | 'customer_outreach';
  title: string;
  summary: string;
  payload: Record<string, unknown>;
}

export type FilteredProduct = Omit<Product, 'costPrice'> & {
  costPrice?: number;
  grossMarginPct?: number;
};

export type FilteredPurchaseOrder = Omit<PurchaseOrder, 'unitCost' | 'totalCost'> & {
  unitCost?: number;
  totalCost?: number;
};

export type FilteredCustomer = Omit<Customer, 'contactName' | 'contactEmail' | 'contactPhone'> & {
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
};

export type FilteredQuotation = Quotation & {
  estimatedMarginPct?: number;
};

export type FilteredReplenishmentOpportunity = Omit<ReplenishmentOpportunity, 'draftMessage'> & {
  draftMessage?: string;
};

export type FilteredServiceRecord = Omit<ServiceRecord, 'laborCost' | 'serviceCost'> & {
  laborCost?: number;
  serviceCost?: number;
};

export type FilteredIntegrationConfig = Omit<IntegrationConfig, 'endpointUrl'> & {
  endpointUrl?: string;
};

export interface FilteredWorkspacePayload {
  provenance: DataProvenance;
  viewer: {
    uid: string;
    role: EnterpriseRole;
    branchId: string;
    allowedBranchIds: string[];
    allowAllBranches: boolean;
    permissions: RolePermissions;
  };
  redactions: WorkspaceRedactions;
  branches: Branch[];
  products: FilteredProduct[];
  inventory: InventoryItem[];
  purchaseOrders: FilteredPurchaseOrder[];
  customers: FilteredCustomer[];
  quotations: FilteredQuotation[];
  salesOrders: SalesOrder[];
  replenishmentOpportunities: FilteredReplenishmentOpportunity[];
  assets: Asset[];
  serviceRecords: FilteredServiceRecord[];
  knowledgeDocs: KnowledgeDoc[];
  integrations: FilteredIntegrationConfig[];
}

