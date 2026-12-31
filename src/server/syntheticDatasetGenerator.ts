import type {
  AmuQuotationDraft,
  Asset,
  Branch,
  Customer,
  CustomerInteractionRecord,
  CustomerSegment,
  EnterpriseRole,
  IntegrationConfig,
  InventoryItem,
  KnowledgeCategory,
  KnowledgeDoc,
  Product,
  ProductCategory,
  PurchaseOrder,
  Quotation,
  ReplenishmentOpportunity,
  RetentionTier,
  SalesOrder,
  SavedOpportunityRecord,
  ServiceRecord,
  SolutionComplianceAssessment,
} from '../types/enterprise.ts';
import { SyntheticDemoDomainDataSource } from './domainDataSource.ts';
import { getAllSyntheticDemoSeedData } from './syntheticDemoSeed.ts';

export interface ProductCategorySeed {
  id: string;
  name: string;
  description: string;
  sortOrder: number;
}

export interface SupplierSeed {
  id: string;
  name: string;
  country: string;
  city: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  leadTimeDays: number;
  currency: string;
  status: 'Active' | 'Standby' | 'Inactive';
  notes: string;
}

export interface SupplierProductSeed {
  id: string;
  supplierId: string;
  productId: string;
  supplierSku: string;
  unitCost: number;
  currency: string;
  leadTimeDays: number;
  minOrderQty: number;
  isPreferred: boolean;
}

export interface CustomerContactSeed {
  id: string;
  customerId: string;
  fullName: string;
  jobTitle: string;
  department: string;
  email: string;
  phone: string;
  isPrimary: boolean;
  decisionRole: string;
  consentEmail: boolean;
  consentSms: boolean;
  consentWhatsapp: boolean;
  notes: string;
}

export interface FollowUpActivitySeed {
  id: string;
  title: string;
  activityType:
    | 'call'
    | 'email'
    | 'meeting'
    | 'site-survey'
    | 'quote-review'
    | 'compliance-check'
    | 'renewal-check'
    | 'tender-submission';
  status: 'planned' | 'in-progress' | 'completed' | 'overdue' | 'cancelled';
  priority: 'High' | 'Medium' | 'Low';
  dueDate: string;
  branchId: string;
  customerId?: string;
  contactId?: string;
  intakeId?: string;
  opportunityId?: string;
  ownerUid: string;
  ownerName: string;
  notes: string;
}

export interface RfpRequirementSeed {
  id: string;
  referenceCode: string;
  title: string;
  category: string;
  requirementText: string;
  mandatory: boolean;
  status: 'pending-review' | 'approved' | 'edited' | 'rejected';
  customerId?: string;
  intakeId?: string;
  opportunityId?: string;
  branchId: string;
  sourceDocumentId?: string;
  sourcePage?: number;
  extractedItems: Array<{ code: string; spec: string; mandatory: boolean }>;
}

export interface SolutionDesignSeed {
  id: string;
  title: string;
  summary: string;
  customerId?: string;
  intakeId?: string;
  opportunityId?: string;
  branchId: string;
  compatibilityStatus: string;
  compatibilitySummary: string;
  totalEstimatedValue: number;
  currency: string;
  status: 'Draft' | 'Under Review' | 'Approved' | 'Converted to Quote' | 'Archived';
  ownerUid: string;
  lines: Array<{
    id: string;
    productId: string;
    sku: string;
    productName: string;
    quantity: number;
    lineRole: 'primary' | 'accessory' | 'consumable' | 'power' | 'infrastructure' | 'software' | 'service';
    unitPrice: number;
    notes?: string;
  }>;
}

export interface FullSyntheticDataset {
  branches: Branch[];
  productCategories: ProductCategorySeed[];
  suppliers: SupplierSeed[];
  products: Product[];
  supplierProducts: SupplierProductSeed[];
  inventory: InventoryItem[];
  customers: Customer[];
  contacts: CustomerContactSeed[];
  intakes: ReturnType<typeof getAllSyntheticDemoSeedData>['intakes'];
  interactions: CustomerInteractionRecord[];
  opportunities: SavedOpportunityRecord[];
  followUpActivities: FollowUpActivitySeed[];
  rfpRequirements: RfpRequirementSeed[];
  solutionDesigns: SolutionDesignSeed[];
  complianceAssessments: SolutionComplianceAssessment[];
  quotationDrafts: AmuQuotationDraft[];
  assets: Asset[];
  serviceRecords: ServiceRecord[];
  purchaseOrders: PurchaseOrder[];
  quotationsReference: Quotation[];
  salesOrders: SalesOrder[];
  replenishments: ReplenishmentOpportunity[];
  integrations: IntegrationConfig[];
  knowledgeDocs: KnowledgeDoc[];
}

export const TARGET_SEED_COUNTS = {
  branches: 3,
  productCategories: 12,
  suppliers: 15,
  products: 150,
  supplierProducts: 100,
  inventory: 150,
  customers: 60,
  contacts: 100,
  opportunities: 40,
  interactions: 200,
  rfpRequirements: 25,
  solutionDesigns: 20,
  complianceAssessments: 15,
  quotationDrafts: 30,
  followUpActivities: 100,
  assets: 40,
  knowledgeDocs: 30,
} as const;

const pad = (n: number, len = 3) => String(n).padStart(len, '0');
const pick = <T,>(arr: readonly T[], i: number): T => arr[i % arr.length];

function isoDateOffset(baseIso: string, offsetDays: number): string {
  const d = new Date(baseIso);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function isoDateTimeOffset(baseIso: string, offsetDays: number): string {
  const d = new Date(baseIso);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString();
}

const BASE_DATE = '2026-12-20T09:00:00.000Z';

const CATEGORIES: ProductCategorySeed[] = [
  { id: 'cat_mfp', name: 'Multifunction Printer', description: 'Departmental and workgroup A3/A4 multifunction printers (demo)', sortOrder: 1 },
  { id: 'cat_office_prt', name: 'Office Printer', description: 'Desktop and small-office business printers (demo)', sortOrder: 2 },
  { id: 'cat_scanner', name: 'Scanner', description: 'High-speed ADF and document capture scanners (demo)', sortOrder: 3 },
  { id: 'cat_toner', name: 'Toner Cartridge', description: 'OEM black and color laser toner cartridges (demo)', sortOrder: 4 },
  { id: 'cat_ink', name: 'Ink & Supplies', description: 'Business pigment ink packs and print supplies (demo)', sortOrder: 5 },
  { id: 'cat_maint', name: 'Maintenance Kit', description: 'Fuser, roller, and preventive maintenance kits (demo)', sortOrder: 6 },
  { id: 'cat_compute', name: 'Computers & Laptops', description: 'Enterprise notebooks, desktops, and workstations (demo)', sortOrder: 7 },
  { id: 'cat_servers', name: 'Servers & Storage', description: 'Rack/tower servers, NAS, and SAN storage systems (demo)', sortOrder: 8 },
  { id: 'cat_network', name: 'Networking Equipment', description: 'Managed switches, Wi-Fi 6 APs, routers, and firewalls (demo)', sortOrder: 9 },
  { id: 'cat_monitors', name: 'Monitors & Displays', description: 'Commercial IPS monitors and conference displays (demo)', sortOrder: 10 },
  { id: 'cat_ups', name: 'Power Protection & UPS', description: 'Rack and desktop UPS systems and power protection (demo)', sortOrder: 11 },
  { id: 'cat_infra', name: 'Infrastructure Components', description: 'Server cabinets, cabling, software licenses, and accessories (demo)', sortOrder: 12 },
];

const SUPPLIERS: SupplierSeed[] = [
  { id: 'sup_001', name: 'Canon MEA Distribution (Demo)', country: 'UAE', city: 'Dubai', contactName: 'Karim Al-Mansoor (Demo)', contactEmail: 'orders@demo-canon-mea.example', contactPhone: '+971-4-555-0101', leadTimeDays: 14, currency: 'ETB', status: 'Active', notes: 'Primary synthetic imaging & MFP distributor.' },
  { id: 'sup_002', name: 'HP Enterprise Supply (Demo)', country: 'UAE', city: 'Dubai', contactName: 'Lina Haddad (Demo)', contactEmail: 'channel@demo-hp-mea.example', contactPhone: '+971-4-555-0102', leadTimeDays: 12, currency: 'ETB', status: 'Active', notes: 'Workgroup printers and genuine toner supply (demo).' },
  { id: 'sup_003', name: 'Epson East Africa (Demo)', country: 'Kenya', city: 'Nairobi', contactName: 'David Kamau (Demo)', contactEmail: 'sales@demo-epson-ea.example', contactPhone: '+254-20-555-0103', leadTimeDays: 10, currency: 'ETB', status: 'Active', notes: 'Inkjet business printers & pigment supplies (demo).' },
  { id: 'sup_004', name: 'PFU Imaging Partners (Demo)', country: 'Germany', city: 'Munich', contactName: 'Stefan Weber (Demo)', contactEmail: 'partners@demo-pfu.example', contactPhone: '+49-89-555-0104', leadTimeDays: 18, currency: 'ETB', status: 'Active', notes: 'High-speed KYC and archival scanners (demo).' },
  { id: 'sup_005', name: 'Dell Commercial MEA (Demo)', country: 'UAE', city: 'Dubai', contactName: 'Omar Farooq (Demo)', contactEmail: 'b2b@demo-dell-mea.example', contactPhone: '+971-4-555-0105', leadTimeDays: 16, currency: 'ETB', status: 'Active', notes: 'Laptops, docks, and commercial monitors (demo).' },
  { id: 'sup_006', name: 'HPE Enterprise Distribution (Demo)', country: 'South Africa', city: 'Johannesburg', contactName: 'Thabo Mokoena (Demo)', contactEmail: 'enterprise@demo-hpe-sa.example', contactPhone: '+27-11-555-0106', leadTimeDays: 21, currency: 'ETB', status: 'Active', notes: 'Rack servers, RAID storage, and warranties (demo).' },
  { id: 'sup_007', name: 'Synology MEA Partners (Demo)', country: 'UAE', city: 'Sharjah', contactName: 'Rami Saleh (Demo)', contactEmail: 'nas@demo-synology.example', contactPhone: '+971-6-555-0107', leadTimeDays: 14, currency: 'ETB', status: 'Active', notes: 'RackStation and DiskStation backup appliances (demo).' },
  { id: 'sup_008', name: 'Cisco East Africa Distribution (Demo)', country: 'Kenya', city: 'Nairobi', contactName: 'Grace Wanjiku (Demo)', contactEmail: 'net@demo-cisco-ea.example', contactPhone: '+254-20-555-0108', leadTimeDays: 15, currency: 'ETB', status: 'Active', notes: 'Switching, SFP+ optics, and DAC cabling (demo).' },
  { id: 'sup_009', name: 'Network Distribution MEA (Demo)', country: 'UAE', city: 'Dubai', contactName: 'Tariq Hassan (Demo)', contactEmail: 'wifi@demo-netdist.example', contactPhone: '+971-4-555-0109', leadTimeDays: 10, currency: 'ETB', status: 'Active', notes: 'Wireless access points and structured cabling (demo).' },
  { id: 'sup_010', name: 'APC Power Partners (Demo)', country: 'South Africa', city: 'Cape Town', contactName: 'Pieter Botha (Demo)', contactEmail: 'power@demo-apc-sa.example', contactPhone: '+27-21-555-0110', leadTimeDays: 14, currency: 'ETB', status: 'Active', notes: 'Online rack UPS, desktop UPS, and 42U cabinets (demo).' },
  { id: 'sup_011', name: 'Cloud & Licensing MEA (Demo)', country: 'Ethiopia', city: 'Addis Ababa', contactName: 'Biniam Teshome (Demo)', contactEmail: 'licensing@demo-cloud-et.example', contactPhone: '+251-11-555-0111', leadTimeDays: 3, currency: 'ETB', status: 'Active', notes: 'Electronic software licensing ESD packs (demo).' },
  { id: 'sup_012', name: 'Abyssinia Tech Imports (Demo)', country: 'Ethiopia', city: 'Addis Ababa', contactName: 'Mesfin Girma (Demo)', contactEmail: 'supply@demo-abyssinia-tech.example', contactPhone: '+251-11-555-0112', leadTimeDays: 7, currency: 'ETB', status: 'Active', notes: 'Local Addis staging stock & accessories (demo).' },
  { id: 'sup_013', name: 'Red Sea ICT Logistics (Demo)', country: 'Djibouti', city: 'Djibouti City', contactName: 'Hassan Ismail (Demo)', contactEmail: 'freight@demo-redsea-ict.example', contactPhone: '+253-21-555-0113', leadTimeDays: 19, currency: 'ETB', status: 'Active', notes: 'Consolidated regional rack/UPS shipments (demo).' },
  { id: 'sup_014', name: 'Vertiv Thermal & Power EA (Demo)', country: 'Kenya', city: 'Nairobi', contactName: 'Anne Otieno (Demo)', contactEmail: 'edge@demo-vertiv-ea.example', contactPhone: '+254-20-555-0114', leadTimeDays: 18, currency: 'ETB', status: 'Active', notes: 'Edge UPS and lithium battery solutions (demo).' },
  { id: 'sup_015', name: 'FortiSecure Regional Partners (Demo)', country: 'UAE', city: 'Dubai', contactName: 'Nadia Khalil (Demo)', contactEmail: 'sec@demo-forti-mea.example', contactPhone: '+971-4-555-0115', leadTimeDays: 12, currency: 'ETB', status: 'Standby', notes: 'NGFW appliances and security subscriptions (demo).' },
];

const CUSTOMER_ORGS: Array<{ name: string; segment: CustomerSegment; city: string; branchId: string }> = [
  { name: 'Addis Rift Valley University (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Hawassa Digital Polytechnic (Demo)', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Adama Science & Trade College (Demo)', segment: 'Education & Healthcare', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Abyssinia Cooperative Bank (Demo)', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Zemen Commercial Microfinance (Demo)', segment: 'Banking & Finance', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Rift Valley Insurance SC (Demo)', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Sheger General Hospital (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Lakeview Diagnostic Center (Demo)', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Ethiopian Innovation Commission (Demo)', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Oromia Regional Digital Bureau (Demo)', segment: 'Government & NGO', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Sidama Civic Registry Office (Demo)', segment: 'Government & NGO', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Blue Nile Relief Foundation (Demo)', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Kality Freight & Customs PLC (Demo)', segment: 'Corporate Enterprise', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Mojo Dry Port Logistics (Demo)', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Bole Skyline Hospitality (Demo)', segment: 'Corporate Enterprise', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Tabor Industrial Agro-Park (Demo)', segment: 'Corporate Enterprise', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Selam Textile Mills SC (Demo)', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Entoto Engineering Consultants (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Unity Legal Associates (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Wondo Coffee Exporters (Demo)', segment: 'SME', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Koka Packaging Solutions (Demo)', segment: 'SME', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Mekelle Highlands Institute (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Awash Credit Union (Demo)', segment: 'Banking & Finance', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Nile Capital Leasing (Demo)', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Yeka Community Clinic (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Dilla Research Campus (Demo)', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Green Corridor NGO Network (Demo)', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Central Transport Authority (Demo)', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Nazareth Water Utility (Demo)', segment: 'Government & NGO', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Lake Abaya Eco-Energy (Demo)', segment: 'Corporate Enterprise', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Menelik Medical Labs (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Horizon Insurance Brokers (Demo)', segment: 'Banking & Finance', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Saris Steel & Fabrication (Demo)', segment: 'Corporate Enterprise', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Bishoftu Poultry Enterprises (Demo)', segment: 'SME', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Ziway Vineyard Cooperative (Demo)', segment: 'SME', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Gullele Audit & Tax LLP (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Piassa Publishing House (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Arsi Grain Processors (Demo)', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Chamo Fisheries Union (Demo)', segment: 'SME', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Kazanchis Venture Advisory (Demo)', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Debre Zeit Aviation School (Demo)', segment: 'Education & Healthcare', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Gerji Dental Center (Demo)', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Shashemene Transit Co (Demo)', segment: 'Corporate Enterprise', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Bole Medhanialem Pharmacy Chain (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Kality Solar Microgrids (Demo)', segment: 'Corporate Enterprise', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Yirgalem Coffee Mill (Demo)', segment: 'SME', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Gelan Plastics Industry (Demo)', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Lemi Kura Urban Planning Office (Demo)', segment: 'Government & NGO', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Afar Pastoral Development NGO (Demo)', segment: 'Government & NGO', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Sodo Teacher Training College (Demo)', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa' },
  { name: 'Addis Creative Architects (Demo)', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Finfine Micro-Insurance (Demo)', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq' },
  { name: 'Oromia Coffee Growers Bank (Demo)', segment: 'Banking & Finance', city: 'Adama', branchId: 'branch_adama' },
  { name: 'Hawassa Industrial Printing (Demo)', segment: 'SME', city: 'Hawassa', branchId: 'branch_hawassa' },
];

const FIRST_NAMES = [
  'Abebe', 'Tigist', 'Dawit', 'Selamawit', 'Yohannes', 'Meron', 'Solomon', 'Bethelhem',
  'Kebede', 'Hanna', 'Tewodros', 'Liya', 'Mulugeta', 'Sara', 'Getachew', 'Eden',
  'Fikru', 'Rediet', 'Biruk', 'Mahlet', 'Elias', 'Ruth', 'Natnael', 'Rahel',
];
const LAST_NAMES = [
  'Bekele', 'Tadesse', 'Alemu', 'Girma', 'Tesfaye', 'Hailu', 'Kassahun', 'Mekonnen',
  'Desta', 'Gebre', 'Worku', 'Assefa', 'Lemma', 'Fekadu', 'Negash', 'Tefera',
];
const JOB_TITLES = [
  'IT Director', 'Procurement Manager', 'Operations Head', 'Finance Officer',
  'Systems Administrator', 'Campus ICT Lead', 'Branch Manager', 'Supply Chain Officer',
];
const DEPARTMENTS = ['IT & Infrastructure', 'Procurement', 'Finance', 'Operations', 'Administration'];
const DECISION_ROLES = ['Decision Maker', 'Technical Evaluator', 'Budget Owner', 'Influencer', 'Stakeholder'];
const RETENTION_TIERS: RetentionTier[] = ['High-Value', 'Loyal', 'At-Risk', 'Inactive'];

const BRANDS_BY_CATEGORY: Array<{
  category: ProductCategory;
  categoryId: string;
  productType: Product['productType'];
  brand: string;
  modelPrefix: string;
  nameBase: string;
  skuPrefix: string;
  priceEtb: number;
  costEtb: number;
  supplierIdx: number;
}> = [
  { category: 'Multifunction Printer', categoryId: 'cat_mfp', productType: 'Hardware', brand: 'Canon', modelPrefix: 'iR-ADV', nameBase: 'Departmental A3 MFP', skuPrefix: 'MFP-CN', priceEtb: 285000, costEtb: 215000, supplierIdx: 0 },
  { category: 'Office Printer', categoryId: 'cat_office_prt', productType: 'Hardware', brand: 'HP', modelPrefix: 'LJ-M', nameBase: 'Workgroup Laser Printer', skuPrefix: 'PRT-HP', priceEtb: 68000, costEtb: 49500, supplierIdx: 1 },
  { category: 'Scanner', categoryId: 'cat_scanner', productType: 'Hardware', brand: 'Fujitsu', modelPrefix: 'FI-', nameBase: 'High-Speed ADF Scanner', skuPrefix: 'SCN-FJ', priceEtb: 92000, costEtb: 68500, supplierIdx: 3 },
  { category: 'Toner Cartridge', categoryId: 'cat_toner', productType: 'Consumable', brand: 'HP', modelPrefix: 'CF-HY', nameBase: 'OEM High-Yield Toner', skuPrefix: 'TNR-OEM', priceEtb: 14500, costEtb: 9800, supplierIdx: 1 },
  { category: 'Ink & Supplies', categoryId: 'cat_ink', productType: 'Consumable', brand: 'Epson', modelPrefix: 'T94-XL', nameBase: 'Pigment Ink Pack XL', skuPrefix: 'INK-EP', priceEtb: 8900, costEtb: 5900, supplierIdx: 2 },
  { category: 'Maintenance Kit', categoryId: 'cat_maint', productType: 'Consumable', brand: 'Canon', modelPrefix: 'MK-', nameBase: 'Preventive Maintenance Kit', skuPrefix: 'KIT-CN', priceEtb: 34000, costEtb: 22500, supplierIdx: 0 },
  { category: 'Computers & Laptops', categoryId: 'cat_compute', productType: 'Hardware', brand: 'Dell', modelPrefix: 'LAT-', nameBase: 'Enterprise Business Laptop', skuPrefix: 'LAP-DL', priceEtb: 142000, costEtb: 109000, supplierIdx: 4 },
  { category: 'Servers & Storage', categoryId: 'cat_servers', productType: 'Hardware', brand: 'HPE', modelPrefix: 'DL-G11', nameBase: 'Rack Server / Storage Node', skuPrefix: 'SRV-HP', priceEtb: 690000, costEtb: 540000, supplierIdx: 5 },
  { category: 'Networking Equipment', categoryId: 'cat_network', productType: 'Infrastructure', brand: 'Cisco', modelPrefix: 'C1300-', nameBase: 'Managed PoE+ Switch / AP', skuPrefix: 'NET-CS', priceEtb: 165000, costEtb: 124000, supplierIdx: 7 },
  { category: 'Monitors & Displays', categoryId: 'cat_monitors', productType: 'Hardware', brand: 'Dell', modelPrefix: 'U27-', nameBase: 'Commercial IPS Display', skuPrefix: 'MON-DL', priceEtb: 49500, costEtb: 36800, supplierIdx: 4 },
  { category: 'Power Protection & UPS', categoryId: 'cat_ups', productType: 'Infrastructure', brand: 'APC', modelPrefix: 'SRT-', nameBase: 'Online Rack / Tower UPS', skuPrefix: 'UPS-AP', priceEtb: 185000, costEtb: 139000, supplierIdx: 9 },
  { category: 'Infrastructure Components', categoryId: 'cat_infra', productType: 'Accessory', brand: 'Vertiv', modelPrefix: 'INF-', nameBase: 'Rack / Cabling / Mount Kit', skuPrefix: 'INF-VT', priceEtb: 28000, costEtb: 19500, supplierIdx: 13 },
];

export async function generateFullSyntheticDataset(): Promise<FullSyntheticDataset> {
  const baseLoader = new SyntheticDemoDomainDataSource();
  const dummyAuth = {
    uid: 'synthetic_seed',
    email: 'demo-seed@amu.example',
    emailVerified: true,
    displayName: 'Synthetic Seed',
    role: 'System Administrator' as EnterpriseRole,
    branchId: 'branch_addis_hq',
    allowedBranchIds: ['branch_addis_hq', 'branch_adama', 'branch_hawassa'],
    allowAllBranches: true,
    active: true,
    permissions: {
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
  };
  const base = await baseLoader.loadDomainDataset(dummyAuth);
  const workflowSeed = getAllSyntheticDemoSeedData();

  // 1. Branches (3)
  const branches = base.branches;

  // 2. Product categories (12)
  const productCategories = CATEGORIES;

  // 3. Suppliers (15)
  const suppliers = SUPPLIERS;

  // 4. Products (150: 18 existing core demo SKUs + 132 generated ETB catalog SKUs)
  const products: Product[] = [...base.products];
  for (let i = products.length + 1; i <= TARGET_SEED_COUNTS.products; i++) {
    const template = pick(BRANDS_BY_CATEGORY, i - 1);
    const tierFactor = 0.8 + ((i * 13) % 9) * 0.12;
    const sellingPrice = Math.round((template.priceEtb * tierFactor) / 50) * 50;
    const costPrice = Math.round((template.costEtb * tierFactor) / 50) * 50;
    const supplier = suppliers[template.supplierIdx % suppliers.length];
    const id = `prod_syn_${pad(i)}`;
    const sku = `${template.skuPrefix}-${pad(i)}`;
    products.push({
      id,
      sku,
      name: `${template.brand} ${template.nameBase} Series ${i} (Demo)`,
      brand: template.brand,
      manufacturer: template.brand,
      model: `${template.modelPrefix}${100 + i} (Demo)`,
      variant: i % 2 === 0 ? 'Enterprise Spec' : 'Standard Spec',
      category: template.category,
      subcategory: `${template.category} — Demo Tier`,
      productType: template.productType,
      lifecycleStatus: i % 23 === 0 ? 'End of Sale' : 'Active',
      sellingPrice,
      costPrice,
      maxDiscountPct: 10,
      warrantyMonths: template.productType === 'Consumable' ? 12 : i % 3 === 0 ? 36 : 24,
      yieldPages: template.productType === 'Consumable' ? 8000 + (i % 5) * 3500 : undefined,
      monthlyDutyCycle:
        template.category === 'Multifunction Printer' || template.category === 'Office Printer'
          ? 10000 + (i % 6) * 5000
          : undefined,
      duplex: template.category.includes('Printer') || template.category === 'Scanner' ? true : undefined,
      networked: template.productType !== 'Consumable',
      supplierName: supplier.name,
      specsSummary: `Synthetic demo ICT catalog item (${template.category}) priced in ETB for demonstration only. Not official ALTA pricing or stock.`,
      compatibleSkus:
        template.productType === 'Hardware'
          ? [products[i % 8].sku]
          : [products[(i + 2) % 6].sku],
      specifications: {
        formFactor: template.category === 'Servers & Storage' ? '2U Rackmount' : template.category === 'Networking Equipment' ? '1U Rackmount' : 'Commercial Unit',
        voltage: template.productType === 'Consumable' ? undefined : '230V AC / 50Hz',
        powerRequirementWatts: template.productType === 'Hardware' ? 65 + (i % 8) * 110 : undefined,
        rackUnits: template.category === 'Servers & Storage' ? 2 : template.category === 'Networking Equipment' ? 1 : undefined,
        supportedStandards: ['Demo ISO/IEEE Spec'],
      },
      provenance: {
        source: 'synthetic-demo',
        isSynthetic: true,
        authoritativeForBusinessOps: false,
        label: 'Synthetic Demo Catalog (ETB — Not Official ALTA Data)',
      },
      active: true,
    });
  }

  // 5. Supplier-product relationships (100)
  const supplierProducts: SupplierProductSeed[] = [];
  for (let i = 0; i < TARGET_SEED_COUNTS.supplierProducts; i++) {
    const prod = products[i % products.length];
    const sup = suppliers[(i + Math.floor(i / 15)) % suppliers.length];
    supplierProducts.push({
      id: `sp_syn_${pad(i + 1)}`,
      supplierId: sup.id,
      productId: prod.id,
      supplierSku: `SUP-${sup.id.slice(-3)}-${prod.sku}`,
      unitCost: prod.costPrice,
      currency: 'ETB',
      leadTimeDays: sup.leadTimeDays + (i % 5),
      minOrderQty: prod.productType === 'Consumable' ? 10 : 1,
      isPreferred: i % 3 !== 2,
    });
  }

  // 6. Inventory records (150 — unique product_id + branch_id pairs)
  const inventory: InventoryItem[] = [...base.inventory];
  const usedPairs = new Set(inventory.map((item) => `${item.productId}|${item.branchId}`));
  let invCounter = inventory.length + 1;
  for (let i = 0; i < products.length && inventory.length < TARGET_SEED_COUNTS.inventory; i++) {
    const prod = products[i];
    const branch = branches[i % branches.length];
    const key = `${prod.id}|${branch.id}`;
    if (usedPairs.has(key)) continue;
    usedPairs.add(key);
    const availableQty = 3 + ((i * 7) % 45);
    const committedQty = (i * 3) % Math.max(1, Math.floor(availableQty / 2));
    const onOrderQty = i % 4 === 0 ? 5 + (i % 15) : 0;
    const avgDailyDemand = Number((0.15 + (i % 10) * 0.22).toFixed(2));
    inventory.push({
      id: `inv_syn_${pad(invCounter++)}`,
      productId: prod.id,
      sku: prod.sku,
      branchId: branch.id,
      availableQty,
      committedQty,
      onOrderQty,
      leadTimeDays: 7 + (i % 14),
      avgDailyDemand,
      demandStdDev: Number((avgDailyDemand * 0.3).toFixed(2)),
      reorderPoint: Math.max(3, Math.round(avgDailyDemand * 12)),
      safetyStock: Math.max(1, Math.round(avgDailyDemand * 4)),
      eoq: Math.max(4, Math.round(avgDailyDemand * 24)),
      daysSinceLastSale: 1 + (i % 40),
      updatedBy: 'synthetic_seed',
    });
  }
  // If any slots remain (due to skipped duplicates), fill from alternate branches
  for (let b = 0; b < branches.length && inventory.length < TARGET_SEED_COUNTS.inventory; b++) {
    for (let i = 0; i < products.length && inventory.length < TARGET_SEED_COUNTS.inventory; i++) {
      const prod = products[i];
      const branch = branches[b];
      const key = `${prod.id}|${branch.id}`;
      if (usedPairs.has(key)) continue;
      usedPairs.add(key);
      inventory.push({
        id: `inv_syn_${pad(invCounter++)}`,
        productId: prod.id,
        sku: prod.sku,
        branchId: branch.id,
        availableQty: 6 + ((i + b) % 25),
        committedQty: (i + b) % 4,
        onOrderQty: i % 5 === 0 ? 8 : 0,
        leadTimeDays: 10 + (b * 2),
        avgDailyDemand: 0.4,
        demandStdDev: 0.15,
        reorderPoint: 8,
        safetyStock: 2,
        eoq: 12,
        daysSinceLastSale: 2 + (i % 20),
        updatedBy: 'synthetic_seed',
      });
    }
  }

  // 7. Customers (60: 6 core demo + 54 fictional Ethiopian organizations)
  const customers: Customer[] = [...base.customers];
  for (let i = 0; i < CUSTOMER_ORGS.length && customers.length < TARGET_SEED_COUNTS.customers; i++) {
    const org = CUSTOMER_ORGS[i];
    const fn = pick(FIRST_NAMES, i * 3);
    const ln = pick(LAST_NAMES, i * 5);
    const idx = customers.length + 1;
    const ltv = 180000 + ((i * 73000) % 4800000);
    customers.push({
      id: `cust_syn_${pad(idx)}`,
      name: org.name,
      segment: org.segment,
      city: org.city,
      branchId: org.branchId,
      contactName: `${fn} ${ln} (Demo)`,
      contactEmail: `contact${pad(idx)}@demo-${org.segment.toLowerCase().replace(/[^a-z]/g, '')}.example`,
      contactPhone: `+251-${org.city === 'Addis Ababa' ? '11' : org.city === 'Adama' ? '22' : '46'}-555-${pad(1000 + idx, 4)}`,
      consentEmail: true,
      consentSms: i % 2 === 0,
      consentWhatsapp: i % 3 !== 0,
      lifetimeValue: ltv,
      avgOrderValue: Math.round(ltv / (6 + (i % 10))),
      purchaseFrequencyDays: 30 + (i % 5) * 15,
      lastPurchaseDate: isoDateOffset(BASE_DATE, -(5 + (i * 4) % 90)),
      retentionTier: pick(RETENTION_TIERS, i),
    });
  }

  // 8. Contacts (100 linked to the 60 customers)
  const contacts: CustomerContactSeed[] = [];
  for (let i = 0; i < customers.length; i++) {
    const c = customers[i];
    contacts.push({
      id: `cnt_syn_${pad(contacts.length + 1)}`,
      customerId: c.id,
      fullName: c.contactName,
      jobTitle: pick(JOB_TITLES, i),
      department: pick(DEPARTMENTS, i),
      email: c.contactEmail,
      phone: c.contactPhone || `+251-11-555-${pad(2000 + i, 4)}`,
      isPrimary: true,
      decisionRole: 'Decision Maker',
      consentEmail: c.consentEmail,
      consentSms: c.consentSms,
      consentWhatsapp: c.consentWhatsapp,
      notes: 'Primary synthetic demo contact.',
    });
  }
  for (let i = 0; contacts.length < TARGET_SEED_COUNTS.contacts; i++) {
    const c = customers[i % customers.length];
    const fn = pick(FIRST_NAMES, i + 7);
    const ln = pick(LAST_NAMES, i + 3);
    const num = contacts.length + 1;
    contacts.push({
      id: `cnt_syn_${pad(num)}`,
      customerId: c.id,
      fullName: `${fn} ${ln} (Demo)`,
      jobTitle: pick(JOB_TITLES, i + 2),
      department: pick(DEPARTMENTS, i + 1),
      email: `${fn.toLowerCase()}.${ln.toLowerCase()}.${num}@demo-contact.example`,
      phone: `+251-91-555-${pad(3000 + num, 4)}`,
      isPrimary: false,
      decisionRole: pick(DECISION_ROLES, i + 1),
      consentEmail: true,
      consentSms: i % 3 === 0,
      consentWhatsapp: true,
      notes: 'Secondary synthetic stakeholder contact.',
    });
  }

  // 9. Opportunities (40: 2 core saved + 38 interconnected demo opportunities)
  const oppStatuses: SavedOpportunityRecord['internalStatus'][] = [
    'New',
    'Under Evaluation',
    'Potential Fit',
    'Preparing Response',
    'Won',
    'Lost',
  ];
  const oppPriorities: SavedOpportunityRecord['priority'][] = ['High', 'Medium', 'Low'];
  const ethiopianTenderPortals = [
    'https://www.egp.gov.et/',
    'https://tender.2merkato.com/',
    'https://afrotender.com/',
    'https://www.ethiopiatenders.com/',
  ];
  const opportunities: SavedOpportunityRecord[] = [...workflowSeed.savedOpportunities];
  for (let i = opportunities.length + 1; i <= TARGET_SEED_COUNTS.opportunities; i++) {
    const c = customers[i % customers.length];
    const p1 = products[i % 18];
    const p2 = products[(i + 5) % products.length];
    const oppType = i % 3 === 0 ? 'Public Tender' : i % 2 === 0 ? 'RFP' : 'RFQ';
    const portalUrl = ethiopianTenderPortals[i % ethiopianTenderPortals.length];
    opportunities.push({
      id: `saved_opp_syn_${pad(i)}`,
      sourceId: 'demo-fixtures',
      sourceName: 'Demonstration Fixtures',
      sourceType: c.segment === 'Government & NGO' ? 'government-tender' : 'institutional-procurement',
      discoveryMode: 'demo-fixture',
      isDemoFixture: true,
      sourceUrl: portalUrl,
      originalLink: portalUrl,
      referenceNumber: `SYN-OPP-2026-${pad(i)}`,
      title: `Demo: ${c.name.replace(' (Demo)', '')} — ${p1.category} & ICT Modernization`,
      procuringOrganization: c.name,
      country: 'Ethiopia',
      region: c.city,
      category: p1.category,
      opportunityType: oppType,
      publicationDate: isoDateOffset(BASE_DATE, -(20 + (i % 25))),
      deadline: isoDateOffset(BASE_DATE, 10 + (i % 45)),
      description: `Synthetic demo ${oppType} for ${c.name} covering ${p1.name} (${p1.sku}) and ${p2.name} (${p2.sku}) with local support and warranty.`,
      extractedRequirements: [
        `Supply & install ${p1.category} meeting ${p1.sku} baseline specification`,
        `Include compatible consumables/accessories (${p2.sku})`,
        'Minimum 24-month warranty and local branch SLA response',
        'Prices quoted in ETB (synthetic demo values only)',
      ],
      relevantProductMatches: [
        {
          productId: p1.id,
          sku: p1.sku,
          productName: p1.name,
          category: p1.category,
          fitLevel: i % 4 === 0 ? 'Partial' : 'Strong',
          matchBasis: `Synthetic demo match on category ${p1.category} and branch coverage.`,
          catalogSource: 'synthetic-demo',
        },
        {
          productId: p2.id,
          sku: p2.sku,
          productName: p2.name,
          category: p2.category,
          fitLevel: 'Strong',
          matchBasis: `Complementary ICT hardware/supply match for ${c.segment}.`,
          catalogSource: 'synthetic-demo',
        },
      ],
      assignedOwnerName: `Demo Account Lead ${((i % 4) + 1)}`,
      priority: pick(oppPriorities, i),
      internalStatus: pick(oppStatuses, i),
      followUpDate: isoDateOffset(BASE_DATE, 3 + (i % 21)),
      followUpNotes: 'Synthetic demo pipeline follow-up note.',
      branchId: c.branchId,
      createdByUid: 'synthetic_seed',
      createdByEmail: 'demo-sales@amu.example',
      createdAt: isoDateTimeOffset(BASE_DATE, -(15 + (i % 20))),
      updatedAt: isoDateTimeOffset(BASE_DATE, -(i % 10)),
      isInternalTrackingOnly: true,
    });
  }

  // 10. Customer interactions (200: 3 core + 197 interconnected interactions)
  const interactionTypes: CustomerInteractionRecord['type'][] = [
    'conversation',
    'meeting-note',
    'requirement',
    'preference',
    'follow-up',
    'ai-summary',
  ];
  const interactions: CustomerInteractionRecord[] = [...workflowSeed.interactions];
  for (let i = interactions.length + 1; i <= TARGET_SEED_COUNTS.interactions; i++) {
    const c = customers[i % customers.length];
    const type = pick(interactionTypes, i);
    interactions.push({
      id: `int_syn_${pad(i)}`,
      branchId: c.branchId,
      targetType: 'customer',
      customerId: c.id,
      type,
      title: `${type.replace('-', ' ').toUpperCase()} — ${c.name.replace(' (Demo)', '')} (#${i})`,
      content: `Synthetic demo interaction with ${c.contactName} regarding ${c.segment} ICT requirements, branch delivery schedule (${c.city}), and ETB budget planning.`,
      followUpDueDate: i % 3 === 0 ? isoDateOffset(BASE_DATE, 2 + (i % 30)) : undefined,
      followUpCompleted: i % 4 === 0,
      tags: ['demo', c.segment.toLowerCase().split(' ')[0], type],
      source: i % 7 === 0 ? 'amu-ai-advisory' : 'amu-user',
      createdByUid: 'synthetic_seed',
      createdByEmail: 'demo-sales@amu.example',
      createdAt: isoDateTimeOffset(BASE_DATE, -(i % 90)),
      updatedAt: isoDateTimeOffset(BASE_DATE, -(i % 30)),
    });
  }

  // 11. Follow-up activities (100 linked to customers, contacts, opportunities)
  const actTypes: FollowUpActivitySeed['activityType'][] = [
    'call',
    'email',
    'meeting',
    'site-survey',
    'quote-review',
    'compliance-check',
    'renewal-check',
    'tender-submission',
  ];
  const actStatuses: FollowUpActivitySeed['status'][] = ['planned', 'in-progress', 'completed', 'overdue'];
  const followUpActivities: FollowUpActivitySeed[] = [];
  for (let i = 1; i <= TARGET_SEED_COUNTS.followUpActivities; i++) {
    const c = customers[i % customers.length];
    const cnt = contacts[i % contacts.length];
    const opp = opportunities[i % opportunities.length];
    const status = pick(actStatuses, i);
    followUpActivities.push({
      id: `act_syn_${pad(i)}`,
      title: `Demo ${pick(actTypes, i)} for ${c.name.replace(' (Demo)', '')}`,
      activityType: pick(actTypes, i),
      status,
      priority: pick(oppPriorities, i),
      dueDate: isoDateOffset(BASE_DATE, status === 'overdue' ? -(1 + (i % 10)) : 1 + (i % 35)),
      branchId: c.branchId,
      customerId: c.id,
      contactId: cnt.id,
      opportunityId: opp.id,
      ownerUid: 'synthetic_seed',
      ownerName: `Demo Sales Rep ${(i % 5) + 1}`,
      notes: `Synthetic follow-up activity linked to ${opp.referenceNumber || opp.id}.`,
    });
  }

  // 12. Knowledge documents (30: 2 platform + 5 demo + 23 rich synthetic ICT/RFP docs)
  const knowledgeDocs: KnowledgeDoc[] = [
    ...base.knowledgeDocs,
    ...workflowSeed.knowledgeDocs,
  ];
  const docTopics: Array<{
    title: string;
    category: KnowledgeCategory;
    group: 'product-docs' | 'commercial-resources' | 'customer-requirements';
    mfg?: string;
    sku?: string;
    body: string;
  }> = [
    {
      title: 'University Campus Core Switching & Wi-Fi 6 RFP (Synthetic Demo)',
      category: 'Customer RFP',
      group: 'customer-requirements',
      sku: 'NET-SW24-POE',
      body: 'SYNTHETIC DEMO RFP — Addis Rift Valley University (Demo).\nRequirements: 12x managed 24-port PoE+ switches (370W budget, 4x 10G SFP+ uplinks), 36x Wi-Fi 6 ceiling APs, 2x 42U server cabinets, 2x 2200VA online rack UPS units, and 36-month local Addis Ababa SLA.\nAll prices in ETB are demonstration estimates only.',
    },
    {
      title: 'ProLiant Rack Server 2U G11 Architecture Guide (Synthetic Demo)',
      category: 'Installation Guide',
      group: 'product-docs',
      mfg: 'HPE',
      sku: 'SRV-DL380-G11',
      body: 'SYNTHETIC DEMO GUIDE — SRV-DL380-G11 2U rackmount dual-socket server.\nPower: Dual redundant 800W PSU (230V AC / 50Hz).\nNetworking: 2x 10GbE RJ45, dedicated iLO management port.\nRack requirement: 2U contiguous space inside EIA-310-E 19-inch cabinet (INF-RACK-42U).',
    },
    {
      title: 'RackStation 8-Bay Storage NAS Sizing Brief (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Synology',
      sku: 'NAS-RS1221-8B',
      body: 'SYNTHETIC DEMO DATASHEET — NAS-RS1221-8B.\nForm factor: 2U shallow rackmount, 8x 3.5"/2.5" SATA/SAS bays.\nPower: 320W rated PSU at 230V AC / 50Hz. Interfaces: 4x 1GbE RJ45, 1x optional 10GbE SFP+.\nRecommended backup target for university registrar and banking branch archives.',
    },
    {
      title: 'Enterprise Wi-Fi 6 Access Point Deployment SOP (Synthetic Demo)',
      category: 'Service SOP',
      group: 'product-docs',
      mfg: 'Ubiquiti',
      sku: 'NET-AP6-PRO',
      body: 'SYNTHETIC DEMO SOP — NET-AP6-PRO (IEEE 802.11ax, WPA3).\nPower: Requires 18W via IEEE 802.3at PoE+ switch (NET-SW24-POE) or dedicated injector.\nCoverage guidance: 1 AP per 150–200 sqm open office; up to 300 concurrent clients.',
    },
    {
      title: 'Latitude 14 Business Laptop i7 Datasheet (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Dell',
      sku: 'CMP-PRO14-I7',
      body: 'SYNTHETIC DEMO DATASHEET — CMP-PRO14-I7.\nDisplay: 14" FHD IPS. CPU: Core i7. RAM: 16GB. Storage: 512GB NVMe.\nPorts: 2x Thunderbolt 4 USB-C, 2x USB-A 3.2, 1x HDMI 2.0, 1x 1GbE RJ45. 65W USB-PD adapter.\nCompatible dock: ACC-DOCK-USBC. Compatible display: MON-27Q-IPS.',
    },
    {
      title: 'Universal USB-C / Thunderbolt Dock Technical Note (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Dell',
      sku: 'ACC-DOCK-USBC',
      body: 'SYNTHETIC DEMO NOTE — ACC-DOCK-USBC.\nOutputs: 1x HDMI 2.0, 2x DisplayPort 1.4, 1x 1GbE RJ45, 3x USB-A 3.2.\nPower delivery: 90W USB-PD upstream charging. Dual QHD/4K support via DP MST.',
    },
    {
      title: 'UltraSharp 27 QHD IPS Monitor Spec Sheet (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Dell',
      sku: 'MON-27Q-IPS',
      body: 'SYNTHETIC DEMO SPEC — MON-27Q-IPS.\nResolution: 2560x1440 QHD @ 120Hz. Inputs: HDMI 2.0, DisplayPort 1.4, USB-C upstream.\nMount: VESA 100x100. Power draw: 45W rated, 230V AC / 50Hz.',
    },
    {
      title: 'Back-UPS 650VA Desktop Protection Guide (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'APC',
      sku: 'PWR-UPS-650D',
      body: 'SYNTHETIC DEMO GUIDE — PWR-UPS-650D.\nTopology: Line interactive with AVR. Capacity: 650VA / 390W.\nSuitable for desktop printers (PRT-3100-DESK), monitors, and teller workstations. Not for rack servers.',
    },
    {
      title: 'DocuScan 900 High-Speed ADF KYC Guide (Synthetic Demo)',
      category: 'Product Manual',
      group: 'product-docs',
      mfg: 'Fujitsu',
      sku: 'SCN-900-ADF',
      body: 'SYNTHETIC DEMO MANUAL — SCN-900-ADF.\nSpeed: 70 ppm / 140 ipm duplex sheet-fed ADF. 100-sheet hopper. Duty: 10,000 pages/day.\nDrivers: TWAIN & ISIS over USB 3.2 or 1GbE RJ45.',
    },
    {
      title: '42U Perforated Server Cabinet Spec Sheet (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'APC',
      sku: 'INF-RACK-42U',
      body: 'SYNTHETIC DEMO SPEC — INF-RACK-42U.\nDimensions: 42U 600x1000mm EIA-310-E 19-inch enclosure. Static load: 800kg.\nPerforated front/rear doors for rack airflow; cable management rings included.',
    },
    {
      title: '10G SFP+ Passive Twinax DAC Cable Brief (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Cisco',
      sku: 'CBL-DAC-SFP10G',
      body: 'SYNTHETIC DEMO BRIEF — CBL-DAC-SFP10G.\nLength: 2m passive copper Twinax. Bandwidth: 10 Gbps full-duplex (SFF-8431 SFP+).\nUse for in-rack switch-to-NAS or switch-to-switch uplinks; verify longer runs require fiber.',
    },
    {
      title: 'Server OS Standard 16-Core Licensing Summary (Synthetic Demo)',
      category: 'Sales Playbook',
      group: 'commercial-resources',
      mfg: 'Microsoft',
      sku: 'LIC-OS-SRV-STD',
      body: 'SYNTHETIC DEMO SUMMARY — LIC-OS-SRV-STD.\nCovers 16 physical cores and 2 OSE VMs. Electronic delivery (ESD). Client Access Licenses (CALs) quoted separately.',
    },
    {
      title: 'Ethiopia ETB Commercial Quotation Terms Policy (Synthetic Demo)',
      category: 'Pricing Policy',
      group: 'commercial-resources',
      body: 'SYNTHETIC DEMO POLICY — All demo quotation drafts use ETB for illustration only. Prices do NOT represent official ALTA price lists, FX rates, or Odoo 18 tax calculations. Standard illustrative VAT is 15%. Discounts > 5% require Sales Manager review.',
    },
    {
      title: 'Preventive Maintenance & Fuser Kit Replacement SOP (Synthetic Demo)',
      category: 'Service SOP',
      group: 'product-docs',
      mfg: 'Canon',
      sku: 'KIT-MNT-850',
      body: 'SYNTHETIC DEMO SOP — Replace KIT-MNT-850 fuser and pickup rollers every 150,000 pages on MFP-8500-PRO. Escalate error E000-0001 thermal fatigue tickets after 3 out-of-warranty visits for refresh evaluation.',
    },
    {
      title: 'Hardware Refresh Advisory Playbook (Synthetic Demo)',
      category: 'Sales Playbook',
      group: 'commercial-resources',
      body: 'SYNTHETIC DEMO PLAYBOOK — Recommend refresh assessments when installed assets exceed 5 years in service, warranty is expired, or service calls exceed 3 tickets in 12 months.',
    },
    {
      title: 'Hospital Imaging & Secure Print Requirements (Synthetic Demo)',
      category: 'Customer RFQ',
      group: 'customer-requirements',
      sku: 'MFP-8500-PRO',
      body: 'SYNTHETIC DEMO RFQ — Sheger General Hospital (Demo).\nRequires badge/PIN release departmental MFPs, low-noise desk printers for wards, and annual preventive maintenance agreements in Addis Ababa.',
    },
    {
      title: 'Regional Bank Branch Disaster Recovery Rack RFP (Synthetic Demo)',
      category: 'Customer RFP',
      group: 'customer-requirements',
      sku: 'PWR-UPS-2200R',
      body: 'SYNTHETIC DEMO RFP — Abyssinia Cooperative Bank (Demo).\nBranch DR closet: 1x 2U rack server, 1x 8-bay NAS, 1x 24-port PoE+ switch, 1x 2200VA online rack UPS, 42U cabinet, and 10G DAC interconnects.',
    },
    {
      title: 'Troubleshooting Guide: PoE+ Budget & AP Boot Loops (Synthetic Demo)',
      category: 'Troubleshooting Guide',
      group: 'product-docs',
      mfg: 'Cisco',
      sku: 'NET-SW24-POE',
      body: 'SYNTHETIC DEMO GUIDE — Verify IEEE 802.3at class allocation against the 370W switch PoE budget before connecting high-density Wi-Fi 6 APs. Keep 15% headroom for surge draw.',
    },
    {
      title: 'OfficeJet Pro 3100 Business Ink Spec Sheet (Synthetic Demo)',
      category: 'Product Datasheet',
      group: 'product-docs',
      mfg: 'Epson',
      sku: 'PRT-3100-DESK',
      body: 'SYNTHETIC DEMO SPEC — PRT-3100-DESK.\n24 ppm business ink duplex, 35W low power draw, compatible with INK-5790-XL (5,000 pages) and PWR-UPS-650D desktop UPS.',
    },
    {
      title: 'Demo Compliance Matrix Review Checklist (Synthetic Demo)',
      category: 'Service SOP',
      group: 'commercial-resources',
      body: 'SYNTHETIC DEMO CHECKLIST — Mandatory human review steps before moving a solution to Quotation Draft: (1) confirm missing specs, (2) verify starter toner/accessories, (3) validate power/rack headroom, (4) verify ETB demo disclaimers.',
    },
    {
      title: 'Technical Certificate Sample — Electrical Safety IEC 62040 (Synthetic Demo)',
      category: 'Technical Certificate',
      group: 'product-docs',
      mfg: 'APC',
      sku: 'PWR-UPS-2200R',
      body: 'SYNTHETIC DEMO CERTIFICATE — Placeholder compliance summary noting double-conversion online UPS systems must be verified against IEC 62040 and local 230V / 50Hz grid requirements.',
    },
    {
      title: 'Ministry Document Digitization & Archival RFQ (Synthetic Demo)',
      category: 'Customer Requirements',
      group: 'customer-requirements',
      sku: 'SCN-900-ADF',
      body: 'SYNTHETIC DEMO REQUIREMENTS — Ethiopian Innovation Commission (Demo).\nDigitization project needing 10x high-speed ADF scanners, 2x 8-bay NAS storage nodes, and workstation monitors for QA review.',
    },
    {
      title: 'Product Catalogue Overview — Synthetic Demo 2026',
      category: 'Product Catalogue',
      group: 'product-docs',
      body: 'SYNTHETIC DEMO CATALOGUE — Summarizes 150 fictional/demonstration ICT SKUs across 12 categories: Printers, Scanners, Consumables, Laptops, Servers, Networking, Monitors, UPS, and Infrastructure. Not official ALTA inventory.',
    },
  ];

  for (let i = 0; i < docTopics.length && knowledgeDocs.length < TARGET_SEED_COUNTS.knowledgeDocs; i++) {
    const t = docTopics[i];
    knowledgeDocs.push({
      id: `kb_demo_syn_${pad(i + 1)}`,
      title: t.title,
      category: t.category,
      resourceGroup: t.group,
      manufacturer: t.mfg,
      productSku: t.sku,
      linkedSkus: t.sku ? [t.sku] : undefined,
      sourceFilename: `synthetic-demo-doc-${pad(i + 1)}.txt`,
      provenance: 'platform-managed',
      status: 'indexed',
      isBuiltIn: false,
      uploadedByUid: 'synthetic_demo_seed',
      contentText: t.body,
    });
  }

  // 13. RFP / Requirements records (25)
  const rfpRequirements: RfpRequirementSeed[] = [];
  for (let i = 1; i <= TARGET_SEED_COUNTS.rfpRequirements; i++) {
    const c = customers[i % customers.length];
    const opp = opportunities[i % opportunities.length];
    const kb = knowledgeDocs.filter((d) => d.resourceGroup === 'customer-requirements')[
      i % Math.max(1, knowledgeDocs.filter((d) => d.resourceGroup === 'customer-requirements').length)
    ];
    rfpRequirements.push({
      id: `rfp_syn_${pad(i)}`,
      referenceCode: `RFP-2026-${pad(i)}`,
      title: `${c.name.replace(' (Demo)', '')} — Technical Requirement Set #${i}`,
      category: pick(['hardware', 'connectivity', 'power', 'accessories', 'warranty'], i),
      requirementText: `Synthetic demo RFP requirement linked to ${opp.referenceNumber || opp.id}: supply, install, and support ICT equipment in ${c.city} with ETB budget estimate and verified datasheets.`,
      mandatory: i % 4 !== 0,
      status: pick(['pending-review', 'approved', 'edited'] as const, i),
      customerId: c.id,
      opportunityId: opp.id,
      branchId: c.branchId,
      sourceDocumentId: kb?.id,
      sourcePage: 1,
      extractedItems: [
        { code: `REQ-${pad(i)}-A`, spec: '230V AC / 50Hz local electrical compatibility', mandatory: true },
        { code: `REQ-${pad(i)}-B`, spec: 'Minimum 24-month hardware warranty & local SLA', mandatory: true },
      ],
    });
  }

  // 14. Solution designs + product lines (20)
  const solutionDesigns: SolutionDesignSeed[] = [];
  for (let i = 1; i <= TARGET_SEED_COUNTS.solutionDesigns; i++) {
    const c = customers[i % customers.length];
    const opp = opportunities[i % opportunities.length];
    const pPrimary = products[i % 14];
    const pComp = products[(i + 4) % 18];
    const pPower = products[14 + (i % 2)]; // UPS
    const qtyPrimary = 1 + (i % 5);
    const lines: SolutionDesignSeed['lines'] = [
      {
        id: `sol_line_${pad(i)}_1`,
        productId: pPrimary.id,
        sku: pPrimary.sku,
        productName: pPrimary.name,
        quantity: qtyPrimary,
        lineRole: 'primary',
        unitPrice: pPrimary.sellingPrice,
      },
      {
        id: `sol_line_${pad(i)}_2`,
        productId: pComp.id,
        sku: pComp.sku,
        productName: pComp.name,
        quantity: qtyPrimary * 2,
        lineRole: pComp.productType === 'Consumable' ? 'consumable' : 'accessory',
        unitPrice: pComp.sellingPrice,
      },
      {
        id: `sol_line_${pad(i)}_3`,
        productId: pPower.id,
        sku: pPower.sku,
        productName: pPower.name,
        quantity: 1,
        lineRole: 'power',
        unitPrice: pPower.sellingPrice,
      },
    ];
    const totalEstimatedValue = lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0);
    solutionDesigns.push({
      id: `sol_syn_${pad(i)}`,
      title: `${c.name.replace(' (Demo)', '')} — Solution Architecture #${i}`,
      summary: `Synthetic demo solution combining ${pPrimary.name}, ${pComp.name}, and ${pPower.name} for ${c.city}.`,
      customerId: c.id,
      opportunityId: opp.id,
      branchId: c.branchId,
      compatibilityStatus: i % 4 === 0 ? 'Requires Clarification' : 'Compatible (Demo Check)',
      compatibilitySummary: 'Deterministic power, mounting, and accessory check complete (synthetic demo data).',
      totalEstimatedValue,
      currency: 'ETB',
      status: pick(['Draft', 'Under Review', 'Approved', 'Converted to Quote'] as const, i),
      ownerUid: 'synthetic_seed',
      lines,
    });
  }

  // 15. Compliance assessments (15: 1 core + 14 linked to solutions)
  const complianceAssessments: SolutionComplianceAssessment[] = [
    ...workflowSeed.complianceAssessments,
  ];
  for (let i = complianceAssessments.length + 1; i <= TARGET_SEED_COUNTS.complianceAssessments; i++) {
    const sol = solutionDesigns[i % solutionDesigns.length];
    const c = customers.find((x) => x.id === sol.customerId) ?? customers[i % customers.length];
    const overallStatus = pick(
      ['Compliant', 'Partially compliant', 'Requires clarification'] as const,
      i,
    );
    complianceAssessments.push({
      id: `cmp_demo_syn_${pad(i)}`,
      solutionId: sol.id,
      solutionTitle: sol.title,
      customerName: c.name,
      linkedCustomerId: c.id,
      linkedOpportunityRef: opportunities[i % opportunities.length].referenceNumber,
      branchId: sol.branchId,
      productIds: sol.lines.map((l) => l.productId),
      productSkus: sol.lines.map((l) => l.sku),
      overallStatus,
      summary: `Synthetic demo compliance review for ${sol.title}. Status: ${overallStatus}. Verify official OEM datasheets before any real bid.`,
      compatibilitySummary: sol.compatibilitySummary,
      missingComponents: overallStatus === 'Compliant' ? [] : ['Official OEM datasheet power curve verification (demo)'],
      recommendedActions: ['Review line quantities and confirm local branch lead times before drafting quote.'],
      matrixRows: sol.lines.map((l, rIdx) => ({
        id: `row_syn_${pad(i)}_${rIdx + 1}`,
        requirementId: `req_syn_${pad(i)}_${rIdx + 1}`,
        requirementCode: `REQ-${pad(i)}-${rIdx + 1}`,
        requirementTitle: `Compliance check for ${l.sku}`,
        requirementText: `Verify ${l.productName} satisfies stated demo requirement quantity ${l.quantity}.`,
        mandatory: true,
        overallStatus: rIdx === 0 ? 'Compliant' : overallStatus,
        level: rIdx === 0 ? 'individual' : 'solution-level',
        matchedProductIds: [l.productId],
        matchedSkus: [l.sku],
        individualEvaluations: [],
        explanation: 'Synthetic demonstration compliance evaluation.',
      })),
      reviewStatus: pick(['pending-review', 'approved', 'changes-requested'] as const, i),
      evaluatedAt: isoDateTimeOffset(BASE_DATE, -(i % 14)),
      updatedAt: isoDateTimeOffset(BASE_DATE, -(i % 7)),
    });
  }

  // 16. AMU Quotation drafts (30: 2 core + 28 interconnected drafts in ETB)
  const quotationDrafts: AmuQuotationDraft[] = [...workflowSeed.quotationDrafts];
  for (let i = quotationDrafts.length + 1; i <= TARGET_SEED_COUNTS.quotationDrafts; i++) {
    const sol = solutionDesigns[i % solutionDesigns.length];
    const c = customers.find((x) => x.id === sol.customerId) ?? customers[i % customers.length];
    const pStart = 18 + (i % 60);
    const p1 = products[pStart % products.length];
    const p2 = products[(pStart + 3) % products.length];
    const q1 = 1 + (i % 4);
    const q2 = 2 + (i % 6);
    const lines = [
      {
        id: `line_syn_${pad(i)}_1`,
        productId: p1.id,
        sku: p1.sku,
        productName: p1.name,
        quantity: q1,
        unitPrice: p1.sellingPrice,
        lineTotal: p1.sellingPrice * q1,
        priceProvenance: 'synthetic-demo' as const,
        stockStatus: 'Healthy',
        netAvailable: 5 + (i % 12),
        unitCost: p1.costPrice,
      },
      {
        id: `line_syn_${pad(i)}_2`,
        productId: p2.id,
        sku: p2.sku,
        productName: p2.name,
        quantity: q2,
        unitPrice: p2.sellingPrice,
        lineTotal: p2.sellingPrice * q2,
        priceProvenance: 'synthetic-demo' as const,
        stockStatus: 'Healthy',
        netAvailable: 8 + (i % 15),
        unitCost: p2.costPrice,
      },
    ];
    const subtotal = lines.reduce((s, l) => s + (l.lineTotal ?? 0), 0);
    const discountPct = i % 5 === 0 ? 5 : i % 3 === 0 ? 3 : 0;
    const discountAmount = Math.round(subtotal * (discountPct / 100) * 100) / 100;
    const estimatedTaxAmount = Math.round((subtotal - discountAmount) * 0.15 * 100) / 100;
    const deliveryFee = i % 2 === 0 ? 2500 : 0;
    const estimatedTotal = Math.round((subtotal - discountAmount + estimatedTaxAmount + deliveryFee) * 100) / 100;
    const totalCost = lines.reduce((s, l) => s + (l.unitCost ?? 0) * l.quantity, 0);
    const grossProfit = Math.round((subtotal - discountAmount - totalCost) * 100) / 100;
    const marginPct = subtotal - discountAmount > 0 ? Math.round((grossProfit / (subtotal - discountAmount)) * 1000) / 10 : 0;

    quotationDrafts.push({
      id: `draft_syn_${pad(i)}`,
      draftNumber: `AMU-DRF-${pad(60 + i, 3)}`, // 063..090 range, avoids colliding with 091/092 or seq 101+
      title: `${c.name.replace(' (Demo)', '')} — ${p1.category} Proposal (ETB Demo)`,
      branchId: c.branchId,
      customerSource: 'synthetic-customer',
      customerId: c.id,
      customerName: c.name,
      status: i % 3 === 0 ? 'Pending Review' : 'AMU Advisory Draft',
      officialOdooQuoteId: null,
      officialOdooQuoteRef: null,
      currency: 'ETB',
      provenanceLabel: 'Synthetic Demo Draft (ETB) — Not an Official Odoo Quotation',
      isSynthetic: true,
      paymentTerms: i % 2 === 0 ? 'Net 30 Corporate PO (Demo)' : '50% Advance / 50% Delivery (Demo)',
      discountPct,
      deliveryFee,
      subtotal,
      discountAmount,
      estimatedTaxAmount,
      estimatedTotal,
      pricingComplete: true,
      unavailablePriceCount: 0,
      taxNote: 'Synthetic demo estimate in ETB (15% illustrative VAT). Not official ALTA pricing; Odoo handoff disabled.',
      estimatedMarginPct: marginPct,
      estimatedGrossProfit: grossProfit,
      requirementsSnapshot: `Linked to ${sol.title}. Synthetic ETB commercial demonstration draft.`,
      compatibilitySummary: sol.compatibilitySummary,
      notes: 'Odoo handoff is intentionally disabled in synthetic-demo mode.',
      lines,
      handoffConfirmed: false,
      ownerUid: 'synthetic_seed',
      createdByEmail: 'demo-sales@amu.example',
      createdAt: isoDateTimeOffset(BASE_DATE, -(i % 25)),
      updatedAt: isoDateTimeOffset(BASE_DATE, -(i % 10)),
    });
  }

  // 17. Installed-base assets (40: 4 core + 36 generated) & service records (25+)
  const assets: Asset[] = [...base.assets];
  for (let i = assets.length + 1; i <= TARGET_SEED_COUNTS.assets; i++) {
    const c = customers[i % customers.length];
    const prod = products[i % 18];
    const installYear = 2021 + (i % 5);
    const installDate = `${installYear}-${String((i % 12) + 1).padStart(2, '0')}-15`;
    const expiryYear = installYear + Math.max(1, Math.round(prod.warrantyMonths / 12));
    assets.push({
      id: `ast_syn_${pad(i)}`,
      assetTag: `DEMO-AST-${pad(1100 + i, 4)}`,
      serialNumber: `SN-SYN-${pad(i)}-${prod.brand.slice(0, 2).toUpperCase()}`,
      productId: prod.id,
      sku: prod.sku,
      brand: prod.brand,
      model: prod.model,
      customerId: c.id,
      customerName: c.name,
      branchId: c.branchId,
      installationLocation: `${c.city} Main Site — Floor ${(i % 4) + 1}`,
      installationDate: installDate,
      warrantyStart: installDate,
      warrantyExpiry: `${expiryYear}-${String((i % 12) + 1).padStart(2, '0')}-15`,
      status: pick(['Active', 'Active', 'Service Required', 'Pending Refresh'] as const, i),
      assignedTechnician: pick(['Abebe Kebede', 'Fikru Lemma', 'Dawit Tesfaye', 'Selamawit Bekele'], i),
      monthlyPageVolume: prod.category.includes('Printer') ? 4500 + (i % 8) * 2000 : undefined,
      compatibleConsumableSkus: prod.compatibleSkus,
      createdByUid: 'synthetic_seed',
    });
  }

  const serviceRecords: ServiceRecord[] = [...base.serviceRecords];
  for (let i = serviceRecords.length + 1; i <= 24; i++) {
    const asset = assets[i % assets.length];
    serviceRecords.push({
      id: `srv_syn_${pad(i)}`,
      assetId: asset.id,
      serialNumber: asset.serialNumber,
      customerId: asset.customerId,
      customerName: asset.customerName,
      branchId: asset.branchId,
      faultDescription: pick(
        [
          'Scheduled preventive maintenance check (demo)',
          'Network port flapping / firmware update needed (demo)',
          'UPS battery calibration alert (demo)',
          'Paper feed roller cleaning & calibration (demo)',
        ],
        i,
      ),
      diagnosis: 'Synthetic demo diagnostic note.',
      partsReplaced: i % 3 === 0 ? 'Preventive roller kit (demo)' : 'None',
      laborCost: 2500 + (i % 4) * 800,
      serviceCost: 4200 + (i % 5) * 1500,
      warrantyClaimStatus: i % 2 === 0 ? 'Covered Under Warranty' : 'Out of Warranty',
      technicianName: asset.assignedTechnician || 'Fikru Lemma',
      serviceDate: isoDateOffset(BASE_DATE, -(i * 5)),
      nextMaintenanceDate: isoDateOffset(BASE_DATE, 30 + (i * 3)),
      resolutionStatus: pick(['Resolved', 'In Progress', 'Open'] as const, i),
      createdByUid: 'synthetic_seed',
    });
  }

  return {
    branches,
    productCategories,
    suppliers,
    products,
    supplierProducts,
    inventory,
    customers,
    contacts,
    intakes: workflowSeed.intakes,
    interactions,
    opportunities,
    followUpActivities,
    rfpRequirements,
    solutionDesigns,
    complianceAssessments,
    quotationDrafts,
    assets,
    serviceRecords,
    purchaseOrders: base.purchaseOrders,
    quotationsReference: base.quotations,
    salesOrders: base.salesOrders,
    replenishments: base.replenishmentOpportunities,
    integrations: base.integrations,
    knowledgeDocs,
  };
}
