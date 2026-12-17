import type { InventoryHealthAnalysis } from '../engines/forecasting.ts';
import type { QuotationCalculation, WarrantyEvaluation } from '../engines/pricingAndAssets.ts';
import type {
  Asset,
  AuthContext,
  Branch,
  Customer,
  DataProvenance,
  FilteredCustomer,
  FilteredIntegrationConfig,
  FilteredProduct,
  FilteredPurchaseOrder,
  FilteredQuotation,
  FilteredReplenishmentOpportunity,
  FilteredServiceRecord,
  FilteredWorkspacePayload,
  IntegrationConfig,
  InventoryItem,
  KnowledgeDoc,
  Product,
  PurchaseOrder,
  Quotation,
  ReplenishmentOpportunity,
  RolePermissions,
  SalesOrder,
  ServiceRecord,
  WorkspaceRedactions,
} from '../types/enterprise.ts';
import { isBranchAuthorized } from './authMiddleware.ts';

export type {
  DataProvenance,
  FilteredCustomer,
  FilteredIntegrationConfig,
  FilteredProduct,
  FilteredPurchaseOrder,
  FilteredQuotation,
  FilteredReplenishmentOpportunity,
  FilteredServiceRecord,
  FilteredWorkspacePayload,
  WorkspaceRedactions,
};

export class BranchAccessDeniedError extends Error {
  readonly requestedBranchId: string;

  constructor(requestedBranchId: string) {
    super(`Forbidden: Branch '${requestedBranchId}' is outside your authorized branch scope.`);
    this.name = 'BranchAccessDeniedError';
    this.requestedBranchId = requestedBranchId;
  }
}

export interface DomainDataset {
  provenance: DataProvenance;
  branches: Branch[];
  products: Product[];
  inventory: InventoryItem[];
  purchaseOrders: PurchaseOrder[];
  customers: Customer[];
  quotations: Quotation[];
  salesOrders: SalesOrder[];
  replenishmentOpportunities: ReplenishmentOpportunity[];
  assets: Asset[];
  serviceRecords: ServiceRecord[];
  knowledgeDocs: KnowledgeDoc[];
  integrations: IntegrationConfig[];
}

export type FilteredQuotationCalculation = Omit<QuotationCalculation, 'estimatedMarginPct'> & {
  estimatedMarginPct?: number;
};

export type FilteredInventoryHealthAnalysis = Omit<
  InventoryHealthAnalysis,
  'stockValue' | 'excessStockValue'
> & {
  stockValue?: number;
  excessStockValue?: number;
};

export type FilteredWarrantyEvaluation = Omit<WarrantyEvaluation, 'totalServiceCost'> & {
  totalServiceCost?: number;
};


export interface DomainDataSource {
  readonly sourceId: string;
  readonly provenance: DataProvenance;
  loadDomainDataset(authContext: AuthContext): Promise<DomainDataset>;
}

const SYNTHETIC_PROVENANCE: DataProvenance = {
  source: 'synthetic-demo',
  mode: 'synthetic-demo',
  isSynthetic: true,
  authoritativeForBusinessOps: false,
  label: 'AMU Synthetic Development Dataset',
  note: 'Synthetic sample data for AMU Sales Intelligence Platform development only. Not live Odoo 18 or official AMU operational records.',
};

const SYNTHETIC_BRANCHES: Branch[] = [
  {
    id: 'branch_addis_hq',
    name: 'AMU Demo — Addis Ababa HQ Depot',
    city: 'Addis Ababa',
    warehouseCode: 'DEMO-ADD-01',
    managerName: 'Dawit Bekele',
  },
  {
    id: 'branch_adama',
    name: 'AMU Demo — Adama Regional Hub',
    city: 'Adama',
    warehouseCode: 'DEMO-ADM-02',
    managerName: 'Selamawit Tadesse',
  },
  {
    id: 'branch_hawassa',
    name: 'AMU Demo — Hawassa Service Depot',
    city: 'Hawassa',
    warehouseCode: 'DEMO-HWS-03',
    managerName: 'Yohannes Alemu',
  },
];

const SYNTHETIC_PRODUCTS: Product[] = [
  {
    id: 'prod_mfp_8500',
    sku: 'MFP-8500-PRO',
    name: 'LaserForce Pro MFP 8500',
    brand: 'Canon',
    model: 'imageRUNNER 8500',
    category: 'Multifunction Printer',
    sellingPrice: 3450,
    costPrice: 2420,
    maxDiscountPct: 12,
    warrantyMonths: 36,
    yieldPages: 0,
    monthlyDutyCycle: 25000,
    duplex: true,
    networked: true,
    supplierName: 'Canon MEA Distribution (Demo)',
    specsSummary: '45 ppm color/mono A3/A4 multifunction printer, automatic duplex, Gigabit Ethernet + Wi-Fi, 25k monthly duty cycle.',
    compatibleSkus: ['TNR-8500-BLK', 'KIT-MNT-850'],
    active: true,
  },
  {
    id: 'prod_mfp_5200',
    sku: 'MFP-5200-NET',
    name: 'WorkStream MFP 5200dtn',
    brand: 'HP',
    model: 'LaserJet Enterprise M528',
    category: 'Multifunction Printer',
    sellingPrice: 1890,
    costPrice: 1320,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    yieldPages: 0,
    monthlyDutyCycle: 15000,
    duplex: true,
    networked: true,
    supplierName: 'HP Enterprise Supply (Demo)',
    specsSummary: '43 ppm monochrome A4 MFP for bank branches & SMEs, hardware duplex, dual-band network security, 15k duty cycle.',
    compatibleSkus: ['TNR-528-HY'],
    active: true,
  },
  {
    id: 'prod_prt_3100',
    sku: 'PRT-3100-DESK',
    name: 'OfficeJet Pro 3100 Duplex',
    brand: 'Epson',
    model: 'WorkForce Pro WF-C5790',
    category: 'Office Printer',
    sellingPrice: 740,
    costPrice: 510,
    maxDiscountPct: 8,
    warrantyMonths: 12,
    yieldPages: 0,
    monthlyDutyCycle: 6000,
    duplex: true,
    networked: true,
    supplierName: 'Epson East Africa (Demo)',
    specsSummary: '24 ppm business ink printer, duplex printing, Ethernet/Wi-Fi, low energy draw for SMEs & clinics.',
    compatibleSkus: ['INK-5790-XL'],
    active: true,
  },
  {
    id: 'prod_scn_900',
    sku: 'SCN-900-ADF',
    name: 'DocuScan 900 High-Speed ADF',
    brand: 'Fujitsu',
    model: 'fi-8170',
    category: 'Scanner',
    sellingPrice: 1120,
    costPrice: 780,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    yieldPages: 0,
    monthlyDutyCycle: 10000,
    duplex: true,
    networked: true,
    supplierName: 'PFU Imaging Partners (Demo)',
    specsSummary: '70 ppm / 140 ipm duplex document scanner with ultrasonic double-feed detection for KYC workflows.',
    compatibleSkus: [],
    active: true,
  },
  {
    id: 'prod_tnr_8500b',
    sku: 'TNR-8500-BLK',
    name: 'LaserForce 8500 High-Yield Black Toner',
    brand: 'Canon',
    model: 'C-EXV51 Black',
    category: 'Toner Cartridge',
    sellingPrice: 165,
    costPrice: 98,
    maxDiscountPct: 15,
    warrantyMonths: 12,
    yieldPages: 18500,
    monthlyDutyCycle: 0,
    duplex: false,
    networked: false,
    supplierName: 'Canon MEA Distribution (Demo)',
    specsSummary: 'Genuine 18,500-page high-yield black toner cartridge for LaserForce Pro MFP 8500 series.',
    compatibleSkus: ['MFP-8500-PRO'],
    active: true,
  },
  {
    id: 'prod_tnr_528',
    sku: 'TNR-528-HY',
    name: 'WorkStream 89X Enterprise Toner',
    brand: 'HP',
    model: 'CF289X',
    category: 'Toner Cartridge',
    sellingPrice: 145,
    costPrice: 86,
    maxDiscountPct: 15,
    warrantyMonths: 12,
    yieldPages: 10000,
    monthlyDutyCycle: 0,
    duplex: false,
    networked: false,
    supplierName: 'HP Enterprise Supply (Demo)',
    specsSummary: '10,000-page OEM monochrome toner cartridge for WorkStream MFP 5200dtn.',
    compatibleSkus: ['MFP-5200-NET'],
    active: true,
  },
  {
    id: 'prod_ink_5790',
    sku: 'INK-5790-XL',
    name: 'WorkForce T945 XL Ink Pack',
    brand: 'Epson',
    model: 'T9451-XL',
    category: 'Ink & Supplies',
    sellingPrice: 92,
    costPrice: 54,
    maxDiscountPct: 12,
    warrantyMonths: 12,
    yieldPages: 5000,
    monthlyDutyCycle: 0,
    duplex: false,
    networked: false,
    supplierName: 'Epson East Africa (Demo)',
    specsSummary: '5,000-page pigment ink pack compatible with OfficeJet Pro 3100 series.',
    compatibleSkus: ['PRT-3100-DESK'],
    active: true,
  },
  {
    id: 'prod_kit_850',
    sku: 'KIT-MNT-850',
    name: 'MFP 8500 Fuser & Roller Maintenance Kit',
    brand: 'Canon',
    model: 'FM1-W154',
    category: 'Maintenance Kit',
    sellingPrice: 380,
    costPrice: 235,
    maxDiscountPct: 10,
    warrantyMonths: 6,
    yieldPages: 150000,
    monthlyDutyCycle: 0,
    duplex: false,
    networked: false,
    supplierName: 'Canon MEA Distribution (Demo)',
    specsSummary: '150k-page preventive fuser assembly and pickup roller kit for MFP 8500.',
    compatibleSkus: ['MFP-8500-PRO'],
    active: true,
  },
];

const SYNTHETIC_INVENTORY: InventoryItem[] = [
  { id: 'inv_addis_8500', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', branchId: 'branch_addis_hq', availableQty: 8, committedQty: 3, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.65, demandStdDev: 0.3, reorderPoint: 11, safetyStock: 2, eoq: 10, daysSinceLastSale: 2, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_5200', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', branchId: 'branch_addis_hq', availableQty: 14, committedQty: 2, onOrderQty: 5, leadTimeDays: 10, avgDailyDemand: 0.85, demandStdDev: 0.35, reorderPoint: 11, safetyStock: 2, eoq: 14, daysSinceLastSale: 1, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_3100', productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', branchId: 'branch_addis_hq', availableQty: 42, committedQty: 1, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.25, demandStdDev: 0.1, reorderPoint: 4, safetyStock: 1, eoq: 8, daysSinceLastSale: 4, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_scn900', productId: 'prod_scn_900', sku: 'SCN-900-ADF', branchId: 'branch_addis_hq', availableQty: 9, committedQty: 2, onOrderQty: 0, leadTimeDays: 12, avgDailyDemand: 0.45, demandStdDev: 0.2, reorderPoint: 7, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_tnr8500', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', branchId: 'branch_addis_hq', availableQty: 19, committedQty: 6, onOrderQty: 0, leadTimeDays: 7, avgDailyDemand: 3.1, demandStdDev: 1.1, reorderPoint: 27, safetyStock: 5, eoq: 45, daysSinceLastSale: 1, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_tnr528', productId: 'prod_tnr_528', sku: 'TNR-528-HY', branchId: 'branch_addis_hq', availableQty: 26, committedQty: 4, onOrderQty: 20, leadTimeDays: 7, avgDailyDemand: 2.8, demandStdDev: 0.9, reorderPoint: 24, safetyStock: 4, eoq: 40, daysSinceLastSale: 1, updatedBy: 'synthetic_seed' },
  { id: 'inv_adama_5200', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', branchId: 'branch_adama', availableQty: 3, committedQty: 1, onOrderQty: 0, leadTimeDays: 12, avgDailyDemand: 0.4, demandStdDev: 0.18, reorderPoint: 6, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: 'synthetic_seed' },
  { id: 'inv_adama_tnr528', productId: 'prod_tnr_528', sku: 'TNR-528-HY', branchId: 'branch_adama', availableQty: 12, committedQty: 2, onOrderQty: 0, leadTimeDays: 8, avgDailyDemand: 1.6, demandStdDev: 0.5, reorderPoint: 16, safetyStock: 3, eoq: 28, daysSinceLastSale: 2, updatedBy: 'synthetic_seed' },
  { id: 'inv_hawassa_ink', productId: 'prod_ink_5790', sku: 'INK-5790-XL', branchId: 'branch_hawassa', availableQty: 68, committedQty: 0, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.15, demandStdDev: 0.08, reorderPoint: 3, safetyStock: 1, eoq: 12, daysSinceLastSale: 74, updatedBy: 'synthetic_seed' },
  { id: 'inv_hawassa_kit', productId: 'prod_kit_850', sku: 'KIT-MNT-850', branchId: 'branch_hawassa', availableQty: 11, committedQty: 0, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.04, demandStdDev: 0.02, reorderPoint: 2, safetyStock: 1, eoq: 4, daysSinceLastSale: 132, updatedBy: 'synthetic_seed' },
];

const SYNTHETIC_PURCHASE_ORDERS: PurchaseOrder[] = [
  {
    id: 'po_2026_301',
    poNumber: 'DEMO-PO-301',
    productId: 'prod_tnr_8500b',
    sku: 'TNR-8500-BLK',
    productName: 'LaserForce 8500 High-Yield Black Toner',
    branchId: 'branch_addis_hq',
    supplierName: 'Canon MEA Distribution (Demo)',
    quantity: 45,
    unitCost: 98,
    totalCost: 4410,
    status: 'Pending Approval',
    rationale: 'Synthetic demo: net available (13 units) covers ~4.2 days vs 7-day lead time and ROP of 27.',
    requestedByUid: 'synthetic_seed',
  },
  {
    id: 'po_2026_302',
    poNumber: 'DEMO-PO-302',
    productId: 'prod_mfp_5200',
    sku: 'MFP-5200-NET',
    productName: 'WorkStream MFP 5200dtn',
    branchId: 'branch_addis_hq',
    supplierName: 'HP Enterprise Supply (Demo)',
    quantity: 14,
    unitCost: 1320,
    totalCost: 18480,
    status: 'Ordered',
    rationale: 'Synthetic demo: scheduled EOQ replenishment.',
    requestedByUid: 'synthetic_seed',
    approvedByUid: 'synthetic_seed',
  },
];

const SYNTHETIC_CUSTOMERS: Customer[] = [
  { id: 'cust_demo_bank', name: 'Demo National Bank PLC', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Rahel Tesfaye', contactEmail: 'procurement@demo-bank.example', contactPhone: '+251-11-551-0001', consentEmail: true, consentSms: true, consentWhatsapp: true, lifetimeValue: 184500, avgOrderValue: 12300, purchaseFrequencyDays: 45, lastPurchaseDate: '2026-11-05', retentionTier: 'High-Value' },
  { id: 'cust_demo_uni', name: 'Demo Tech Institute', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Dr. Bereket Mulugeta', contactEmail: 'it-supplies@demo-institute.example', contactPhone: '+251-11-123-0002', consentEmail: true, consentSms: false, consentWhatsapp: true, lifetimeValue: 96400, avgOrderValue: 8030, purchaseFrequencyDays: 60, lastPurchaseDate: '2026-10-18', retentionTier: 'Loyal' },
  { id: 'cust_demo_logistics', name: 'Demo Horizon Logistics', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama', contactName: 'Mekdes Hailu', contactEmail: 'ops@demo-logistics.example', contactPhone: '+251-22-111-0003', consentEmail: true, consentSms: true, consentWhatsapp: false, lifetimeValue: 54200, avgOrderValue: 4510, purchaseFrequencyDays: 50, lastPurchaseDate: '2026-09-12', retentionTier: 'At-Risk' },
  { id: 'cust_demo_health', name: 'Demo Health Partners', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa', contactName: 'Samuel Girma', contactEmail: 'admin@demo-health.example', contactPhone: '+251-46-220-0004', consentEmail: true, consentSms: true, consentWhatsapp: true, lifetimeValue: 41800, avgOrderValue: 3480, purchaseFrequencyDays: 40, lastPurchaseDate: '2026-11-10', retentionTier: 'Loyal' },
  { id: 'cust_demo_mfg', name: 'Demo Rift Manufacturing', segment: 'SME', city: 'Adama', branchId: 'branch_adama', contactName: 'Tewodros Kassahun', contactEmail: 'purchasing@demo-mfg.example', contactPhone: '+251-22-112-0005', consentEmail: false, consentSms: true, consentWhatsapp: false, lifetimeValue: 22900, avgOrderValue: 1900, purchaseFrequencyDays: 65, lastPurchaseDate: '2026-07-28', retentionTier: 'Inactive' },
  { id: 'cust_demo_legal', name: 'Demo Atlas Chambers', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Hanna Solomon', contactEmail: 'office@demo-chambers.example', contactPhone: '+251-11-662-0006', consentEmail: true, consentSms: false, consentWhatsapp: true, lifetimeValue: 31500, avgOrderValue: 2625, purchaseFrequencyDays: 55, lastPurchaseDate: '2026-10-29', retentionTier: 'High-Value' },
];

const SYNTHETIC_QUOTATIONS: Quotation[] = [
  {
    id: 'qt_2026_101',
    quoteNumber: 'DEMO-QT-101',
    version: 1,
    customerId: 'cust_demo_bank',
    customerName: 'Demo National Bank PLC',
    branchId: 'branch_addis_hq',
    status: 'Pending Approval',
    items: [
      { productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', name: 'WorkStream MFP 5200dtn', quantity: 5, unitPrice: 1890, lineTotal: 9450 },
      { productId: 'prod_scn_900', sku: 'SCN-900-ADF', name: 'DocuScan 900 High-Speed ADF', quantity: 2, unitPrice: 1120, lineTotal: 2240 },
      { productId: 'prod_tnr_528', sku: 'TNR-528-HY', name: 'WorkStream 89X Enterprise Toner', quantity: 10, unitPrice: 145, lineTotal: 1450 },
    ],
    subtotal: 13140,
    discountPct: 8,
    taxAmount: 1813.32,
    deliveryFee: 120,
    totalAmount: 14022.12,
    paymentTerms: 'Net 30 Corporate PO (Demo)',
    notes: 'Synthetic demo quotation intent — 8% discount requires Sales Manager approval.',
    createdByUid: 'synthetic_seed',
  },
  {
    id: 'qt_2026_102',
    quoteNumber: 'DEMO-QT-102',
    version: 2,
    customerId: 'cust_demo_uni',
    customerName: 'Demo Tech Institute',
    branchId: 'branch_addis_hq',
    status: 'Sent',
    items: [
      { productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', name: 'LaserForce Pro MFP 8500', quantity: 2, unitPrice: 3450, lineTotal: 6900 },
      { productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', name: 'LaserForce 8500 High-Yield Black Toner', quantity: 8, unitPrice: 165, lineTotal: 1320 },
    ],
    subtotal: 8220,
    discountPct: 5,
    taxAmount: 1171.35,
    deliveryFee: 0,
    totalAmount: 8980.35,
    paymentTerms: 'Net 15 Institutional (Demo)',
    notes: 'Synthetic demo hardware refresh proposal.',
    createdByUid: 'synthetic_seed',
    approvedByUid: 'synthetic_seed',
  },
];

const SYNTHETIC_SALES_ORDERS: SalesOrder[] = [
  { id: 'ord_901', orderNumber: 'DEMO-SO-0901', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 4, totalAmount: 7560, orderDate: '2026-09-04', createdByUid: 'synthetic_seed' },
  { id: 'ord_902', orderNumber: 'DEMO-SO-0902', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', quantity: 18, totalAmount: 2970, orderDate: '2026-09-19', createdByUid: 'synthetic_seed' },
  { id: 'ord_903', orderNumber: 'DEMO-SO-0903', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', branchId: 'branch_addis_hq', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', quantity: 2, totalAmount: 6900, orderDate: '2026-09-28', createdByUid: 'synthetic_seed' },
  { id: 'ord_904', orderNumber: 'DEMO-SO-0904', customerId: 'cust_demo_logistics', customerName: 'Demo Horizon Logistics', branchId: 'branch_adama', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 10, totalAmount: 1450, orderDate: '2026-10-06', createdByUid: 'synthetic_seed' },
  { id: 'ord_905', orderNumber: 'DEMO-SO-0905', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', productId: 'prod_scn_900', sku: 'SCN-900-ADF', quantity: 5, totalAmount: 5600, orderDate: '2026-10-15', createdByUid: 'synthetic_seed' },
  { id: 'ord_906', orderNumber: 'DEMO-SO-0906', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', branchId: 'branch_addis_hq', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', quantity: 22, totalAmount: 3630, orderDate: '2026-10-18', createdByUid: 'synthetic_seed' },
  { id: 'ord_907', orderNumber: 'DEMO-SO-0907', customerId: 'cust_demo_legal', customerName: 'Demo Atlas Chambers', branchId: 'branch_addis_hq', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 3, totalAmount: 5670, orderDate: '2026-10-29', createdByUid: 'synthetic_seed' },
  { id: 'ord_908', orderNumber: 'DEMO-SO-0908', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 24, totalAmount: 3480, orderDate: '2026-11-05', createdByUid: 'synthetic_seed' },
  { id: 'ord_909', orderNumber: 'DEMO-SO-0909', customerId: 'cust_demo_health', customerName: 'Demo Health Partners', branchId: 'branch_hawassa', productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', quantity: 3, totalAmount: 2220, orderDate: '2026-11-10', createdByUid: 'synthetic_seed' },
  { id: 'ord_910', orderNumber: 'DEMO-SO-0910', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', quantity: 4, totalAmount: 13800, orderDate: '2026-11-24', createdByUid: 'synthetic_seed' },
  { id: 'ord_911', orderNumber: 'DEMO-SO-0911', customerId: 'cust_demo_logistics', customerName: 'Demo Horizon Logistics', branchId: 'branch_adama', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 2, totalAmount: 3780, orderDate: '2026-12-03', createdByUid: 'synthetic_seed' },
  { id: 'ord_912', orderNumber: 'DEMO-SO-0912', customerId: 'cust_demo_legal', customerName: 'Demo Atlas Chambers', branchId: 'branch_addis_hq', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 14, totalAmount: 2030, orderDate: '2026-12-10', createdByUid: 'synthetic_seed' },
];

const SYNTHETIC_REPLENISHMENTS: ReplenishmentOpportunity[] = [
  {
    id: 'rep_701',
    customerId: 'cust_demo_bank',
    customerName: 'Demo National Bank PLC',
    consumableSku: 'TNR-528-HY',
    consumableName: 'WorkStream 89X Enterprise Toner',
    installedModel: 'WorkStream MFP 5200dtn',
    predictionBasis: 'Historical Interval',
    expectedDate: '2026-12-20',
    recommendedQty: 12,
    confidencePct: 88,
    estimatedValue: 1740,
    channel: 'Email',
    draftMessage: 'Dear Rahel, based on Demo National Bank PLC historical 45-day consumables cadence, you may soon need replenishment for WorkStream 89X Enterprise Toner.',
    status: 'Queued for Approval',
    ownerUid: 'synthetic_seed',
  },
  {
    id: 'rep_702',
    customerId: 'cust_demo_uni',
    customerName: 'Demo Tech Institute',
    consumableSku: 'TNR-8500-BLK',
    consumableName: 'LaserForce 8500 High-Yield Black Toner',
    installedModel: 'LaserForce Pro MFP 8500',
    predictionBasis: 'Estimated Volume',
    expectedDate: '2026-12-17',
    recommendedQty: 6,
    confidencePct: 85,
    estimatedValue: 990,
    channel: 'WhatsApp',
    draftMessage: 'Hello Dr. Bereket, considering monthly print volume on your LaserForce 8500, we estimate your toner reserve may need replenishment soon.',
    status: 'Identified',
    ownerUid: 'synthetic_seed',
  },
];

const SYNTHETIC_ASSETS: Asset[] = [
  { id: 'ast_1001', assetTag: 'DEMO-AST-1001', serialNumber: 'CN8500-DEMO-8841', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', brand: 'Canon', model: 'imageRUNNER 8500', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', installationLocation: 'Bole Demo Branch - Floor 2', installationDate: '2024-02-15', warrantyStart: '2024-02-15', warrantyExpiry: '2027-02-15', status: 'Active', assignedTechnician: 'Abebe Kebede', monthlyPageVolume: 14500, compatibleConsumableSkus: ['TNR-8500-BLK'], createdByUid: 'synthetic_seed' },
  { id: 'ast_1002', assetTag: 'DEMO-AST-1002', serialNumber: 'HP528-DEMO-3109', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', brand: 'HP', model: 'LaserJet Enterprise M528', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', branchId: 'branch_addis_hq', installationLocation: 'Kazanchis Demo Desk', installationDate: '2024-12-20', warrantyStart: '2024-12-20', warrantyExpiry: '2026-12-21', status: 'Active', assignedTechnician: 'Abebe Kebede', monthlyPageVolume: 11200, compatibleConsumableSkus: ['TNR-528-HY'], createdByUid: 'synthetic_seed' },
  { id: 'ast_1003', assetTag: 'DEMO-AST-1003', serialNumber: 'CN8500-DEMO-1044', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', brand: 'Canon', model: 'imageRUNNER 8500', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', branchId: 'branch_addis_hq', installationLocation: 'Registrar Demo Office', installationDate: '2021-06-10', warrantyStart: '2021-06-10', warrantyExpiry: '2024-06-10', status: 'Service Required', assignedTechnician: 'Fikru Lemma', monthlyPageVolume: 21000, compatibleConsumableSkus: ['TNR-8500-BLK'], createdByUid: 'synthetic_seed' },
  { id: 'ast_1006', assetTag: 'DEMO-AST-1006', serialNumber: 'FJ8170-DEMO-5532', productId: 'prod_scn_900', sku: 'SCN-900-ADF', brand: 'Fujitsu', model: 'fi-8170', customerId: 'cust_demo_mfg', customerName: 'Demo Rift Manufacturing', branchId: 'branch_adama', installationLocation: 'Finance Demo Room', installationDate: '2021-03-18', warrantyStart: '2021-03-18', warrantyExpiry: '2023-03-18', status: 'Pending Refresh', assignedTechnician: 'Fikru Lemma', monthlyPageVolume: 4200, compatibleConsumableSkus: [], createdByUid: 'synthetic_seed' },
];

const SYNTHETIC_SERVICE_RECORDS: ServiceRecord[] = [
  { id: 'srv_5001', assetId: 'ast_1003', serialNumber: 'CN8500-DEMO-1044', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', faultDescription: 'Fuser thermal sensor error E000-0001 during peak exam printing', diagnosis: 'Worn fuser film & thermistor fatigue past 180k cycles', partsReplaced: 'Fuser Assembly FM1-W154', laborCost: 140, serviceCost: 380, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-06-14', nextMaintenanceDate: '2026-12-20', resolutionStatus: 'Resolved', createdByUid: 'synthetic_seed' },
  { id: 'srv_5002', assetId: 'ast_1003', serialNumber: 'CN8500-DEMO-1044', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', faultDescription: 'Paper jam in Tray 2 and feed clutch slipping', diagnosis: 'Separation pad wear and feed solenoid lag', partsReplaced: 'Tray 2 Pickup Roller Kit', laborCost: 95, serviceCost: 145, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-09-22', nextMaintenanceDate: '2026-12-22', resolutionStatus: 'Resolved', createdByUid: 'synthetic_seed' },
  { id: 'srv_5003', assetId: 'ast_1003', serialNumber: 'CN8500-DEMO-1044', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', faultDescription: 'Vertical streaking and drum transfer noise', diagnosis: 'Imaging unit end-of-life; chassis gear wear observed', partsReplaced: 'Pending approval', laborCost: 110, serviceCost: 260, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-12-08', nextMaintenanceDate: '2026-12-18', resolutionStatus: 'Open', createdByUid: 'synthetic_seed' },
];

const SYNTHETIC_KNOWLEDGE_DOCS: KnowledgeDoc[] = [
  {
    id: 'kb_amu_pricing_policy',
    title: 'AMU Pricing & Discount Authorization Policy (Demo)',
    category: 'Pricing Policy',
    contentText: 'Sales Representatives may propose up to 5% standard discount on hardware and up to 8% on bulk consumables (>= 10 units). Discounts above 5% or margins below 15% require Sales Manager or Finance sign-off in Odoo 18.',
    uploadedByUid: 'synthetic_seed',
  },
  {
    id: 'kb_amu_warranty_policy',
    title: 'AMU OEM Hardware Warranty & Refresh Policy (Demo)',
    category: 'Warranty Policy',
    contentText: 'Canon imageRUNNER 8500 carries 36-month SLA coverage; HP Enterprise M528 carries 24 months. Devices older than 5 years or with >3 out-of-warranty service tickets in 12 months qualify for Hardware Refresh evaluation.',
    uploadedByUid: 'synthetic_seed',
  },
];

const SYNTHETIC_INTEGRATIONS: IntegrationConfig[] = [
  {
    id: 'int_demo_odoo18',
    name: '[Synthetic Demo] Odoo 18 System of Record Connector',
    category: 'ERP',
    status: 'Standby',
    syncSchedule: 'Not Connected (Synthetic Demo)',
    endpointUrl: 'https://sandbox-odoo18.amu-demo.example/jsonrpc',
    lastSyncAt: 'Demo Snapshot Only',
    recordsSynced: 0,
    updatedByUid: 'synthetic_seed',
  },
  {
    id: 'int_demo_msg_wa',
    name: '[Synthetic Demo] Messaging Gateway',
    category: 'Messaging',
    status: 'Standby',
    syncSchedule: 'Not Connected (Synthetic Demo)',
    endpointUrl: 'https://sandbox-messaging.amu-demo.example/v1/messages',
    lastSyncAt: 'Demo Snapshot Only',
    recordsSynced: 0,
    updatedByUid: 'synthetic_seed',
  },
];

export class SyntheticDemoDomainDataSource implements DomainDataSource {
  readonly sourceId = 'amu-synthetic-demo-v1';
  readonly provenance = SYNTHETIC_PROVENANCE;

  async loadDomainDataset(_authContext: AuthContext): Promise<DomainDataset> {
    return {
      provenance: { ...this.provenance },
      branches: SYNTHETIC_BRANCHES.map((b) => ({ ...b })),
      products: SYNTHETIC_PRODUCTS.map((p) => ({
        ...p,
        compatibleSkus: p.compatibleSkus ? [...p.compatibleSkus] : undefined,
      })),
      inventory: SYNTHETIC_INVENTORY.map((i) => ({ ...i })),
      purchaseOrders: SYNTHETIC_PURCHASE_ORDERS.map((po) => ({ ...po })),
      customers: SYNTHETIC_CUSTOMERS.map((c) => ({ ...c })),
      quotations: SYNTHETIC_QUOTATIONS.map((q) => ({
        ...q,
        items: q.items.map((item) => ({ ...item })),
      })),
      salesOrders: SYNTHETIC_SALES_ORDERS.map((o) => ({ ...o })),
      replenishmentOpportunities: SYNTHETIC_REPLENISHMENTS.map((r) => ({ ...r })),
      assets: SYNTHETIC_ASSETS.map((a) => ({
        ...a,
        compatibleConsumableSkus: a.compatibleConsumableSkus ? [...a.compatibleConsumableSkus] : undefined,
      })),
      serviceRecords: SYNTHETIC_SERVICE_RECORDS.map((s) => ({ ...s })),
      knowledgeDocs: SYNTHETIC_KNOWLEDGE_DOCS.map((k) => ({ ...k })),
      integrations: SYNTHETIC_INTEGRATIONS.map((intg) => ({ ...intg })),
    };
  }
}

export function filterProductForPermissions(
  product: Product,
  perms: RolePermissions,
): FilteredProduct {
  const { costPrice, ...publicFields } = product;
  if (!perms.viewCostsAndMargins) {
    return publicFields;
  }
  const grossMarginPct =
    product.sellingPrice > 0
      ? Math.round(((product.sellingPrice - costPrice) / product.sellingPrice) * 1000) / 10
      : 0;
  return {
    ...publicFields,
    costPrice,
    grossMarginPct,
  };
}

export function filterPurchaseOrderForPermissions(
  po: PurchaseOrder,
  perms: RolePermissions,
): FilteredPurchaseOrder {
  const { unitCost, totalCost, ...publicFields } = po;
  if (!perms.viewCostsAndMargins) {
    return publicFields;
  }
  return {
    ...publicFields,
    unitCost,
    totalCost,
  };
}

export function filterQuotationForPermissions(
  quotation: Quotation,
  products: Product[],
  perms: RolePermissions,
): FilteredQuotation {
  if (!perms.viewCostsAndMargins) {
    return { ...quotation, items: quotation.items.map((item) => ({ ...item })) };
  }

  let totalCost = 0;
  for (const item of quotation.items) {
    const prod = products.find((p) => p.id === item.productId || p.sku === item.sku);
    if (prod) {
      totalCost += prod.costPrice * item.quantity;
    }
  }
  const netSubtotal = Math.max(0, quotation.subtotal * (1 - quotation.discountPct / 100));
  const estimatedMarginPct =
    netSubtotal > 0 ? Math.round(((netSubtotal - totalCost) / netSubtotal) * 1000) / 10 : 0;

  return {
    ...quotation,
    items: quotation.items.map((item) => ({ ...item })),
    estimatedMarginPct,
  };
}

export function filterCustomerForPermissions(
  customer: Customer,
  perms: RolePermissions,
): FilteredCustomer {
  const { contactName, contactEmail, contactPhone, ...nonPiiFields } = customer;
  if (!perms.viewCustomerPii) {
    return nonPiiFields;
  }
  return {
    ...nonPiiFields,
    contactName,
    contactEmail,
    ...(contactPhone !== undefined ? { contactPhone } : {}),
  };
}

export function filterReplenishmentForPermissions(
  opp: ReplenishmentOpportunity,
  perms: RolePermissions,
): FilteredReplenishmentOpportunity {
  const { draftMessage, ...nonPiiFields } = opp;
  if (!perms.viewCustomerPii) {
    return nonPiiFields;
  }
  return {
    ...nonPiiFields,
    ...(draftMessage !== undefined ? { draftMessage } : {}),
  };
}

export function filterServiceRecordForPermissions(
  record: ServiceRecord,
  perms: RolePermissions,
): FilteredServiceRecord {
  const { laborCost, serviceCost, ...publicFields } = record;
  if (!perms.viewCostsAndMargins) {
    return publicFields;
  }
  return {
    ...publicFields,
    laborCost,
    serviceCost,
  };
}

export function filterIntegrationForPermissions(
  integration: IntegrationConfig,
  perms: RolePermissions,
): FilteredIntegrationConfig {
  const { endpointUrl, ...publicFields } = integration;
  if (!perms.manageUsersAndIntegrations) {
    return publicFields;
  }
  return {
    ...publicFields,
    ...(endpointUrl !== undefined ? { endpointUrl } : {}),
  };
}

export function filterPricingResultForPermissions(
  calc: QuotationCalculation,
  perms: RolePermissions,
): FilteredQuotationCalculation {
  const { estimatedMarginPct, approvalReasons, ...nonMarginFields } = calc;
  if (!perms.viewCostsAndMargins) {
    const sanitizedReasons = approvalReasons.map((reason) =>
      reason.startsWith('Net margin (')
        ? 'Margin policy threshold requires Finance or Sales Manager approval.'
        : reason,
    );
    return {
      ...nonMarginFields,
      approvalReasons: sanitizedReasons,
    };
  }
  return {
    ...nonMarginFields,
    approvalReasons,
    ...(estimatedMarginPct !== undefined ? { estimatedMarginPct } : {}),
  };
}

export function filterInventoryHealthForPermissions(
  analysis: InventoryHealthAnalysis,
  perms: RolePermissions,
): FilteredInventoryHealthAnalysis {
  const { stockValue, excessStockValue, ...nonCostFields } = analysis;
  if (!perms.viewCostsAndMargins) {
    return nonCostFields;
  }
  return {
    ...nonCostFields,
    ...(stockValue !== undefined ? { stockValue } : {}),
    ...(excessStockValue !== undefined ? { excessStockValue } : {}),
  };
}

export function filterLifecycleEvaluationForPermissions(
  evaluation: WarrantyEvaluation,
  perms: RolePermissions,
): FilteredWarrantyEvaluation {
  const { totalServiceCost, refreshReason, ...nonCostFields } = evaluation;
  if (!perms.viewCostsAndMargins) {
    const sanitizedReason = refreshReason.replace(
      /\$[\d,.]+\s+cumulative repair cost/gi,
      'High cumulative out-of-warranty repair cost',
    );
    return {
      ...nonCostFields,
      refreshReason: sanitizedReason,
    };
  }
  return {
    ...nonCostFields,
    refreshReason,
    ...(totalServiceCost !== undefined ? { totalServiceCost } : {}),
  };
}

export function filterDatasetByBranchScope(
  dataset: DomainDataset,
  authContext: AuthContext,
  requestedBranchId?: string,
): DomainDataset {
  const cleanRequested = requestedBranchId?.trim() || '';
  if (cleanRequested && !isBranchAuthorized(authContext, cleanRequested)) {
    throw new BranchAccessDeniedError(cleanRequested);
  }

  let allowedSet: Set<string> | null = null;
  if (cleanRequested) {
    allowedSet = new Set([cleanRequested]);
  } else if (!authContext.allowAllBranches) {
    allowedSet = new Set(authContext.allowedBranchIds);
  }

  if (!allowedSet) {
    return {
      ...dataset,
      provenance: { ...dataset.provenance },
      branches: dataset.branches.map((b) => ({ ...b })),
      products: dataset.products.map((p) => ({
        ...p,
        compatibleSkus: p.compatibleSkus ? [...p.compatibleSkus] : undefined,
      })),
      inventory: dataset.inventory.map((i) => ({ ...i })),
      purchaseOrders: dataset.purchaseOrders.map((po) => ({ ...po })),
      customers: dataset.customers.map((c) => ({ ...c })),
      quotations: dataset.quotations.map((q) => ({
        ...q,
        items: q.items.map((item) => ({ ...item })),
      })),
      salesOrders: dataset.salesOrders.map((o) => ({ ...o })),
      replenishmentOpportunities: dataset.replenishmentOpportunities.map((r) => ({ ...r })),
      assets: dataset.assets.map((a) => ({
        ...a,
        compatibleConsumableSkus: a.compatibleConsumableSkus ? [...a.compatibleConsumableSkus] : undefined,
      })),
      serviceRecords: dataset.serviceRecords.map((s) => ({ ...s })),
      knowledgeDocs: dataset.knowledgeDocs.map((k) => ({ ...k })),
      integrations: dataset.integrations.map((intg) => ({ ...intg })),
    };
  }

  const scopedCustomers = dataset.customers
    .filter((c) => allowedSet.has(c.branchId))
    .map((c) => ({ ...c }));
  const scopedAssets = dataset.assets
    .filter((a) => allowedSet.has(a.branchId))
    .map((a) => ({
      ...a,
      compatibleConsumableSkus: a.compatibleConsumableSkus ? [...a.compatibleConsumableSkus] : undefined,
    }));

  const authorizedCustomerIds = new Set(scopedCustomers.map((c) => c.id));
  const authorizedAssetIds = new Set(scopedAssets.map((a) => a.id));

  return {
    provenance: { ...dataset.provenance },
    branches: dataset.branches.filter((b) => allowedSet.has(b.id)).map((b) => ({ ...b })),
    products: dataset.products.map((p) => ({
      ...p,
      compatibleSkus: p.compatibleSkus ? [...p.compatibleSkus] : undefined,
    })),
    inventory: dataset.inventory.filter((i) => allowedSet.has(i.branchId)).map((i) => ({ ...i })),
    purchaseOrders: dataset.purchaseOrders
      .filter((po) => allowedSet.has(po.branchId))
      .map((po) => ({ ...po })),
    customers: scopedCustomers,
    quotations: dataset.quotations
      .filter((q) => allowedSet.has(q.branchId))
      .map((q) => ({
        ...q,
        items: q.items.map((item) => ({ ...item })),
      })),
    salesOrders: dataset.salesOrders
      .filter((o) => allowedSet.has(o.branchId))
      .map((o) => ({ ...o })),
    replenishmentOpportunities: dataset.replenishmentOpportunities
      .filter((r) => authorizedCustomerIds.has(r.customerId))
      .map((r) => ({ ...r })),
    assets: scopedAssets,
    serviceRecords: dataset.serviceRecords
      .filter((s) => authorizedAssetIds.has(s.assetId) || authorizedCustomerIds.has(s.customerId))
      .map((s) => ({ ...s })),
    knowledgeDocs: dataset.knowledgeDocs.map((k) => ({ ...k })),
    integrations: dataset.integrations.map((intg) => ({ ...intg })),
  };
}

export function filterWorkspaceDataset(
  dataset: DomainDataset,
  authContext: AuthContext,
): FilteredWorkspacePayload {
  const perms = authContext.permissions;
  const scoped = filterDatasetByBranchScope(dataset, authContext);

  return {
    provenance: { ...scoped.provenance },
    viewer: {
      uid: authContext.uid,
      role: authContext.role,
      branchId: authContext.branchId,
      allowedBranchIds: [...authContext.allowedBranchIds],
      allowAllBranches: authContext.allowAllBranches,
      permissions: { ...perms },
    },
    redactions: {
      costsAndMarginsRedacted: !perms.viewCostsAndMargins,
      customerPiiRedacted: !perms.viewCustomerPii,
      serviceCostsRedacted: !perms.viewCostsAndMargins,
      integrationEndpointsRedacted: !perms.manageUsersAndIntegrations,
    },
    branches: scoped.branches.map((b) => ({ ...b })),
    products: scoped.products.map((p) => filterProductForPermissions(p, perms)),
    inventory: scoped.inventory.map((i) => ({ ...i })),
    purchaseOrders: scoped.purchaseOrders.map((po) => filterPurchaseOrderForPermissions(po, perms)),
    customers: scoped.customers.map((c) => filterCustomerForPermissions(c, perms)),
    quotations: scoped.quotations.map((q) =>
      filterQuotationForPermissions(q, scoped.products, perms),
    ),
    salesOrders: scoped.salesOrders.map((o) => ({ ...o })),
    replenishmentOpportunities: scoped.replenishmentOpportunities.map((r) =>
      filterReplenishmentForPermissions(r, perms),
    ),
    assets: scoped.assets.map((a) => ({ ...a })),
    serviceRecords: scoped.serviceRecords.map((s) => filterServiceRecordForPermissions(s, perms)),
    knowledgeDocs: scoped.knowledgeDocs.map((k) => ({ ...k })),
    integrations: scoped.integrations.map((intg) => filterIntegrationForPermissions(intg, perms)),
  };
}

export const defaultDomainDataSource: DomainDataSource = new SyntheticDemoDomainDataSource();
