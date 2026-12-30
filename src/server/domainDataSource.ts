import type { InventoryHealthAnalysis } from '../engines/forecasting.ts';
import type { QuotationCalculation } from '../engines/pricingAndAssets.ts';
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
  FilteredSalesOrder,
  FilteredServiceRecord,
  FilteredWorkspacePayload,
  GoodsReceiptRecord,
  IntegrationConfig,
  InventoryItem,
  KnowledgeDoc,
  Product,
  ProductLifecycleStatus,
  ProductRecordProvenance,
  ProductSpecifications,
  ProductType,
  PurchaseOrder,
  Quotation,
  ReplenishmentOpportunity,
  RolePermissions,
  SalesOrder,
  ServiceRecord,
  WorkspaceRedactions,
} from '../types/enterprise.ts';
import {
  DEFAULT_DEPARTMENT_ID,
  normalizeDepartmentId,
} from '../lib/departments.ts';
import { readDepartments, toBranches } from './departmentDirectory.ts';
import { isBranchAuthorized } from './authMiddleware.ts';
import { isDocumentAuthorized } from '../rag/knowledgeService.ts';

function cloneKnowledgeDoc(doc: KnowledgeDoc): KnowledgeDoc {
  return {
    ...doc,
    allowedRoles: doc.allowedRoles ? [...doc.allowedRoles] : undefined,
    allowedBranchIds: doc.allowedBranchIds ? [...doc.allowedBranchIds] : undefined,
  };
}

export type {
  DataProvenance,
  FilteredCustomer,
  FilteredIntegrationConfig,
  FilteredProduct,
  FilteredPurchaseOrder,
  FilteredQuotation,
  FilteredReplenishmentOpportunity,
  FilteredSalesOrder,
  FilteredServiceRecord,
  FilteredWorkspacePayload,
  WorkspaceRedactions,
};

export const UNASSIGNED_BRANCH_ID = 'unassigned';

export class BranchAccessDeniedError extends Error {
  readonly requestedBranchId: string;

  constructor(requestedBranchId: string) {
    super(`Forbidden: Department '${requestedBranchId}' is outside your authorized department group.`);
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
  goodsReceipts?: GoodsReceiptRecord[];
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
  label: 'Synthetic Development Dataset',
  note: 'Synthetic sample data for Sales Intelligence Platform development only. Not live operational records.',
};

const SYNTHETIC_PRODUCT_PROVENANCE: ProductRecordProvenance = {
  source: 'synthetic-demo',
  isSynthetic: true,
  authoritativeForBusinessOps: false,
  label: 'Synthetic Demo Catalog (Sample Data)',
};

function cloneProduct(product: Product): Product {
  return {
    ...product,
    compatibleSkus: product.compatibleSkus ? [...product.compatibleSkus] : undefined,
    specifications: product.specifications
      ? {
          ...product.specifications,
          interfaces: product.specifications.interfaces
            ? [...product.specifications.interfaces]
            : undefined,
          connectivity: product.specifications.connectivity
            ? [...product.specifications.connectivity]
            : undefined,
          ports: product.specifications.ports
            ? { ...product.specifications.ports }
            : undefined,
          supportedStandards: product.specifications.supportedStandards
            ? [...product.specifications.supportedStandards]
            : undefined,
          requiredAccessories: product.specifications.requiredAccessories
            ? [...product.specifications.requiredAccessories]
            : undefined,
          softwareDependencies: product.specifications.softwareDependencies
            ? [...product.specifications.softwareDependencies]
            : undefined,
          compatibleWithSkus: product.specifications.compatibleWithSkus
            ? [...product.specifications.compatibleWithSkus]
            : undefined,
          customAttributes: product.specifications.customAttributes
            ? { ...product.specifications.customAttributes }
            : undefined,
        }
      : undefined,
    provenance: product.provenance ? { ...product.provenance } : undefined,
  };
}

const SYNTHETIC_PRODUCTS: Product[] = [
  {
    id: 'prod_mfp_8500',
    sku: 'MFP-8500-PRO',
    name: 'LaserForce Pro MFP 8500',
    brand: 'Canon',
    manufacturer: 'Canon',
    model: 'imageRUNNER 8500',
    variant: '45ppm A3 Color/Mono Duplex Networked',
    category: 'Multifunction Printer',
    subcategory: 'Departmental A3 MFP',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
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
    specifications: {
      interfaces: ['RJ45 1GbE', 'USB 2.0 Host'],
      connectivity: ['1GbE', 'Wi-Fi (802.11ac)'],
      ports: { '1GbE RJ45': 1, 'USB Host': 2 },
      formFactor: 'Floor Standing A3 MFP',
      capacity: '25,000 pages/month duty cycle',
      powerRequirementWatts: 1150,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['PCL6', 'PostScript 3', 'AirPrint'],
      requiredAccessories: ['TNR-8500-BLK'],
      compatibleWithSkus: ['TNR-8500-BLK', 'KIT-MNT-850'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_mfp_5200',
    sku: 'MFP-5200-NET',
    name: 'WorkStream MFP 5200dtn',
    brand: 'HP',
    manufacturer: 'HP',
    model: 'LaserJet Enterprise M528',
    variant: '43ppm A4 Mono Duplex Networked',
    category: 'Multifunction Printer',
    subcategory: 'Workgroup A4 MFP',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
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
    specifications: {
      interfaces: ['RJ45 1GbE', 'USB 2.0'],
      connectivity: ['1GbE', 'Dual-Band Wi-Fi'],
      ports: { '1GbE RJ45': 1, 'USB 2.0': 1 },
      formFactor: 'Desktop A4 MFP',
      capacity: '15,000 pages/month duty cycle',
      powerRequirementWatts: 620,
      maxPowerWatts: 620,
      powerBasis: 'unverified-demo',
      powerSourceNote:
        'Demo catalog peak printing estimate (620W); typical operating/standby wattage and continuous runtime draw are not verified from an official datasheet.',
      voltage: '230V AC / 50Hz',
      mountingType: 'Desktop / floor-standing (not rackmount)',
      shipsWithStarterConsumable: 'unknown',
      starterConsumableNote:
        'Verify with supplier datasheet whether a starter toner cartridge ships in the box for this SKU and region.',
      supportedStandards: ['PCL6', 'SNMPv3'],
      consumableSkus: ['TNR-528-HY'],
      compatibleWithSkus: ['TNR-528-HY'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_prt_3100',
    sku: 'PRT-3100-DESK',
    name: 'OfficeJet Pro 3100 Duplex',
    brand: 'Epson',
    manufacturer: 'Epson',
    model: 'WorkForce Pro WF-C5790',
    variant: '24ppm Business Ink Duplex',
    category: 'Office Printer',
    subcategory: 'Small Office Color Printer',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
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
    specifications: {
      interfaces: ['RJ45 1GbE', 'USB 2.0'],
      connectivity: ['1GbE', 'Wi-Fi'],
      ports: { '1GbE RJ45': 1, 'USB 2.0': 1 },
      formFactor: 'Desktop Printer',
      capacity: '6,000 pages/month duty cycle',
      powerRequirementWatts: 35,
      voltage: '230V AC / 50Hz',
      requiredAccessories: ['INK-5790-XL'],
      compatibleWithSkus: ['INK-5790-XL', 'PWR-UPS-650D'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_scn_900',
    sku: 'SCN-900-ADF',
    name: 'DocuScan 900 High-Speed ADF',
    brand: 'Fujitsu',
    manufacturer: 'Fujitsu',
    model: 'fi-8170',
    variant: '70ppm Duplex Sheet-Fed ADF',
    category: 'Scanner',
    subcategory: 'Document Capture Scanner',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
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
    specifications: {
      interfaces: ['USB 3.2 Gen1', 'RJ45 1GbE'],
      connectivity: ['USB 3.2', '1GbE'],
      ports: { 'USB 3.2 Type-B': 1, '1GbE RJ45': 1 },
      formFactor: 'Desktop ADF Scanner',
      capacity: '100-sheet ADF / 10,000 pages/day',
      powerRequirementWatts: 28,
      supportedStandards: ['TWAIN', 'ISIS'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_tnr_8500b',
    sku: 'TNR-8500-BLK',
    name: 'LaserForce 8500 High-Yield Black Toner',
    brand: 'Canon',
    manufacturer: 'Canon',
    model: 'C-EXV51 Black',
    variant: '18,500-Page OEM Black',
    category: 'Toner Cartridge',
    subcategory: 'OEM Toner Consumable',
    productType: 'Consumable',
    lifecycleStatus: 'Active',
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
    specifications: {
      capacity: '18,500 ISO pages',
      compatibleWithSkus: ['MFP-8500-PRO'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_tnr_528',
    sku: 'TNR-528-HY',
    name: 'WorkStream 89X Enterprise Toner',
    brand: 'HP',
    manufacturer: 'HP',
    model: 'CF289X',
    variant: '10,000-Page OEM Black',
    category: 'Toner Cartridge',
    subcategory: 'OEM Toner Consumable',
    productType: 'Consumable',
    lifecycleStatus: 'Active',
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
    specifications: {
      capacity: '10,000 ISO pages',
      compatibleWithSkus: ['MFP-5200-NET'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_ink_5790',
    sku: 'INK-5790-XL',
    name: 'WorkForce T945 XL Ink Pack',
    brand: 'Epson',
    manufacturer: 'Epson',
    model: 'T9451-XL',
    variant: '5,000-Page Pigment Black',
    category: 'Ink & Supplies',
    subcategory: 'Pigment Ink Pack',
    productType: 'Consumable',
    lifecycleStatus: 'Active',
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
    specifications: {
      capacity: '5,000 ISO pages',
      compatibleWithSkus: ['PRT-3100-DESK'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_kit_850',
    sku: 'KIT-MNT-850',
    name: 'MFP 8500 Fuser & Roller Maintenance Kit',
    brand: 'Canon',
    manufacturer: 'Canon',
    model: 'FM1-W154',
    variant: '150k-Page Service Kit',
    category: 'Maintenance Kit',
    subcategory: 'Preventive Maintenance Kit',
    productType: 'Consumable',
    lifecycleStatus: 'Active',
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
    specifications: {
      capacity: '150,000-page service interval',
      compatibleWithSkus: ['MFP-8500-PRO'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_lt_pro14',
    sku: 'CMP-PRO14-I7',
    name: 'Latitude 14 Business Laptop i7',
    brand: 'Dell',
    manufacturer: 'Dell',
    model: 'Latitude 5440 (Demo)',
    variant: '14" FHD / Core i7 / 16GB / 512GB NVMe',
    category: 'Computers & Laptops',
    subcategory: 'Enterprise Notebook',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 1380,
    costPrice: 1040,
    maxDiscountPct: 10,
    warrantyMonths: 36,
    networked: true,
    supplierName: 'Dell Commercial MEA (Demo)',
    specsSummary: 'Synthetic demo 14-inch business laptop with Thunderbolt 4, HDMI 2.0, Wi-Fi 6E, and 65W USB-C power adapter.',
    compatibleSkus: ['ACC-DOCK-USBC', 'MON-27Q-IPS'],
    specifications: {
      interfaces: ['USB-C Thunderbolt 4', 'HDMI 2.0', 'USB-A 3.2', 'RJ45 1GbE'],
      connectivity: ['Wi-Fi 6E', 'Bluetooth 5.3', '1GbE', 'USB-C'],
      ports: { 'Thunderbolt 4 / USB-C': 2, 'USB-A 3.2': 2, 'HDMI 2.0': 1, '1GbE RJ45': 1 },
      formFactor: '14-inch Clamshell',
      capacity: '16GB RAM / 512GB NVMe SSD',
      powerRequirementWatts: 65,
      supportedStandards: ['USB-PD', 'DisplayPort Alt Mode', 'TPM 2.0'],
      compatibleWithSkus: ['ACC-DOCK-USBC', 'MON-27Q-IPS'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_srv_dl380',
    sku: 'SRV-DL380-G11',
    name: 'ProLiant Rack Server 2U G11',
    brand: 'HPE',
    manufacturer: 'Hewlett Packard Enterprise',
    model: 'DL380 Gen11 (Demo)',
    variant: 'Xeon Silver / 64GB DDR5 / Dual 800W PSU',
    category: 'Servers & Storage',
    subcategory: '2U Rackmount Compute Server',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 6850,
    costPrice: 5280,
    maxDiscountPct: 8,
    warrantyMonths: 36,
    networked: true,
    supplierName: 'HPE Enterprise Distribution (Demo)',
    specsSummary: 'Synthetic demo 2U dual-socket rack server with redundant 800W PSUs, 10GbE networking, and hardware RAID controller.',
    compatibleSkus: ['PWR-UPS-2200R', 'INF-RACK-42U', 'LIC-OS-SRV-STD'],
    specifications: {
      interfaces: ['RJ45 10GbE', 'PCIe Gen5', 'USB 3.2', 'iLO Management RJ45'],
      connectivity: ['10GbE', '1GbE Out-of-Band'],
      ports: { '10GbE RJ45': 2, 'USB 3.2': 4, 'Dedicated Mgmt RJ45': 1 },
      formFactor: '2U Rackmount',
      rackUnits: 2,
      capacity: '64GB DDR5 ECC / 8x SFF Drive Bays',
      powerRequirementWatts: 800,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['IEEE 802.3an 10GBASE-T', 'UEFI', 'IPMI / Redfish'],
      softwareDependencies: ['LIC-OS-SRV-STD'],
      compatibleWithSkus: ['PWR-UPS-2200R', 'INF-RACK-42U', 'LIC-OS-SRV-STD'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_nas_rs1221',
    sku: 'NAS-RS1221-8B',
    name: 'RackStation 8-Bay Storage NAS',
    brand: 'Synology',
    manufacturer: 'Synology',
    model: 'RS1221+ (Demo)',
    variant: '8-Bay 2U Shallow Rack',
    category: 'Servers & Storage',
    subcategory: 'Rackmount NAS Storage',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 2490,
    costPrice: 1860,
    maxDiscountPct: 8,
    warrantyMonths: 36,
    networked: true,
    supplierName: 'Synology MEA Partners (Demo)',
    specsSummary: 'Synthetic demo 8-bay 2U NAS for branch file sharing, iSCSI backup targets, and surveillance archiving.',
    compatibleSkus: ['PWR-UPS-2200R', 'INF-RACK-42U', 'NET-SW24-POE'],
    specifications: {
      interfaces: ['RJ45 1GbE', 'SFP+ 10GbE', 'eSATA'],
      connectivity: ['1GbE', '10GbE SFP+'],
      ports: { '1GbE RJ45': 4, 'SFP+ 10GbE (PCIe)': 1, 'USB 3.2': 2 },
      formFactor: '2U Rackmount',
      rackUnits: 2,
      capacity: '8x 3.5"/2.5" SATA/SAS bays',
      powerRequirementWatts: 320,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['iSCSI', 'SMB3', 'NFSv4'],
      compatibleWithSkus: ['PWR-UPS-2200R', 'INF-RACK-42U', 'CBL-DAC-SFP10G'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_sw_24p',
    sku: 'NET-SW24-POE',
    name: 'Managed L2/L3 24-Port PoE+ Switch',
    brand: 'Cisco',
    manufacturer: 'Cisco',
    model: 'Catalyst C1300-24P-4X (Demo)',
    variant: '24x 1GbE PoE+ / 4x 10G SFP+',
    category: 'Networking Equipment',
    subcategory: 'Access & Distribution Switch',
    productType: 'Infrastructure',
    lifecycleStatus: 'Active',
    sellingPrice: 1620,
    costPrice: 1180,
    maxDiscountPct: 12,
    warrantyMonths: 36,
    networked: true,
    supplierName: 'Cisco East Africa Distribution (Demo)',
    specsSummary: 'Synthetic demo 1U managed 24-port Gigabit PoE+ switch with 370W PoE budget and 4x 10G SFP+ uplinks.',
    compatibleSkus: ['NET-AP6-PRO', 'CBL-DAC-SFP10G', 'PWR-UPS-2200R', 'INF-RACK-42U'],
    specifications: {
      interfaces: ['RJ45 1GbE', 'SFP+ 10GbE'],
      connectivity: ['1GbE', 'PoE+ 802.3at', '10GbE SFP+'],
      ports: { '1GbE RJ45 PoE+': 24, '10G SFP+ Uplink': 4, 'Console RJ45': 1 },
      formFactor: '1U Rackmount',
      rackUnits: 1,
      capacity: '370W PoE+ budget / 128 Gbps forwarding',
      powerRequirementWatts: 410,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['IEEE 802.3at PoE+', 'IEEE 802.1Q VLAN', 'RSTP'],
      requiredAccessories: ['CBL-DAC-SFP10G'],
      compatibleWithSkus: ['NET-AP6-PRO', 'CBL-DAC-SFP10G', 'PWR-UPS-2200R', 'INF-RACK-42U'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_ap_wifi6',
    sku: 'NET-AP6-PRO',
    name: 'Enterprise Wi-Fi 6 Dual-Band Access Point',
    brand: 'Ubiquiti',
    manufacturer: 'Ubiquiti',
    model: 'U6-Pro Enterprise (Demo)',
    variant: 'AX3000 PoE+ Ceiling Mount',
    category: 'Networking Equipment',
    subcategory: 'Wireless Access Point',
    productType: 'Infrastructure',
    lifecycleStatus: 'Active',
    sellingPrice: 245,
    costPrice: 175,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    networked: true,
    supplierName: 'Network Distribution MEA (Demo)',
    specsSummary: 'Synthetic demo Wi-Fi 6 ceiling access point powered via 802.3at PoE+ (requires PoE+ switch or injector).',
    compatibleSkus: ['NET-SW24-POE'],
    specifications: {
      interfaces: ['RJ45 1GbE'],
      connectivity: ['Wi-Fi 6 (802.11ax)', 'PoE+ 802.3at', '1GbE'],
      ports: { '1GbE RJ45 (PoE+ In)': 1 },
      formFactor: 'Ceiling / Wall Mount',
      capacity: 'Up to 300 concurrent wireless clients',
      powerRequirementWatts: 18,
      supportedStandards: ['IEEE 802.11ax', 'IEEE 802.3at PoE+', 'WPA3'],
      requiredAccessories: ['NET-SW24-POE'],
      compatibleWithSkus: ['NET-SW24-POE'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_mon_27q',
    sku: 'MON-27Q-IPS',
    name: 'UltraSharp 27" QHD IPS Monitor',
    brand: 'Dell',
    manufacturer: 'Dell',
    model: 'U2724D (Demo)',
    variant: '27" 2560x1440 / USB-C Hub',
    category: 'Monitors & Displays',
    subcategory: 'Commercial IPS Display',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 485,
    costPrice: 355,
    maxDiscountPct: 10,
    warrantyMonths: 36,
    networked: false,
    supplierName: 'Dell Commercial MEA (Demo)',
    specsSummary: 'Synthetic demo 27-inch QHD workstation display with HDMI 2.0, DisplayPort 1.4, and USB-C connectivity.',
    compatibleSkus: ['CMP-PRO14-I7', 'ACC-DOCK-USBC', 'PWR-UPS-650D'],
    specifications: {
      interfaces: ['HDMI 2.0', 'DisplayPort 1.4', 'USB-C'],
      connectivity: ['HDMI', 'DisplayPort', 'USB-C'],
      ports: { 'HDMI 2.0': 1, 'DisplayPort 1.4': 1, 'USB-C Upstream': 1 },
      formFactor: '27-inch Desktop / VESA 100x100',
      capacity: '2560x1440 QHD @ 120Hz',
      powerRequirementWatts: 45,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['VESA 100x100', 'USB-PD 65W'],
      compatibleWithSkus: ['CMP-PRO14-I7', 'ACC-DOCK-USBC', 'PWR-UPS-650D'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_ups_2200',
    sku: 'PWR-UPS-2200R',
    name: 'Smart-UPS 2200VA Online Rack 2U',
    brand: 'APC',
    manufacturer: 'Schneider Electric / APC',
    model: 'SRT2200RMXLI (Demo)',
    variant: '2200VA / 1980W 230V 2U',
    category: 'Power Protection & UPS',
    subcategory: 'Double-Conversion Rack UPS',
    productType: 'Infrastructure',
    lifecycleStatus: 'Active',
    sellingPrice: 1790,
    costPrice: 1310,
    maxDiscountPct: 10,
    warrantyMonths: 24,
    networked: true,
    supplierName: 'APC Power Partners (Demo)',
    specsSummary: 'Synthetic demo 2200VA / 1980W 2U rackmount online UPS for branch server rooms and core switches.',
    compatibleSkus: ['SRV-DL380-G11', 'NET-SW24-POE', 'NAS-RS1221-8B', 'INF-RACK-42U'],
    specifications: {
      interfaces: ['IEC C13', 'IEC C19', 'RJ45 Network Mgmt'],
      connectivity: ['1GbE Mgmt', 'USB'],
      ports: { 'IEC C13 Outlets': 6, 'IEC C19 Outlets': 1, 'Network Mgmt Card': 1 },
      formFactor: '2U Rackmount',
      rackUnits: 2,
      capacity: '2200VA / 1980W continuous load',
      powerOutputWatts: 1980,
      powerFactor: 0.9,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['Double-Conversion Online', 'Pure Sine Wave', 'IEC 62040'],
      compatibleWithSkus: ['SRV-DL380-G11', 'NET-SW24-POE', 'NAS-RS1221-8B', 'INF-RACK-42U'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_ups_650',
    sku: 'PWR-UPS-650D',
    name: 'Back-UPS 650VA Desktop Tower',
    brand: 'APC',
    manufacturer: 'Schneider Electric / APC',
    model: 'BX650LI-MS (Demo)',
    variant: '650VA / 390W 230V Tower',
    category: 'Power Protection & UPS',
    subcategory: 'Desktop Standby UPS',
    productType: 'Infrastructure',
    lifecycleStatus: 'Active',
    sellingPrice: 145,
    costPrice: 98,
    maxDiscountPct: 12,
    warrantyMonths: 24,
    networked: false,
    supplierName: 'APC Power Partners (Demo)',
    specsSummary: 'Synthetic demo 650VA / 390W desktop UPS for teller workstations, inkjet printers, and monitors (not rackmount servers).',
    compatibleSkus: ['PRT-3100-DESK', 'MON-27Q-IPS'],
    specifications: {
      interfaces: ['IEC C13', 'USB'],
      ports: { 'Universal / IEC Outlets': 4 },
      formFactor: 'Desktop Tower',
      capacity: '650VA / 390W continuous load',
      powerOutputWatts: 390,
      powerFactor: 0.6,
      voltage: '230V AC / 50Hz',
      supportedStandards: ['Line Interactive', 'AVR'],
      compatibleWithSkus: ['PRT-3100-DESK', 'MON-27Q-IPS'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_lic_win',
    sku: 'LIC-OS-SRV-STD',
    name: 'Server OS Standard 16-Core License Pack',
    brand: 'Microsoft',
    manufacturer: 'Microsoft',
    model: 'WS-STD-16C (Demo)',
    variant: '16-Core Electronic ESD',
    category: 'Software & Licensing',
    subcategory: 'Server Operating System License',
    productType: 'Software',
    lifecycleStatus: 'Active',
    sellingPrice: 1090,
    costPrice: 870,
    maxDiscountPct: 6,
    warrantyMonths: 12,
    networked: false,
    supplierName: 'Cloud & Licensing MEA (Demo)',
    specsSummary: 'Synthetic demo 16-core server OS standard license package for virtualized rack infrastructure.',
    compatibleSkus: ['SRV-DL380-G11'],
    specifications: {
      interfaces: ['x86_64 UEFI'],
      capacity: '16 Physical Cores / 2 OSE VMs',
      supportedStandards: ['64-bit Server OS', 'CAL Required for Clients'],
      compatibleWithSkus: ['SRV-DL380-G11'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_acc_dock',
    sku: 'ACC-DOCK-USBC',
    name: 'Universal USB-C / Thunderbolt Dock 90W',
    brand: 'Dell',
    manufacturer: 'Dell',
    model: 'WD19TBS (Demo)',
    variant: 'Dual 4K Display + 1GbE + 90W PD',
    category: 'Accessories & Peripherals',
    subcategory: 'Workstation Docking Station',
    productType: 'Accessory',
    lifecycleStatus: 'Active',
    sellingPrice: 285,
    costPrice: 205,
    maxDiscountPct: 12,
    warrantyMonths: 36,
    networked: true,
    supplierName: 'Dell Commercial MEA (Demo)',
    specsSummary: 'Synthetic demo universal USB-C/Thunderbolt dock supporting dual QHD/4K displays, wired Gigabit LAN, and 90W charging.',
    compatibleSkus: ['CMP-PRO14-I7', 'MON-27Q-IPS'],
    specifications: {
      interfaces: ['USB-C Thunderbolt 4', 'HDMI 2.0', 'DisplayPort 1.4', 'RJ45 1GbE'],
      connectivity: ['USB-C', '1GbE'],
      ports: { 'HDMI 2.0': 1, 'DisplayPort 1.4': 2, '1GbE RJ45': 1, 'USB-A 3.2': 3 },
      formFactor: 'Desktop Dock',
      powerRequirementWatts: 90,
      supportedStandards: ['USB-PD 90W', 'DisplayPort MST'],
      compatibleWithSkus: ['CMP-PRO14-I7', 'MON-27Q-IPS'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_inf_rack42',
    sku: 'INF-RACK-42U',
    name: '42U Perforated Server & Network Cabinet',
    brand: 'APC',
    manufacturer: 'Schneider Electric / APC',
    model: 'AR3100 (Demo)',
    variant: '42U 600x1000mm Enclosed Rack',
    category: 'Infrastructure Components',
    subcategory: 'Server & Network Enclosure',
    productType: 'Infrastructure',
    lifecycleStatus: 'Active',
    sellingPrice: 1450,
    costPrice: 1030,
    maxDiscountPct: 10,
    warrantyMonths: 60,
    networked: false,
    supplierName: 'APC Power Partners (Demo)',
    specsSummary: 'Synthetic demo 42U 19-inch perforated data center cabinet for rack servers, switches, and rack UPS units.',
    compatibleSkus: ['SRV-DL380-G11', 'NET-SW24-POE', 'PWR-UPS-2200R', 'NAS-RS1221-8B'],
    specifications: {
      formFactor: '42U Floor Cabinet',
      rackUnits: 42,
      capacity: '42U / 800kg static load',
      supportedStandards: ['EIA-310-E 19-inch'],
      compatibleWithSkus: ['SRV-DL380-G11', 'NET-SW24-POE', 'PWR-UPS-2200R', 'NAS-RS1221-8B'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_inf_dac',
    sku: 'CBL-DAC-SFP10G',
    name: '10G SFP+ Passive Twinax DAC Cable 2m',
    brand: 'Cisco',
    manufacturer: 'Cisco',
    model: 'SFP-H10GB-CU2M (Demo)',
    variant: '2m SFP+ Direct Attach',
    category: 'Infrastructure Components',
    subcategory: '10GbE Interconnect Cabling',
    productType: 'Accessory',
    lifecycleStatus: 'Active',
    sellingPrice: 68,
    costPrice: 41,
    maxDiscountPct: 15,
    warrantyMonths: 12,
    networked: false,
    supplierName: 'Cisco East Africa Distribution (Demo)',
    specsSummary: 'Synthetic demo 2-meter passive SFP+ 10GbE copper Twinax interconnect for switch-to-NAS or switch-to-switch uplinks.',
    compatibleSkus: ['NET-SW24-POE', 'NAS-RS1221-8B'],
    specifications: {
      interfaces: ['SFP+ 10GbE'],
      connectivity: ['10GbE SFP+'],
      ports: { 'SFP+ Connector': 2 },
      formFactor: '2m Twinax Cable',
      capacity: '10 Gbps full-duplex',
      supportedStandards: ['SFF-8431 SFP+'],
      compatibleWithSkus: ['NET-SW24-POE', 'NAS-RS1221-8B'],
    },
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_inf_legacy',
    sku: 'INF-PATCH-24E',
    name: 'Legacy Cat5e 24-Port Patch Panel (EOS)',
    brand: 'Generic OEM (Demo)',
    manufacturer: 'Unconfirmed Vendor',
    model: 'PP-24-C5E (Demo)',
    variant: '1U Cat5e Unshielded',
    category: 'Infrastructure Components',
    subcategory: 'Legacy Structured Cabling',
    productType: 'Infrastructure',
    lifecycleStatus: 'End of Sale',
    sellingPrice: 55,
    costPrice: 32,
    maxDiscountPct: 5,
    warrantyMonths: 0,
    networked: false,
    supplierName: 'Legacy Stock Lot (Demo)',
    specsSummary: 'Synthetic End-of-Sale legacy item without confirmed electrical/port specs — used to verify missing-information compatibility guards.',
    compatibleSkus: [],
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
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
  { id: 'inv_addis_pro14', productId: 'prod_lt_pro14', sku: 'CMP-PRO14-I7', branchId: 'branch_addis_hq', availableQty: 16, committedQty: 2, onOrderQty: 10, leadTimeDays: 14, avgDailyDemand: 0.55, demandStdDev: 0.25, reorderPoint: 10, safetyStock: 3, eoq: 12, daysSinceLastSale: 2, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_dl380', productId: 'prod_srv_dl380', sku: 'SRV-DL380-G11', branchId: 'branch_addis_hq', availableQty: 4, committedQty: 1, onOrderQty: 2, leadTimeDays: 21, avgDailyDemand: 0.12, demandStdDev: 0.08, reorderPoint: 3, safetyStock: 1, eoq: 4, daysSinceLastSale: 6, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_sw24p', productId: 'prod_sw_24p', sku: 'NET-SW24-POE', branchId: 'branch_addis_hq', availableQty: 9, committedQty: 2, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.3, demandStdDev: 0.15, reorderPoint: 6, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: 'synthetic_seed' },
  { id: 'inv_adama_ap6', productId: 'prod_ap_wifi6', sku: 'NET-AP6-PRO', branchId: 'branch_adama', availableQty: 18, committedQty: 4, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.5, demandStdDev: 0.2, reorderPoint: 8, safetyStock: 3, eoq: 15, daysSinceLastSale: 2, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_mon27', productId: 'prod_mon_27q', sku: 'MON-27Q-IPS', branchId: 'branch_addis_hq', availableQty: 22, committedQty: 3, onOrderQty: 0, leadTimeDays: 12, avgDailyDemand: 0.7, demandStdDev: 0.3, reorderPoint: 10, safetyStock: 3, eoq: 16, daysSinceLastSale: 1, updatedBy: 'synthetic_seed' },
  { id: 'inv_addis_ups2200', productId: 'prod_ups_2200', sku: 'PWR-UPS-2200R', branchId: 'branch_addis_hq', availableQty: 5, committedQty: 1, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.18, demandStdDev: 0.08, reorderPoint: 4, safetyStock: 1, eoq: 5, daysSinceLastSale: 5, updatedBy: 'synthetic_seed' },
  { id: 'inv_hawassa_ups650', productId: 'prod_ups_650', sku: 'PWR-UPS-650D', branchId: 'branch_hawassa', availableQty: 15, committedQty: 2, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.35, demandStdDev: 0.15, reorderPoint: 6, safetyStock: 2, eoq: 10, daysSinceLastSale: 4, updatedBy: 'synthetic_seed' },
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
    rationale: 'Synthetic demo: scheduled replenishment review.',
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

const BASE_SYNTHETIC_SALES_ORDERS: SalesOrder[] = [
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

// Deterministic 12-month history (2026-01 to 2026-12) so forecasting & backtesting run immediately in demo mode.
function buildSyntheticHistoricalOrders(): SalesOrder[] {
  const specs: Array<{
    productId: string;
    sku: string;
    unitPrice: number;
    branchId: string;
    customerId: string;
    customerName: string;
    monthly: number[];
    day: number;
  }> = [
    // Rising demand — flagship hardware & consumables
    { productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', unitPrice: 3450, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [2, 2, 3, 2, 3, 3, 4, 3, 3, 5, 2, 6], day: 12 },
    { productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', unitPrice: 165, branchId: 'branch_addis_hq', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', monthly: [16, 18, 20, 19, 22, 24, 23, 25, 10, 8, 30, 34], day: 14 },
    { productId: 'prod_lt_pro14', sku: 'CMP-PRO14-I7', unitPrice: 1380, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [6, 7, 8, 7, 9, 10, 11, 10, 12, 13, 14, 16], day: 16 },
    { productId: 'prod_ap_wifi6', sku: 'NET-AP6-PRO', unitPrice: 245, branchId: 'branch_adama', customerId: 'cust_demo_logistics', customerName: 'Demo Horizon Logistics', monthly: [8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22], day: 11 },
    { productId: 'prod_ups_2200', sku: 'PWR-UPS-2200R', unitPrice: 1790, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 6, 7], day: 18 },
    { productId: 'prod_mon_27q', sku: 'MON-27Q-IPS', unitPrice: 485, branchId: 'branch_addis_hq', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', monthly: [10, 11, 12, 11, 14, 15, 15, 16, 18, 19, 21, 23], day: 9 },
    // Stable demand
    { productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', unitPrice: 1890, branchId: 'branch_addis_hq', customerId: 'cust_demo_legal', customerName: 'Demo Atlas Chambers', monthly: [4, 5, 4, 5, 4, 5, 4, 5, 1, 2, 5, 3], day: 15 },
    { productId: 'prod_tnr_528', sku: 'TNR-528-HY', unitPrice: 145, branchId: 'branch_adama', customerId: 'cust_demo_logistics', customerName: 'Demo Horizon Logistics', monthly: [22, 24, 21, 25, 23, 24, 22, 25, 23, 14, 0, 10], day: 17 },
    { productId: 'prod_scn_900', sku: 'SCN-900-ADF', unitPrice: 1120, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [5, 6, 5, 6, 5, 6, 6, 5, 6, 1, 6, 5], day: 20 },
    { productId: 'prod_sw_24p', sku: 'NET-SW24-POE', unitPrice: 1620, branchId: 'branch_addis_hq', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', monthly: [5, 5, 6, 5, 6, 5, 5, 6, 5, 6, 5, 6], day: 21 },
    { productId: 'prod_srv_dl380', sku: 'SRV-DL380-G11', unitPrice: 6850, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [2, 2, 1, 2, 2, 2, 2, 2, 1, 2, 2, 2], day: 22 },
    { productId: 'prod_nas_rs1221', sku: 'NAS-RS1221-8B', unitPrice: 2490, branchId: 'branch_addis_hq', customerId: 'cust_demo_legal', customerName: 'Demo Atlas Chambers', monthly: [2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3], day: 19 },
    { productId: 'prod_lic_win', sku: 'LIC-OS-SRV-STD', unitPrice: 1090, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [4, 4, 5, 4, 4, 5, 4, 4, 5, 4, 5, 5], day: 8 },
    { productId: 'prod_acc_dock', sku: 'ACC-DOCK-USBC', unitPrice: 285, branchId: 'branch_addis_hq', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', monthly: [9, 10, 9, 11, 10, 10, 11, 10, 12, 11, 12, 13], day: 13 },
    { productId: 'prod_inf_rack42', sku: 'INF-RACK-42U', unitPrice: 1450, branchId: 'branch_addis_hq', customerId: 'cust_demo_bank', customerName: 'Demo National Bank PLC', monthly: [2, 2, 3, 2, 2, 3, 2, 2, 3, 2, 3, 3], day: 23 },
    { productId: 'prod_inf_dac', sku: 'CBL-DAC-SFP10G', unitPrice: 68, branchId: 'branch_addis_hq', customerId: 'cust_demo_uni', customerName: 'Demo Tech Institute', monthly: [18, 20, 19, 21, 20, 22, 21, 23, 22, 24, 23, 25], day: 7 },
    // Declining demand
    { productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', unitPrice: 740, branchId: 'branch_hawassa', customerId: 'cust_demo_health', customerName: 'Demo Health Partners', monthly: [9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 1, 3], day: 10 },
    { productId: 'prod_ups_650', sku: 'PWR-UPS-650D', unitPrice: 145, branchId: 'branch_hawassa', customerId: 'cust_demo_health', customerName: 'Demo Health Partners', monthly: [14, 13, 12, 12, 11, 10, 10, 9, 8, 8, 7, 6], day: 24 },
    { productId: 'prod_inf_legacy', sku: 'INF-PATCH-24E', unitPrice: 55, branchId: 'branch_addis_hq', customerId: 'cust_demo_mfg', customerName: 'Demo Rift Manufacturing', monthly: [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4], day: 25 },
    // Slow-moving items (no recent sales in Q4)
    { productId: 'prod_ink_5790', sku: 'INK-5790-XL', unitPrice: 92, branchId: 'branch_hawassa', customerId: 'cust_demo_health', customerName: 'Demo Health Partners', monthly: [6, 5, 4, 4, 3, 2, 2, 1, 0, 0, 0, 0], day: 16 },
    { productId: 'prod_kit_850', sku: 'KIT-MNT-850', unitPrice: 380, branchId: 'branch_hawassa', customerId: 'cust_demo_health', customerName: 'Demo Health Partners', monthly: [3, 2, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0], day: 18 },
  ];

  const rows: SalesOrder[] = [];
  let seq = 1001;
  for (const spec of specs) {
    spec.monthly.forEach((qty, idx) => {
      if (qty <= 0) return;
      const month = String(idx + 1).padStart(2, '0');
      const day = String(spec.day).padStart(2, '0');
      rows.push({
        id: `ord_hist_${seq}`,
        orderNumber: `DEMO-SO-${seq}`,
        customerId: spec.customerId,
        customerName: spec.customerName,
        branchId: spec.branchId,
        productId: spec.productId,
        sku: spec.sku,
        quantity: qty,
        totalAmount: qty * spec.unitPrice,
        orderDate: `2026-${month}-${day}`,
        createdByUid: 'synthetic_seed',
      });
      seq += 1;
    });
  }
  return rows;
}

const SYNTHETIC_SALES_ORDERS: SalesOrder[] = [
  ...BASE_SYNTHETIC_SALES_ORDERS,
  ...buildSyntheticHistoricalOrders(),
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

export const PLATFORM_KNOWLEDGE_DOCS: KnowledgeDoc[] = [
  {
    id: 'kb_amu_pricing_policy',
    title: 'Pricing & Discount Authorization Policy',
    category: 'Pricing Policy',
    contentText: 'Sales Representatives may propose up to 5% standard discount on hardware and up to 8% on bulk consumables (>= 10 units). Discounts above 5% or margins below 15% require Sales Manager or Finance sign-off in Odoo 18.',
    uploadedByUid: 'platform_managed',
  },
  {
    id: 'kb_amu_warranty_policy',
    title: 'OEM Hardware Warranty & Refresh Policy',
    category: 'Warranty Policy',
    contentText: 'Canon imageRUNNER 8500 carries 36-month SLA coverage; HP Enterprise M528 carries 24 months. Devices older than 5 years or with >3 out-of-warranty service tickets in 12 months qualify for Hardware Refresh evaluation.',
    uploadedByUid: 'platform_managed',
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

const PRODUCT_DEPARTMENT_BY_SKU: Record<string, string> = {
  'NET-SW24-POE': 'dept_ict',
  'NET-AP6-PRO': 'dept_ict',
  'NAS-RS1221-8B': 'dept_ict',
  'INF-RACK-42U': 'dept_ict',
  'CBL-DAC-SFP10G': 'dept_ict',
  'INF-PATCH-24E': 'dept_ict',
  'SRV-DL380-G11': 'dept_ai',
  'MFP-8500-PRO': 'dept_business_strategy',
  'SCN-900-ADF': 'dept_business_strategy',
  'MFP-5200-NET': 'dept_hardware',
  'PRT-3100-DESK': 'dept_hardware',
  'TNR-8500-BLK': 'dept_hardware',
  'TNR-528-HY': 'dept_hardware',
  'INK-5790-XL': 'dept_hardware',
  'KIT-MNT-850': 'dept_hardware',
  'CMP-PRO14-I7': 'dept_hardware',
  'MON-27Q-IPS': 'dept_hardware',
  'PWR-UPS-2200R': 'dept_hardware',
  'PWR-UPS-650D': 'dept_hardware',
  'ACC-DOCK-USBC': 'dept_hardware',
  'LIC-OS-SRV-STD': 'dept_software',
};

const EXTRA_DEPARTMENT_PRODUCTS: Product[] = [
  {
    id: 'prod_ai_workstation',
    sku: 'AI-WS-GPU48',
    name: 'NeuralStation Pro AI Workstation',
    brand: 'Dell',
    manufacturer: 'Dell',
    model: 'Precision 7875 AI',
    variant: '48GB GPU · 128GB ECC RAM · 4TB NVMe',
    category: 'Computers & Laptops',
    productType: 'Hardware',
    lifecycleStatus: 'Active',
    sellingPrice: 8950,
    costPrice: 6600,
    maxDiscountPct: 8,
    warrantyMonths: 36,
    supplierName: 'Enterprise Compute Distribution',
    specsSummary: 'Dedicated on-premise AI training and LLM inference workstation with 48GB VRAM GPU and 128GB ECC memory.',
    localBranchId: 'dept_ai',
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_ai_analytics_suite',
    sku: 'AI-PLT-ENT1Y',
    name: 'Enterprise AI Analytics Suite (Annual)',
    brand: 'DataForge',
    model: 'Enterprise Seat Pack (25 Users)',
    category: 'Software & Licensing',
    productType: 'Software',
    lifecycleStatus: 'Active',
    sellingPrice: 4200,
    costPrice: 2800,
    maxDiscountPct: 10,
    warrantyMonths: 12,
    supplierName: 'DataForge Cloud Partner',
    specsSummary: 'Annual subscription for predictive forecasting, document intelligence, and workflow automation for up to 25 users.',
    localBranchId: 'dept_ai',
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_sw_sec_suite',
    sku: 'SW-EDR-100U',
    name: 'Endpoint Security & EDR Suite (100 Seats)',
    brand: 'FortiGuard',
    model: 'EDR-ENT-100',
    category: 'Software & Licensing',
    productType: 'Software',
    lifecycleStatus: 'Active',
    sellingPrice: 2450,
    costPrice: 1580,
    maxDiscountPct: 12,
    warrantyMonths: 12,
    supplierName: 'Regional Cloud Licensing',
    specsSummary: 'Centralized endpoint detection, automated threat isolation, and compliance reporting for 100 managed devices.',
    localBranchId: 'dept_software',
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_sw_collab_m365',
    sku: 'SW-ERP-CORE',
    name: 'Business ERP & Collaboration License Pack',
    brand: 'CloudCore',
    model: 'ERP-STD-50',
    category: 'Software & Licensing',
    productType: 'Software',
    lifecycleStatus: 'Active',
    sellingPrice: 3100,
    costPrice: 2050,
    maxDiscountPct: 10,
    warrantyMonths: 12,
    supplierName: 'Regional Cloud Licensing',
    specsSummary: '50-user annual licensing bundle covering CRM, invoicing, workflow approvals, and cloud storage.',
    localBranchId: 'dept_software',
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
  {
    id: 'prod_bsd_advisory_pkg',
    sku: 'BSD-STRAT-Q1',
    name: 'Digital Transformation Roadmap Package',
    brand: 'Enterprise Advisory',
    model: 'DT-ROADMAP-90D',
    category: 'Software & Licensing',
    productType: 'Software',
    lifecycleStatus: 'Active',
    sellingPrice: 5800,
    costPrice: 3200,
    maxDiscountPct: 10,
    warrantyMonths: 12,
    supplierName: 'Internal Practice Group',
    specsSummary: '90-day executive discovery, ICT architecture assessment, and multi-year modernization proposal package.',
    localBranchId: 'dept_business_strategy',
    provenance: { ...SYNTHETIC_PRODUCT_PROVENANCE },
    active: true,
  },
];

const EXTRA_DEPARTMENT_INVENTORY: InventoryItem[] = [
  { id: 'inv_ai_ws', productId: 'prod_ai_workstation', sku: 'AI-WS-GPU48', branchId: 'dept_ai', availableQty: 4, committedQty: 1, onOrderQty: 2, leadTimeDays: 18, avgDailyDemand: 0.14, demandStdDev: 0.06, reorderPoint: 3, safetyStock: 1, eoq: 4, daysSinceLastSale: 4, updatedBy: 'synthetic_seed' },
  { id: 'inv_ai_plt', productId: 'prod_ai_analytics_suite', sku: 'AI-PLT-ENT1Y', branchId: 'dept_ai', availableQty: 18, committedQty: 3, onOrderQty: 0, leadTimeDays: 2, avgDailyDemand: 0.35, demandStdDev: 0.12, reorderPoint: 5, safetyStock: 2, eoq: 10, daysSinceLastSale: 2, updatedBy: 'synthetic_seed' },
  { id: 'inv_sw_edr', productId: 'prod_sw_sec_suite', sku: 'SW-EDR-100U', branchId: 'dept_software', availableQty: 25, committedQty: 4, onOrderQty: 0, leadTimeDays: 2, avgDailyDemand: 0.45, demandStdDev: 0.15, reorderPoint: 6, safetyStock: 2, eoq: 12, daysSinceLastSale: 1, updatedBy: 'synthetic_seed' },
  { id: 'inv_sw_erp', productId: 'prod_sw_collab_m365', sku: 'SW-ERP-CORE', branchId: 'dept_software', availableQty: 12, committedQty: 2, onOrderQty: 5, leadTimeDays: 3, avgDailyDemand: 0.3, demandStdDev: 0.1, reorderPoint: 5, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: 'synthetic_seed' },
  { id: 'inv_bsd_pkg', productId: 'prod_bsd_advisory_pkg', sku: 'BSD-STRAT-Q1', branchId: 'dept_business_strategy', availableQty: 10, committedQty: 2, onOrderQty: 0, leadTimeDays: 5, avgDailyDemand: 0.2, demandStdDev: 0.08, reorderPoint: 4, safetyStock: 1, eoq: 6, daysSinceLastSale: 5, updatedBy: 'synthetic_seed' },
];

const EXTRA_DEPARTMENT_CUSTOMERS: Customer[] = [
  { id: 'cust_demo_ai_lab', name: 'Demo East Africa Analytics Hub', segment: 'Corporate Enterprise', city: 'Addis Ababa', branchId: 'dept_ai', contactName: 'Natan Girma', contactEmail: 'ai-ops@demo-analytics.example', contactPhone: '+251-11-555-0210', consentEmail: true, consentSms: false, consentWhatsapp: true, lifetimeValue: 68400, avgOrderValue: 11400, purchaseFrequencyDays: 60, lastPurchaseDate: '2026-11-18', retentionTier: 'High-Value' },
  { id: 'cust_demo_bsd_group', name: 'Demo Meridian Holdings PLC', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'dept_business_strategy', contactName: 'Bethlehem Tadesse', contactEmail: 'strategy@demo-holdings.example', contactPhone: '+251-11-555-0221', consentEmail: true, consentSms: true, consentWhatsapp: false, lifetimeValue: 112000, avgOrderValue: 18600, purchaseFrequencyDays: 75, lastPurchaseDate: '2026-11-22', retentionTier: 'Loyal' },
];

const EXTRA_DEPARTMENT_QUOTATIONS: Quotation[] = [
  {
    id: 'qt_dept_ai_01',
    quoteNumber: 'DEMO-AI-201',
    version: 1,
    customerId: 'cust_demo_ai_lab',
    customerName: 'Demo East Africa Analytics Hub',
    branchId: 'dept_ai',
    status: 'Pending Approval',
    items: [
      { productId: 'prod_ai_workstation', sku: 'AI-WS-GPU48', name: 'NeuralStation Pro AI Workstation', quantity: 2, unitPrice: 8950, lineTotal: 17900 },
      { productId: 'prod_ai_analytics_suite', sku: 'AI-PLT-ENT1Y', name: 'Enterprise AI Analytics Suite (Annual)', quantity: 1, unitPrice: 4200, lineTotal: 4200 },
    ],
    subtotal: 22100,
    discountPct: 5,
    taxAmount: 3149.25,
    deliveryFee: 0,
    totalAmount: 24144.25,
    paymentTerms: 'Net 30 Corporate PO',
    notes: 'AI Solutions pilot deployment proposal.',
    createdByUid: 'synthetic_seed',
  },
  {
    id: 'qt_dept_bsd_01',
    quoteNumber: 'DEMO-BSD-301',
    version: 1,
    customerId: 'cust_demo_bsd_group',
    customerName: 'Demo Meridian Holdings PLC',
    branchId: 'dept_business_strategy',
    status: 'Draft',
    items: [
      { productId: 'prod_bsd_advisory_pkg', sku: 'BSD-STRAT-Q1', name: 'Digital Transformation Roadmap Package', quantity: 1, unitPrice: 5800, lineTotal: 5800 },
    ],
    subtotal: 5800,
    discountPct: 0,
    taxAmount: 870,
    deliveryFee: 0,
    totalAmount: 6670,
    paymentTerms: 'Net 30 Corporate PO',
    notes: 'Strategic modernization proposal draft.',
    createdByUid: 'synthetic_seed',
  },
  {
    id: 'qt_dept_sw_01',
    quoteNumber: 'DEMO-SW-401',
    version: 1,
    customerId: 'cust_demo_health',
    customerName: 'Demo Health Partners',
    branchId: 'dept_software',
    status: 'Sent',
    items: [
      { productId: 'prod_sw_sec_suite', sku: 'SW-EDR-100U', name: 'Endpoint Security & EDR Suite (100 Seats)', quantity: 1, unitPrice: 2450, lineTotal: 2450 },
      { productId: 'prod_sw_collab_m365', sku: 'SW-ERP-CORE', name: 'Business ERP & Collaboration License Pack', quantity: 1, unitPrice: 3100, lineTotal: 3100 },
    ],
    subtotal: 5550,
    discountPct: 0,
    taxAmount: 832.5,
    deliveryFee: 0,
    totalAmount: 6382.5,
    paymentTerms: 'Annual Prepayment',
    notes: 'Software Solutions annual security and ERP licensing renewal.',
    createdByUid: 'synthetic_seed',
  },
];

function resolveProductDepartment(product: Product): string {
  if (product.localBranchId) return normalizeDepartmentId(product.localBranchId);
  const mapped = PRODUCT_DEPARTMENT_BY_SKU[product.sku.trim().toUpperCase()];
  if (mapped) return mapped;
  if (product.category === 'Software & Licensing') return 'dept_software';
  if (product.category === 'Networking Equipment' || product.category === 'Infrastructure Components') return 'dept_ict';
  return 'dept_hardware';
}

export class SyntheticDemoDomainDataSource implements DomainDataSource {
  readonly sourceId = 'amu-synthetic-demo-v1';
  readonly provenance = SYNTHETIC_PROVENANCE;

  async loadDomainDataset(_authContext: AuthContext): Promise<DomainDataset> {
    const taggedProducts = [...SYNTHETIC_PRODUCTS, ...EXTRA_DEPARTMENT_PRODUCTS].map((product) =>
      cloneProduct({
        ...product,
        localBranchId: resolveProductDepartment(product),
      }),
    );
    const taggedInventory = [...SYNTHETIC_INVENTORY, ...EXTRA_DEPARTMENT_INVENTORY].map((i) => ({
      ...i,
      branchId: normalizeDepartmentId(i.branchId),
    }));
    const taggedCustomers = [...SYNTHETIC_CUSTOMERS, ...EXTRA_DEPARTMENT_CUSTOMERS].map((c) => ({
      ...c,
      branchId: normalizeDepartmentId(c.branchId),
    }));
    const taggedQuotations = [...SYNTHETIC_QUOTATIONS, ...EXTRA_DEPARTMENT_QUOTATIONS].map((q) => ({
      ...q,
      branchId: normalizeDepartmentId(q.branchId),
      items: q.items.map((item) => ({ ...item })),
    }));
    const taggedOrders = SYNTHETIC_SALES_ORDERS.map((o) => ({
      ...o,
      branchId: normalizeDepartmentId(o.branchId),
    }));
    const taggedPos = SYNTHETIC_PURCHASE_ORDERS.map((po) => ({
      ...po,
      branchId: normalizeDepartmentId(po.branchId),
    }));
    const taggedAssets = SYNTHETIC_ASSETS.map((a) => ({
      ...a,
      branchId: normalizeDepartmentId(a.branchId),
      compatibleConsumableSkus: a.compatibleConsumableSkus ? [...a.compatibleConsumableSkus] : undefined,
    }));
    const taggedServices = SYNTHETIC_SERVICE_RECORDS.map((s) => ({
      ...s,
      branchId: s.branchId ? normalizeDepartmentId(s.branchId) : DEFAULT_DEPARTMENT_ID,
    }));
    return {
      provenance: { ...this.provenance },
      branches: toBranches(readDepartments()),
      products: taggedProducts,
      inventory: taggedInventory,
      purchaseOrders: taggedPos,
      customers: taggedCustomers,
      quotations: taggedQuotations,
      salesOrders: taggedOrders,
      replenishmentOpportunities: SYNTHETIC_REPLENISHMENTS.map((r) => ({ ...r })),
      assets: taggedAssets,
      serviceRecords: taggedServices,
      knowledgeDocs: PLATFORM_KNOWLEDGE_DOCS.map((k) =>
        cloneKnowledgeDoc({
          ...k,
          allowedBranchIds: k.allowedBranchIds?.length
            ? Array.from(new Set(k.allowedBranchIds.map((id) => normalizeDepartmentId(id))))
            : undefined,
          provenance: k.provenance ?? 'platform-managed',
          status: k.status ?? 'indexed',
          isBuiltIn: true,
        }),
      ),
      integrations: SYNTHETIC_INTEGRATIONS.map((intg) => ({ ...intg })),
    };
  }
}

export function filterProductForPermissions(
  product: Product,
  perms: RolePermissions,
): FilteredProduct {
  const { costPrice, ...publicFields } = product;
  if (product.costUnknown || !perms.viewCostsAndMargins) {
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
  const { unitCost, totalCost, rationale, ...publicFields } = po;
  if (!perms.viewCostsAndMargins) {
    return publicFields;
  }
  return {
    ...publicFields,
    unitCost,
    totalCost,
    rationale,
  };
}

export function filterQuotationForPermissions(
  quotation: Quotation,
  products: Product[],
  perms: RolePermissions,
): FilteredQuotation {
  if (!perms.viewCostsAndMargins) {
    const { notes: _notes, lostReason: _lostReason, ...nonMarginQuote } = quotation;
    return { ...nonMarginQuote, items: quotation.items.map((item) => ({ ...item })) };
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
  const {
    contactName,
    contactEmail,
    contactPhone,
    lifetimeValue,
    avgOrderValue,
    ...nonSensitiveFields
  } = customer;
  return {
    ...nonSensitiveFields,
    ...(perms.viewCustomerPii
      ? {
          contactName,
          contactEmail,
          ...(contactPhone !== undefined ? { contactPhone } : {}),
        }
      : {}),
    ...(perms.viewCostsAndMargins
      ? {
          lifetimeValue,
          ...(avgOrderValue !== undefined ? { avgOrderValue } : {}),
        }
      : {}),
  };
}

export function filterSalesOrderForPermissions(
  order: SalesOrder,
  perms: RolePermissions,
): FilteredSalesOrder {
  const { totalAmount, ...nonFinancialFields } = order;
  return {
    ...nonFinancialFields,
    ...(perms.viewCostsAndMargins ? { totalAmount } : {}),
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
  return {
    ...publicFields,
    ...(!perms.viewCustomerPii ? { customerName: 'Customer PII restricted' } : {}),
    ...(perms.viewCostsAndMargins ? { laborCost, serviceCost } : {}),
  };
}

export function filterAssetForPermissions(
  asset: Asset,
  perms: RolePermissions,
): Asset {
  return {
    ...asset,
    ...(!perms.viewCustomerPii
      ? {
          customerName: 'Customer PII restricted',
          installationLocation: 'Location restricted',
        }
      : {}),
    compatibleConsumableSkus: asset.compatibleConsumableSkus
      ? [...asset.compatibleConsumableSkus]
      : undefined,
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

export function filterDatasetByBranchScope(
  dataset: DomainDataset,
  authContext: AuthContext,
  requestedBranchId?: string,
): DomainDataset {
  const cleanRequested = requestedBranchId?.trim()
    ? normalizeDepartmentId(requestedBranchId.trim())
    : '';
  if (cleanRequested && !isBranchAuthorized(authContext, cleanRequested)) {
    throw new BranchAccessDeniedError(cleanRequested);
  }

  let allowedSet: Set<string> | null = null;
  if (cleanRequested) {
    allowedSet = new Set([cleanRequested]);
  } else if (!authContext.allowAllBranches) {
    allowedSet = new Set(authContext.allowedBranchIds.map((id) => normalizeDepartmentId(id)));
  }

  if (!allowedSet) {
    return {
      ...dataset,
      provenance: { ...dataset.provenance },
      branches: dataset.branches.map((b) => ({ ...b })),
      products: dataset.products.map(cloneProduct),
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
      knowledgeDocs: dataset.knowledgeDocs
        .filter((k) => isDocumentAuthorized(k, authContext, cleanRequested || undefined))
        .map(cloneKnowledgeDoc),
      integrations: dataset.integrations.map((intg) => ({ ...intg })),
    };
  }

  const inAllowed = (id: string | undefined) =>
    Boolean(id && allowedSet!.has(normalizeDepartmentId(id)));

  const scopedCustomers = dataset.customers
    .filter((c) => inAllowed(c.branchId))
    .map((c) => ({ ...c }));
  const scopedAssets = dataset.assets
    .filter((a) => inAllowed(a.branchId))
    .map((a) => ({
      ...a,
      compatibleConsumableSkus: a.compatibleConsumableSkus ? [...a.compatibleConsumableSkus] : undefined,
    }));

  const authorizedCustomerIds = new Set(scopedCustomers.map((c) => c.id));
  const authorizedAssetIds = new Set(scopedAssets.map((a) => a.id));

  return {
    provenance: { ...dataset.provenance },
    branches: dataset.branches.filter((b) => inAllowed(b.id)).map((b) => ({ ...b })),
    products: dataset.products
      .filter((p) => !p.localBranchId || inAllowed(p.localBranchId))
      .map(cloneProduct),
    inventory: dataset.inventory.filter((i) => inAllowed(i.branchId)).map((i) => ({ ...i })),
    purchaseOrders: dataset.purchaseOrders
      .filter((po) => inAllowed(po.branchId))
      .map((po) => ({ ...po })),
    customers: scopedCustomers,
    quotations: dataset.quotations
      .filter((q) => inAllowed(q.branchId))
      .map((q) => ({
        ...q,
        items: q.items.map((item) => ({ ...item })),
      })),
    salesOrders: dataset.salesOrders
      .filter((o) => inAllowed(o.branchId))
      .map((o) => ({ ...o })),
    replenishmentOpportunities: dataset.replenishmentOpportunities
      .filter((r) => authorizedCustomerIds.has(r.customerId))
      .map((r) => ({ ...r })),
    assets: scopedAssets,
    serviceRecords: dataset.serviceRecords
      .filter((s) => {
        if (s.branchId) return inAllowed(s.branchId);
        if (s.assetId && authorizedAssetIds.has(s.assetId)) return true;
        if (s.customerId && authorizedCustomerIds.has(s.customerId)) return true;
        return !s.assetId && !s.customerId && authContext.allowAllBranches;
      })
      .map((s) => ({ ...s })),
    goodsReceipts: (dataset.goodsReceipts ?? [])
      .filter((gr) => inAllowed(gr.branchId))
      .map((gr) => ({
        ...gr,
        ...(gr.receiptLines ? { receiptLines: gr.receiptLines.map((line) => ({ ...line })) } : {}),
      })),
    knowledgeDocs: dataset.knowledgeDocs
      .filter((k) => isDocumentAuthorized(k, authContext, cleanRequested || undefined))
      .map(cloneKnowledgeDoc),
    integrations: dataset.integrations.map((intg) => ({ ...intg })),
  };
}

export function filterWorkspaceDataset(
  dataset: DomainDataset,
  authContext: AuthContext,
): FilteredWorkspacePayload {
  const perms = authContext.permissions;
  const scoped = filterDatasetByBranchScope(dataset, authContext);
  const agentSet = Array.isArray(authContext.allowedAgents)
    ? new Set(authContext.allowedAgents)
    : null;
  const allowProduct = !agentSet || agentSet.has('product');
  const allowSales = !agentSet || agentSet.has('sales');
  const allowCustomer = !agentSet || agentSet.has('customer');
  const allowInventory = !agentSet || agentSet.has('inventory');
  const stockProducts = new Map(scoped.products.map(product => [product.id, product]));
  const allowAssets = !agentSet || agentSet.has('assets');

  return {
    provenance: { ...scoped.provenance },
    viewer: {
      uid: authContext.uid,
      role: authContext.role,
      branchId: authContext.branchId,
      allowedBranchIds: [...authContext.allowedBranchIds],
      allowAllBranches: authContext.allowAllBranches,
      permissions: { ...perms },
      ...(authContext.groupIds ? { groupIds: [...authContext.groupIds] } : {}),
      ...(authContext.groupNames ? { groupNames: [...authContext.groupNames] } : {}),
      ...(authContext.allowedAgents ? { allowedAgents: [...authContext.allowedAgents] } : {}),
    },
    redactions: {
      costsAndMarginsRedacted: !perms.viewCostsAndMargins,
      customerPiiRedacted: !perms.viewCustomerPii,
      customerFinancialsRedacted: !perms.viewCostsAndMargins,
      serviceCostsRedacted: !perms.viewCostsAndMargins,
      integrationEndpointsRedacted: !perms.manageUsersAndIntegrations,
    },
    branches: scoped.branches.map((b) => ({ ...b })),
    products: allowProduct ? scoped.products.map((p) => filterProductForPermissions(p, perms)) : [],
    inventory: allowInventory || allowSales ? scoped.inventory.map(i => {
      const sp = stockProducts.get(i.productId);
      return {
        ...i,
        productName: sp?.name,
        warrantyMonths: sp?.warrantyMonths,
        manufacturerWarrantyMonths: sp?.manufacturerWarrantyMonths ?? sp?.warrantyMonths,
        ...(sp?.companyWarrantyMonths && sp.companyWarrantyMonths > 0
          ? { companyWarrantyMonths: sp.companyWarrantyMonths }
          : {}),
      };
    }) : [],
    purchaseOrders: allowInventory
      ? scoped.purchaseOrders.map((po) => filterPurchaseOrderForPermissions(po, perms))
      : [],
    customers: allowCustomer
      ? scoped.customers.map((c) => filterCustomerForPermissions(c, perms))
      : [],
    quotations: allowSales
      ? scoped.quotations.map((q) => filterQuotationForPermissions(q, scoped.products, perms))
      : [],
    salesOrders: allowSales
      ? scoped.salesOrders.map((o) => filterSalesOrderForPermissions(o, perms))
      : [],
    replenishmentOpportunities: allowCustomer
      ? scoped.replenishmentOpportunities.map((r) => filterReplenishmentForPermissions(r, perms))
      : [],
    assets: allowAssets ? scoped.assets.map((a) => filterAssetForPermissions(a, perms)) : [],
    serviceRecords: allowAssets
      ? scoped.serviceRecords.map((s) => filterServiceRecordForPermissions(s, perms))
      : [],
    goodsReceipts: allowInventory || allowSales
      ? (scoped.goodsReceipts ?? []).map((gr) => ({
          ...gr,
          ...(gr.receiptLines ? { receiptLines: gr.receiptLines.map((line) => ({ ...line })) } : {}),
        }))
      : [],
    knowledgeDocs: scoped.knowledgeDocs
      .filter((k) => isDocumentAuthorized(k, authContext))
      .map(cloneKnowledgeDoc),
    integrations: scoped.integrations.map((intg) => filterIntegrationForPermissions(intg, perms)),
  };
}

export const defaultDomainDataSource: DomainDataSource = new SyntheticDemoDomainDataSource();
