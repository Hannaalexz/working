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

export type AgentKey = 'sales' | 'product' | 'customer' | 'inventory' | 'assets' | 'executive';

export const ALL_AGENT_KEYS: readonly AgentKey[] = [
  'sales',
  'product',
  'customer',
  'inventory',
  'assets',
  'executive',
] as const;

export interface AmuGroup {
  id: string;
  name: string;
  description: string;
  isSystemBuiltIn: boolean;
  baseRole: EnterpriseRole;
  allowedAgents: AgentKey[];
  permissions: RolePermissions;
  allowAllBranches?: boolean;
  updatedAt: string;
  updatedByUid?: string;
}

export interface AuthContext {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  role: EnterpriseRole;
  branchId: string;
  allowedBranchIds: string[];
  allowAllBranches: boolean;
  departmentSelected?: boolean;
  active: boolean;
  permissions: RolePermissions;
  groupIds?: string[];
  groupNames?: string[];
  allowedAgents?: AgentKey[];
}

export type DataSourceMode = 'synthetic-demo' | 'odoo-readonly';

export interface DomainReadinessEntry {
  domain: string;
  model: string;
  status: 'ready' | 'sparse' | 'empty' | 'restricted' | 'missing-model';
  recordCount: number;
  detail: string;
}

export interface DataProvenance {
  source: 'synthetic-demo' | 'odoo-live';
  mode?: DataSourceMode;
  isSynthetic: boolean;
  authoritativeForBusinessOps: boolean;
  label: string;
  note: string;
  retrievedAt?: string;
  mappingWarnings?: string[];
  partialDataset?: boolean;
  truncatedDomains?: string[];
  dataReadiness?: DomainReadinessEntry[];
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
    | 'configured-unprobed'
    | 'connected'
    | 'auth-failed'
    | 'access-denied'
    | 'timeout'
    | 'network-error'
    | 'unavailable';
  availabilityStatus?:
    | 'not-configured'
    | 'connection-failed'
    | 'auth-failed'
    | 'connected'
    | 'connected-data-access-failed'
    | 'partially-available';
  authenticationStatus: 'not-attempted' | 'authenticated' | 'failed';
  lastSuccessfulHealthCheckAt: string | null;
  lastRetrievalAt: string | null;
  latencyMs: number | null;
  serverVersion: string | null;
  serverIdentity?: string | null;
  availableModels?: string[];
  errorCode: string | null;
  errorSummary: string | null;
  partialDataset?: boolean;
  truncatedDomains?: string[];
  warnings?: string[];
  readOnlyEnforced: true;
  dataSourceLabel?: string;
  dataReadiness?: DomainReadinessEntry[];
  mappingStatus: OdooModelMappingSummary[];
  missingRequiredModels: string[];
  missingRequiredFields: Array<{ domain: string; fields: string[] }>;
}

export interface WorkspaceRedactions {
  costsAndMarginsRedacted: boolean;
  customerPiiRedacted: boolean;
  customerFinancialsRedacted: boolean;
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
  | 'Maintenance Kit'
  | 'Computers & Laptops'
  | 'Servers & Storage'
  | 'Networking Equipment'
  | 'Monitors & Displays'
  | 'Power Protection & UPS'
  | 'Software & Licensing'
  | 'Accessories & Peripherals'
  | 'Infrastructure Components';

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Multifunction Printer',
  'Office Printer',
  'IT Hardware',
  'Scanner',
  'Toner Cartridge',
  'Ink & Supplies',
  'Maintenance Kit',
  'Computers & Laptops',
  'Servers & Storage',
  'Networking Equipment',
  'Monitors & Displays',
  'Power Protection & UPS',
  'Software & Licensing',
  'Accessories & Peripherals',
  'Infrastructure Components',
];

export type ProductType =
  | 'Hardware'
  | 'Consumable'
  | 'Accessory'
  | 'Software'
  | 'Infrastructure'
  | 'Unknown';

export type ProductLifecycleStatus =
  | 'Active'
  | 'End of Sale'
  | 'End of Support'
  | 'Deprecated'
  | 'Unknown';

export type PowerSpecBasis =
  | 'verified-datasheet'
  | 'rated-maximum'
  | 'typical-operating'
  | 'estimated'
  | 'unverified-demo';

export interface ProductSpecifications {
  interfaces?: string[];
  connectivity?: string[];
  ports?: Record<string, number>;
  formFactor?: string;
  capacity?: string;
  rackUnits?: number;
  powerRequirementWatts?: number;
  maxPowerWatts?: number;
  typicalOperatingWatts?: number;
  standbyWatts?: number;
  powerBasis?: PowerSpecBasis;
  powerSourceNote?: string;
  powerOutputWatts?: number;
  powerFactor?: number;
  voltage?: string;
  dimensions?: string;
  mountingType?: string;
  shipsWithStarterConsumable?: boolean | 'unknown';
  starterConsumableNote?: string;
  supportedStandards?: string[];
  requiredAccessories?: string[];
  recommendedAccessories?: string[];
  consumableSkus?: string[];
  optionalSpares?: string[];
  maintenanceComponents?: string[];
  softwareDependencies?: string[];
  compatibleWithSkus?: string[];
  customAttributes?: Record<string, string | number | boolean>;
}

export interface RetentionPolicyConfig {
  draftInactivityDays: number;
  archivedDraftRetentionDays: number;
  defaultAction: 'archive' | 'manual-review';
  preserveApprovedAssessments: true;
  preserveAuditHistory: true;
  preserveOdooLinkedRecords: true;
  updatedAt?: string;
  updatedByUid?: string;
}

export interface ProductRecordProvenance {
  source: 'synthetic-demo' | 'odoo-live' | 'amu-local';
  isSynthetic: boolean;
  authoritativeForBusinessOps: boolean;
  label: string;
}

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
  localBranchId?: string;
  costUnknown?: boolean;
  id: string;
  sku: string;
  stockCode?: string;
  barcode?: string;
  isSerialized?: boolean;
  name: string;
  brand: string;
  manufacturer?: string;
  model: string;
  variant?: string;
  category: ProductCategory;
  subcategory?: string;
  productType?: ProductType;
  lifecycleStatus?: ProductLifecycleStatus;
  sellingPrice: number;
  costPrice: number;
  maxDiscountPct: number;
  warrantyMonths: number;
  manufacturerWarrantyMonths?: number;
  companyWarrantyMonths?: number;
  yieldPages?: number;
  monthlyDutyCycle?: number;
  duplex?: boolean;
  networked?: boolean;
  supplierName: string;
  specsSummary: string;
  uomId?: string;
  uomName?: string;
  taxIds?: number[];
  compatibleSkus?: string[];
  specifications?: ProductSpecifications;
  provenance?: ProductRecordProvenance;
  active: boolean;
}

export type InventoryImportMode = 'opening-balance' | 'receipt' | 'stocktake';
export type InventoryMovementType =
  | 'opening-balance'
  | 'receipt'
  | 'stocktake-adjustment'
  | 'sale-out'
  | 'manual-update'
  | 'reservation';
export type InventorySerialStatus = 'in-stock' | 'reserved' | 'sold' | 'damaged' | 'returned';

export interface InventorySerialUnit {
  id: string;
  serialNumber: string;
  productId: string;
  sku: string;
  productName?: string;
  branchId: string;
  warehouseLocation?: string;
  status: InventorySerialStatus;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyMonths?: number;
  manufacturerWarrantyExpiry?: string;
  supplierReference?: string;
  receiptDate?: string;
  soldInvoiceId?: string;
  soldCustomerId?: string;
  stockMovementId?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryMovementRecord {
  id: string;
  batchId?: string;
  productId: string;
  sku: string;
  productName?: string;
  branchId: string;
  warehouseLocation?: string;
  movementType: InventoryMovementType;
  qtyBefore: number;
  qtyDelta: number;
  qtyAfter: number;
  serialNumbers?: string[];
  stockReference?: string;
  transactionDate: string;
  reason: string;
  notes?: string;
  actorUid: string;
  actorEmail?: string;
  createdAt: string;
}

export interface InventoryImportBatchRecord {
  id: string;
  importMode: InventoryImportMode;
  sourceFilename: string;
  referenceCode?: string;
  branchId?: string;
  rowCount: number;
  appliedCount: number;
  failedCount: number;
  status: 'applied' | 'failed';
  notes?: string;
  importedByUid: string;
  importedByEmail?: string;
  createdAt: string;
}

export interface InventoryItem {
  warrantyMonths?: number;
  manufacturerWarrantyMonths?: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  companyWarrantyMonths?: number;
  productName?: string;
  isSerialized?: boolean;
  warehouseLocation?: string;
  soldQty?: number;
  id: string;
  productId: string;
  sku: string;
  branchId: string;
  availableQty: number;
  committedQty: number;
  onOrderQty: number;
  leadTimeDays?: number;
  avgDailyDemand?: number;
  demandStdDev?: number;
  reorderPoint?: number;
  safetyStock?: number;
  eoq?: number;
  maxStockLevel?: number;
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
  pricelistId?: string;
  pricelistName?: string;
  paymentTermId?: string;
  paymentTermName?: string;
  invoiceAddressId?: string;
  invoiceAddressName?: string;
  deliveryAddressId?: string;
  deliveryAddressName?: string;
  salespersonId?: string;
  salespersonName?: string;
}

export interface QuotationItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPrice: number;
  discountPct?: number;
  uomId?: string;
  uomName?: string;
  taxIds?: number[];
  taxAmount?: number;
  priceTotal?: number;
  isUnderpriced?: boolean;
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
  paymentTermId?: string;
  pricelistId?: string;
  pricelistName?: string;
  currency?: string;
  quotationDate?: string;
  validityDate?: string;
  invoiceAddressId?: string;
  invoiceAddressName?: string;
  deliveryAddressId?: string;
  deliveryAddressName?: string;
  salespersonId?: string;
  salespersonName?: string;
  salesTeamId?: string;
  salesTeamName?: string;
  companyId?: string;
  companyName?: string;
  clientOrderRef?: string;
  sourceType?: 'direct' | 'quotation' | 'contract';
  pickingPolicy?: 'direct' | 'one';
  paymentMethodType?: 'cash' | 'credit';
  priceApprovalState?: 'not_required' | 'pending' | 'approved';
  hasUnderpricedLines?: boolean;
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
  manufacturerWarrantyMonths?: number;
  manufacturerWarrantyStart?: string;
  manufacturerWarrantyExpiry?: string;
  companyWarrantyMonths?: number;
  companyWarrantyStart?: string;
  companyWarrantyExpiry?: string;
  customerWarrantyStatus?: 'Pending Invoice' | 'Active' | 'Expired' | 'Not Applicable';
  invoiceId?: string;
  invoiceNumber?: string;
  invoiceDate?: string;
  invoiceLineId?: string;
  status: AssetStatus;
  assignedTechnician?: string;
  monthlyPageVolume?: number;
  compatibleConsumableSkus?: string[];
  createdByUid: string;
}

export interface GoodsReceiptLine {
  productId?: string;
  sku?: string;
  productName?: string;
  demandQty?: number;
  receivedQty: number;
  state?: string;
}

export interface GoodsReceiptRecord {
  id: string;
  name: string;
  state: string;
  pickingTypeName: string;
  sourceLocation: string;
  destinationLocation: string;
  origin?: string;
  scheduledDate?: string;
  dateDone?: string;
  branchId: string;
  companyName?: string;
  totalReceivedQty?: number;
  receiptLines?: GoodsReceiptLine[];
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
  ticketReference?: string;
  vendorName?: string;
  productTypeName?: string;
  productModel?: string;
  serviceTypeName?: string;
  contractReference?: string;
  escalated?: boolean;
  priorityLabel?: string;
  branchId?: string;
}

export type KnowledgeCategory =
  | 'Product Manual'
  | 'Warranty Policy'
  | 'Pricing Policy'
  | 'Service SOP'
  | 'Sales Playbook'
  | 'Product Datasheet'
  | 'Installation Guide'
  | 'Troubleshooting Guide'
  | 'Product Catalogue'
  | 'Technical Certificate'
  | 'Technical Standard'
  | 'General Reference'
  | 'Other'
  | 'Customer RFP'
  | 'Customer RFQ'
  | 'Customer Requirements'
  | 'Clarification Document';

export type KnowledgeResourceGroup =
  | 'product-docs'
  | 'commercial-resources'
  | 'customer-requirements';

export type KnowledgeDocStatus = 'indexed' | 'pending' | 'failed' | 'outdated';

export type KnowledgeDocumentScope =
  | 'general-reference'
  | 'product-category'
  | 'multiple-products'
  | 'specific-product'
  | 'supplier-portfolio';

export type DocumentExtractionStatus =
  | 'pending'
  | 'extracting'
  | 'extracted'
  | 'needs-ocr'
  | 'failed';

export type DocumentEmbeddingStatus =
  | 'not-configured'
  | 'pending'
  | 'indexing'
  | 'indexed'
  | 'failed';

export type DocumentIndexingStatus =
  | 'pending'
  | 'indexing'
  | 'keyword-only'
  | 'hybrid-indexed'
  | 'outdated'
  | 'failed';

export type ProductAssociationVerificationStatus =
  | 'verified'
  | 'suggested'
  | 'rejected';

export interface DocumentProductAssociation {
  productId: string;
  sku?: string;
  productName?: string;
  associationType: 'primary' | 'applicable' | 'reference' | 'mentioned';
  verificationStatus: ProductAssociationVerificationStatus;
  verifiedByUid?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  confidenceNote?: string;
}

export interface DocumentVersionEntry {
  version: string;
  replacedAt: string;
  replacedByUid?: string;
  sourceFilename?: string;
  contentHash?: string;
  sourceFileHash?: string;
  pageCount?: number;
  note?: string;
}

export interface DocumentMetadataSuggestions {
  suggestedTitle?: string;
  suggestedCategory?: KnowledgeCategory;
  suggestedManufacturer?: string;
  suggestedBrand?: string;
  suggestedModelNumbers: string[];
  suggestedProductCodes: string[];
  suggestedCategories: string[];
  suggestedTechnologies: string[];
  suggestedWarranty?: string;
  suggestedLimitations: string[];
  candidateProductMatches: Array<{
    productId: string;
    sku: string;
    name: string;
    reason: string;
    status: 'suggested' | 'confirmed' | 'rejected';
  }>;
  source: 'ai' | 'deterministic';
  generatedAt: string;
  reviewStatus: 'needs-review' | 'reviewed';
}

export type KnowledgeDocProvenance =
  | 'platform-managed'
  | 'amu-uploaded'
  | 'odoo-live';

export type KnowledgeSourceUrlType =
  | 'direct-pdf'
  | 'manufacturer-page'
  | 'internal-upload';

export interface ExtractedSpecEvidence {
  key: string;
  value: string;
  pageNumber?: number;
  evidenceSnippet?: string;
  sourceDocumentId?: string;
  sourceDocumentTitle?: string;
}

export type RequirementReviewStatus =
  | 'pending-review'
  | 'approved'
  | 'edited'
  | 'rejected';

export interface ExtractedRequirementItem {
  id: string;
  requirementCode: string;
  title: string;
  specification: string;
  category:
    | 'hardware'
    | 'display'
    | 'connectivity'
    | 'power'
    | 'accessories'
    | 'software'
    | 'warranty'
    | 'quantity'
    | 'general';
  mandatory: boolean;
  sourceDocumentId?: string;
  sourceDocumentTitle?: string;
  sourcePage?: number;
  sourceExcerpt?: string;
  reviewStatus: RequirementReviewStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: string;
}

export type ComplianceStatus =
  | 'Compliant'
  | 'Partially compliant'
  | 'Non-compliant'
  | 'Requires clarification';

export type ComplianceReviewStatus =
  | 'pending-review'
  | 'approved'
  | 'changes-requested'
  | 'rejected';

export interface IndividualProductComplianceEntry {
  productId: string;
  sku: string;
  productName: string;
  status: ComplianceStatus;
  explanation: string;
  evidenceDocId?: string;
  evidenceDocTitle?: string;
  evidencePage?: number;
  evidenceExcerpt?: string;
}

export interface ComplianceMatrixRow {
  id: string;
  requirementId: string;
  requirementCode: string;
  requirementTitle: string;
  requirementText: string;
  sourceDocumentId?: string;
  sourceDocumentTitle?: string;
  sourcePage?: number;
  mandatory: boolean;
  overallStatus: ComplianceStatus;
  level: 'individual' | 'cross-product' | 'solution-level';
  matchedProductIds: string[];
  matchedSkus: string[];
  individualEvaluations: IndividualProductComplianceEntry[];
  explanation: string;
  evidenceDocId?: string;
  evidenceDocTitle?: string;
  evidencePage?: number;
  evidenceExcerpt?: string;
  gapOrLimitation?: string;
  recommendedAction?: string;
}

export interface SolutionComplianceAssessment {
  id: string;
  solutionId: string;
  solutionTitle: string;
  customerName?: string;
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityRef?: string;
  branchId?: string;
  productIds: string[];
  productSkus: string[];
  overallStatus: ComplianceStatus;
  summary: string;
  matrixRows: ComplianceMatrixRow[];
  compatibilitySummary: string;
  missingComponents: string[];
  recommendedActions: string[];
  reviewStatus: ComplianceReviewStatus;
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewerNotes?: string;
  reviewedAt?: string;
  evaluatedAt: string;
  updatedAt: string;
}

export type ExternalOpportunitySourceType =
  | 'public-portal'
  | 'government-tender'
  | 'institutional-procurement'
  | 'corporate-announcement'
  | 'public-feed';

export type ExternalOpportunityType =
  | 'Public Tender'
  | 'RFP'
  | 'RFQ'
  | 'Expression of Interest'
  | 'Framework Agreement'
  | 'Corporate Procurement'
  | 'Grant / Institutional';

export type SavedOpportunityStatus =
  | 'New'
  | 'Under Evaluation'
  | 'Potential Fit'
  | 'Not Suitable'
  | 'Preparing Response'
  | 'Won'
  | 'Lost'
  | 'Expired';

export const SAVED_OPPORTUNITY_STATUSES: SavedOpportunityStatus[] = [
  'New',
  'Under Evaluation',
  'Potential Fit',
  'Not Suitable',
  'Preparing Response',
  'Won',
  'Lost',
  'Expired',
];

export type OpportunityPriority = 'High' | 'Medium' | 'Low';

export type OpportunitySourceStatus =
  | 'working'
  | 'unavailable'
  | 'login-required'
  | 'not-yet-verified';

export interface OpportunitySourceDefinition {
  id: string;
  name: string;
  sourceType: ExternalOpportunitySourceType;
  region: string;
  baseUrl: string;
  accessMethod: 'public-json-api' | 'public-feed' | 'public-web-page' | 'demo-fixture';
  description: string;
  supportsKeywordSearch: boolean;
  enabledByDefault: boolean;
  status?: OpportunitySourceStatus;
  lastCheckedAt?: string;
  lastSuccessfulCheckAt?: string;
  statusMessage?: string;
}

export interface OpportunityProductMatch {
  productId: string;
  sku: string;
  productName: string;
  category: string;
  fitLevel: 'Strong' | 'Partial' | 'Review Needed';
  matchBasis: string;
  missingInfo?: string;
  catalogSource: 'odoo-live' | 'synthetic-demo';
}

export interface OpportunityEvidenceSnippet {
  label: string;
  excerpt: string;
  sourceUrl?: string;
}

export type SolutionWorkflowSourceType = 'rfp' | 'tender' | 'text-request' | 'manual';

export interface TenderPreparedSolutionItem {
  productId: string;
  sku: string;
  productName: string;
  category: string;
  quantity: number;
  groupName: string;
  reason: string;
  stockStatus?: string;
  isOptional?: boolean;
}

export interface TenderPreparedSolution {
  id: string;
  title: string;
  summary: string;
  sourceType: 'tender';
  approvalStatus: 'draft' | 'needs-review' | 'approved';
  analysisMode: 'gemini-live' | 'deterministic-fallback';
  preparedAt: string;
  updatedAt: string;
  preparedByName?: string;
  approvedAt?: string;
  approvedByName?: string;
  requirements: Array<{
    code: string;
    title: string;
    specification: string;
    mandatory: boolean;
  }>;
  recommendedItems: TenderPreparedSolutionItem[];
  compatibilityNotes: string[];
  missingInfo: string[];
  noQuotation: true;
}

export interface OpportunityAiAssessment {
  summary: string;
  extractedRequirements: string[];
  requestedProductsAndServices: string[];
  productMatches: OpportunityProductMatch[];
  complementarySolutions: string[];
  eligibilityRequirements: string[];
  requiredDocuments: string[];
  statedDeadline: string | null;
  technicalFitSummary: string;
  missingProductInfo: string[];
  advisoryRelevance:
    | 'High Relevance'
    | 'Moderate Relevance'
    | 'Low Relevance'
    | 'Insufficient Evidence';
  advisoryExplanation: string;
  evidenceSnippets: OpportunityEvidenceSnippet[];
  analysisMode: 'gemini-live' | 'deterministic-fallback';
  screeningStage?: 'preliminary-screening' | 'full-document-evaluation';
  analyzedAt: string;
  disclaimer: string;
  attachedSolution?: TenderPreparedSolution;
}

export interface DiscoveredOpportunityRecord {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: ExternalOpportunitySourceType;
  discoveryMode: 'live-public-api' | 'live-public-feed' | 'live-public-page' | 'demo-fixture';
  isDemoFixture: boolean;
  sourceUrl: string;
  originalLink: string;
  referenceNumber?: string;
  title: string;
  procuringOrganization: string;
  country?: string;
  region?: string;
  category: string;
  opportunityType: ExternalOpportunityType;
  publicationDate?: string;
  deadline?: string;
  description: string;
  rawSourceText: string;
  extractionWarnings?: string[];
  discoveredAt: string;
}

export interface SavedOpportunityRecord {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: ExternalOpportunitySourceType;
  discoveryMode: DiscoveredOpportunityRecord['discoveryMode'];
  isDemoFixture: boolean;
  sourceUrl: string;
  originalLink: string;
  referenceNumber?: string;
  title: string;
  procuringOrganization: string;
  country?: string;
  region?: string;
  category: string;
  opportunityType: ExternalOpportunityType;
  publicationDate?: string;
  deadline?: string;
  description: string;
  extractedRequirements: string[];
  relevantProductMatches: OpportunityProductMatch[];
  aiAssessment?: OpportunityAiAssessment;
  assignedOwnerUid?: string;
  assignedOwnerName?: string;
  priority: OpportunityPriority;
  internalStatus: SavedOpportunityStatus;
  followUpDate?: string;
  followUpNotes?: string;
  branchId: string;
  createdByUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
  isInternalTrackingOnly: true;
}

export interface TenderOpportunityRecord {
  id: string;
  source: 'alta-tender-api' | 'demo-fixture';
  isExternalLive: boolean;
  tenderRef: string;
  title: string;
  procuringOrganization: string;
  deadline: string;
  category: string;
  branchId?: string;
  requiredItemsSummary: string;
  requiredDocuments: string[];
  suppliedEligibilityFacts: string[];
  eligibilityStatusSupplied: 'Eligible' | 'Conditional' | 'Unknown' | 'Ineligible';
  advisoryReadinessSummary: string;
  advisoryComplianceReadiness: ComplianceStatus;
  linkedIntakeId?: string;
  linkedRequirementDocIds?: string[];
  ownerName?: string;
  internalStatus: 'Reviewing' | 'Preparing Proposal' | 'Submitted Externally' | 'No-Bid';
  externalUrl?: string;
  lastSyncedAt?: string;
}

export interface WorkspaceNotification {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'stock' | 'customer' | 'warranty' | 'quotation' | 'requirement' | 'tender' | 'opportunity';
  title: string;
  summary: string;
  destination: string;
  entityId?: string;
  branchId?: string;
  createdAt: string;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  category: KnowledgeCategory;
  resourceGroup?: KnowledgeResourceGroup;
  documentScope?: KnowledgeDocumentScope;
  applicableCategories?: string[];
  modelNumbers?: string[];
  applicabilityNotes?: string;
  contentText: string;
  uploadedByUid: string;
  manufacturer?: string;
  productSku?: string;
  linkedProductIds?: string[];
  linkedSkus?: string[];
  productAssociations?: DocumentProductAssociation[];
  linkedCustomerId?: string;
  linkedIntakeId?: string;
  linkedOpportunityRef?: string;
  model?: string;
  sourceFilename?: string;
  sourceUrl?: string;
  sourceUrlType?: KnowledgeSourceUrlType;
  mimeType?: string;
  provenance?: KnowledgeDocProvenance;
  version?: string;
  versionHistory?: DocumentVersionEntry[];
  contentHash?: string;
  sourceFileHash?: string;
  status?: KnowledgeDocStatus;
  extractionStatus?: DocumentExtractionStatus;
  embeddingStatus?: DocumentEmbeddingStatus;
  embeddingError?: string;
  indexingStatus?: DocumentIndexingStatus;
  errorMessage?: string;
  pageCount?: number;
  chunkCount?: number;
  extractedSpecs?: ExtractedSpecEvidence[];
  extractedRequirements?: ExtractedRequirementItem[];
  aiMetadataSuggestions?: DocumentMetadataSuggestions;
  embeddingModel?: string;
  embeddingDimensions?: number;
  embeddingIndexVersion?: number;
  lastProcessedAt?: string;
  isArchived?: boolean;
  archivedAt?: string;
  archivedByUid?: string;
  retrievedAt?: string;
  ingestedAt?: string;
  updatedAt?: string;
  allowedRoles?: EnterpriseRole[];
  allowedBranchIds?: string[];
  isBuiltIn?: boolean;
}

export interface AiConversation {
  id: string;
  ownerUid: string;
  title: string;
  moduleContext: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AiMessage {
  id: string;
  ownerUid: string;
  role: 'user' | 'assistant';
  content: string;
  toolCalls?: string[];
  citations?: string[];
  tokenEstimate?: number;
  createdAt?: unknown;
}

export type AdvisoryDraftType = 'quotation' | 'solution';

export interface AdvisoryDraftRecord {
  id: string;
  ownerUid: string;
  branchId: string;
  draftType: AdvisoryDraftType;
  title: string;
  status: 'Draft';
  payloadJson: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserWorkspacePreferences {
  ownerUid: string;
  preferredBranchId?: string;
  theme?: 'light' | 'dark' | 'system';
  defaultHorizonDays?: 7 | 30 | 60 | 90 | 180;
  updatedAt?: unknown;
}

export interface SolutionQuotationHandoff {
  sourceSolutionId: string;
  solutionTitle: string;
  customerId?: string;
  intakeId?: string;
  customerName?: string;
  targetBranchId?: string;
  compatibilityStatus: string;
  compatibilitySummary: string;
  requirementsNotes?: string;
  items: Array<{ productId: string; sku: string; quantity: number }>;
}

export interface AiWorkflowLaunchContext {
  activeCustomerId?: string;
  activeIntakeId?: string;
  activeDraftId?: string;
  label?: string;
}

export type CustomerIntakeStatus =
  | 'draft-intake'
  | 'qualified'
  | 'handoff-queued'
  | 'odoo-linked'
  | 'archived';

export interface CustomerDuplicateMatch {
  source: 'odoo-customer' | 'synthetic-customer' | 'amu-intake';
  id: string;
  name: string;
  branchId: string;
  matchReason: string;
  confidence: 'High' | 'Medium';
  officialCode?: string;
}

export interface CustomerIntakeRecord {
  id: string;
  companyName: string;
  segment: CustomerSegment;
  branchId: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  city?: string;
  requirementsSummary: string;
  notes?: string;
  status: CustomerIntakeStatus;
  officialOdooCustomerId?: string | null;
  handoffRequestedAt?: string;
  handoffRequestedByUid?: string;
  handoffConfirmed: boolean;
  handoffStatusMessage?: string;
  duplicateCheckSummary?: {
    checkedAt: string;
    matchCount: number;
    highConfidenceCount: number;
  };
  ownerUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export type CustomerInteractionType =
  | 'conversation'
  | 'meeting-note'
  | 'requirement'
  | 'preference'
  | 'follow-up'
  | 'ai-summary';

export interface CustomerInteractionRecord {
  id: string;
  branchId: string;
  targetType: 'customer' | 'intake';
  customerId?: string;
  intakeId?: string;
  type: CustomerInteractionType;
  title: string;
  content: string;
  followUpDueDate?: string;
  followUpCompleted?: boolean;
  tags?: string[];
  source: 'amu-user' | 'amu-ai-advisory';
  createdByUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
}

export type QuotationWorkflowStatus =
  | 'AMU Advisory Draft'
  | 'Pending Review'
  | 'Handoff Queued (Odoo Pending)'
  | 'Official Odoo Quotation';

export type QuotationPriceProvenance = 'amu-local' | 'official-odoo' | 'synthetic-demo' | 'unavailable';

export interface AmuQuotationDraftLine {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  description?: string;
  quantity: number;
  uomId?: string;
  uomName?: string;
  unitPrice: number | null;
  discountPct?: number;
  taxIds?: number[];
  taxLabel?: string;
  lineTotal: number | null;
  priceProvenance: QuotationPriceProvenance;
  stockStatus?: string;
  netAvailable?: number | null;
  compatibilityNote?: string;
  unitCost?: number;
}

export interface AmuQuotationDraft {
  id: string;
  draftNumber: string;
  title: string;
  branchId: string;
  customerSource: 'odoo-customer' | 'synthetic-customer' | 'amu-intake';
  customerId?: string;
  intakeId?: string;
  customerName: string;
  status: QuotationWorkflowStatus;
  officialOdooQuoteId?: number | null;
  officialOdooQuoteRef?: string | null;
  officialOdooState?: string | null;
  officialOdooSyncedAt?: string | null;
  officialOdooUntaxedAmount?: number | null;
  officialOdooTaxAmount?: number | null;
  officialOdooTotalAmount?: number | null;
  officialOdooCustomerId?: string | null;
  invoiceAddressId?: string | null;
  invoiceAddressName?: string | null;
  deliveryAddressId?: string | null;
  deliveryAddressName?: string | null;
  quotationDate?: string | null;
  validityDate?: string | null;
  pricelistId?: string | null;
  pricelistName?: string | null;
  paymentTermId?: string | null;
  salespersonId?: string | null;
  salespersonName?: string | null;
  salesTeamId?: string | null;
  salesTeamName?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  clientOrderRef?: string | null;
  sourceType?: 'direct' | 'quotation' | 'contract';
  pickingPolicy?: 'direct' | 'one';
  paymentMethodType?: 'cash' | 'credit';
  idempotencyKey?: string | null;
  currency: string;
  provenanceLabel: string;
  isSynthetic: boolean;
  paymentTerms: string;
  discountPct: number;
  deliveryFee: number;
  subtotal: number | null;
  discountAmount: number | null;
  estimatedTaxAmount?: number | null;
  estimatedTotal: number | null;
  pricingComplete: boolean;
  unavailablePriceCount: number;
  taxNote: string;
  estimatedMarginPct?: number;
  estimatedGrossProfit?: number;
  requirementsSnapshot: string;
  compatibilitySummary?: string;
  notes?: string;
  lines: AmuQuotationDraftLine[];
  approvedAt?: string | null;
  approvedByUid?: string | null;
  approvalInvalidatedReason?: string | null;
  handoffConfirmed: boolean;
  handoffRequestedAt?: string;
  handoffRequestedByUid?: string;
  handoffStatusMessage?: string;
  handoffLastError?: string | null;
  ownerUid: string;
  createdByEmail: string;
  createdAt: string;
  updatedAt: string;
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

export type AuditEventCategory = 'AUTH' | 'AUTHZ' | 'ADMIN' | 'BRANCH' | 'SYSTEM';
export type AuditEventOutcome = 'SUCCESS' | 'DENIED' | 'ERROR';

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  targetUid?: string;
  category?: AuditEventCategory;
  action: string;
  outcome?: AuditEventOutcome;
  entityType: string;
  entityId: string;
  branchId?: string;
  summary: string;
  metadata?: Record<string, string | number | boolean>;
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

export type FilteredPurchaseOrder = Omit<
  PurchaseOrder,
  'unitCost' | 'totalCost' | 'rationale'
> & {
  unitCost?: number;
  totalCost?: number;
  rationale?: string;
};

export type FilteredCustomer = Omit<
  Customer,
  'contactName' | 'contactEmail' | 'contactPhone' | 'lifetimeValue' | 'avgOrderValue'
> & {
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  lifetimeValue?: number;
  avgOrderValue?: number;
};

export type FilteredSalesOrder = Omit<SalesOrder, 'totalAmount'> & {
  totalAmount?: number;
};

export type FilteredQuotation = Omit<Quotation, 'notes' | 'lostReason'> & {
  notes?: string;
  lostReason?: string;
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
    groupIds?: string[];
    groupNames?: string[];
    allowedAgents?: AgentKey[];
  };
  redactions: WorkspaceRedactions;
  branches: Branch[];
  products: FilteredProduct[];
  inventory: InventoryItem[];
  purchaseOrders: FilteredPurchaseOrder[];
  customers: FilteredCustomer[];
  quotations: FilteredQuotation[];
  salesOrders: FilteredSalesOrder[];
  replenishmentOpportunities: FilteredReplenishmentOpportunity[];
  assets: Asset[];
  serviceRecords: FilteredServiceRecord[];
  goodsReceipts?: GoodsReceiptRecord[];
  knowledgeDocs: KnowledgeDoc[];
  integrations: FilteredIntegrationConfig[];
  metricsSummary?: EnterpriseMetricsSummary;
}

export type BusinessMetricCategory = 'Sales' | 'Customers' | 'Inventory' | 'Products';

export interface MetricDefinition {
  id: string;
  category: BusinessMetricCategory;
  name: string;
  businessMeaning: string;
  sourceFields: string[];
  calculation: string;
  timePeriod: string;
  missingDataBehavior: string;
}

export interface RevenueTrendPoint {
  period: string;
  revenue: number;
  orderCount: number;
}

export interface CustomerContributionMetric {
  customerId: string;
  customerName: string;
  revenue: number;
  orderCount: number;
  sharePct: number;
}

export interface BestSellingProductMetric {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unitsSold: number;
  revenue: number;
  orderCount: number;
}

export interface CategoryPerformanceMetric {
  category: string;
  catalogCount: number;
  unitsSold: number;
  revenue: number;
  stockOnHand: number;
}

export interface ReplenishmentPriorityMetric {
  inventoryId: string;
  productId: string;
  sku: string;
  productName: string;
  branchId: string;
  netAvailable: number;
  reorderPoint: number | null;
  safetyStock: number | null;
  onOrderQty: number;
  daysOfCover: number | null;
  urgency: 'Stockout Risk' | 'Reorder Now' | 'Watch';
}

export interface EnterpriseMetricsSummary {
  provenance: {
    source: 'synthetic-demo' | 'odoo-live';
    isSynthetic: boolean;
    label: string;
    referenceDate: string;
    missingDataWarnings: string[];
  };
  sales: {
    revenue: number;
    orderCount: number;
    averageOrderValue: number | null;
    revenueTrend: RevenueTrendPoint[];
    trendStatus: 'sufficient' | 'insufficient-history';
    periodRange: {
      start: string | null;
      end: string | null;
      monthsCovered: number;
    };
    customerContribution: CustomerContributionMetric[];
    openQuotationsValue: number;
    openQuotationsCount: number;
    quotationConversionPct: number | null;
  };
  customers: {
    totalCustomers: number;
    activeCustomers: number;
    newCustomers: number;
    repeatCustomers: number;
    decliningCustomers: number;
    averagePurchaseFrequencyDays: number | null;
    customersWithOrderHistory: number;
    retentionDistribution: Array<{ tier: RetentionTier; count: number; totalLtv?: number }>;
    segmentDistribution: Array<{ segment: CustomerSegment; count: number; totalLtv?: number }>;
  };
  inventory: {
    totalSkusTracked: number;
    totalStockOnHand: number;
    totalNetAvailable: number;
    totalCommitted: number;
    totalOnOrder: number;
    stockValuation: number | null;
    excessCapital: number | null;
    costsRedacted: boolean;
    healthyStockCount: number;
    insufficientDataCount: number;
    reorderRiskCount: number;
    potentialStockoutCount: number;
    slowMovingCount: number;
    replenishmentPriority: ReplenishmentPriorityMetric[];
  };
  products: {
    totalCatalogProducts: number;
    activeCatalogProducts: number;
    bestSellingProducts: BestSellingProductMetric[];
    categoryPerformance: CategoryPerformanceMetric[];
    lifecycleDistribution: Array<{ status: ProductLifecycleStatus; count: number }>;
    productsWithSpecsCount: number;
    productsWithRelatedSkusCount: number;
  };
  assetsAndService: {
    totalAssets: number;
    activeAssets: number;
    serviceRequiredAssets: number;
    openServiceRecords: number;
    outOfWarrantyServiceCount: number;
  };
  definitions: MetricDefinition[];
}

