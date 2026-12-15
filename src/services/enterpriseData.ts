import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  EnterpriseRole,
  type AiConversation,
  type AiMessage,
  type Asset,
  type AuditLog,
  type Branch,
  type Customer,
  type IntegrationConfig,
  type InventoryItem,
  type KnowledgeDoc,
  type Product,
  type PurchaseOrder,
  type Quotation,
  type ReplenishmentOpportunity,
  type SalesOrder,
  type ServiceRecord,
  type UserProfile,
} from '../types/enterprise.ts';

export interface WorkspaceDataset {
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
  auditLogs: AuditLog[];
  users: UserProfile[];
}

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string,
): Promise<UserProfile> {
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const isBootstrapAdmin = email.toLowerCase() === 'gwegayhu@gmail.com';
    const profile: UserProfile = {
      uid,
      email,
      displayName: displayName || email.split('@')[0],
      role: isBootstrapAdmin ? EnterpriseRole.SYSTEM_ADMIN : EnterpriseRole.AUDITOR,
      branchId: 'branch_addis_hq',
      active: true,
    };
    await setDoc(ref, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function writeAuditLog(params: {
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorUid: user.uid,
      actorEmail: user.email || 'unknown@enterprise.local',
      actorRole: params.actorRole,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      summary: params.summary.slice(0, 390),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('Audit log write skipped:', error);
  }
}

async function safeGetCollection<T>(colName: string, maxRows = 100): Promise<T[]> {
  try {
    const q = query(collection(db, colName), limit(maxRows));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as T);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colName);
  }
}

export async function loadWorkspaceDataset(role: EnterpriseRole): Promise<WorkspaceDataset> {
  const [
    branches,
    products,
    inventory,
    purchaseOrders,
    customers,
    quotations,
    salesOrders,
    replenishmentOpportunities,
    assets,
    serviceRecords,
    knowledgeDocs,
    integrations,
  ] = await Promise.all([
    safeGetCollection<Branch>('branches', 30),
    safeGetCollection<Product>('products', 100),
    safeGetCollection<InventoryItem>('inventory', 150),
    safeGetCollection<PurchaseOrder>('purchaseOrders', 100),
    safeGetCollection<Customer>('customers', 100),
    safeGetCollection<Quotation>('quotations', 100),
    safeGetCollection<SalesOrder>('salesOrders', 200),
    safeGetCollection<ReplenishmentOpportunity>('replenishmentOpportunities', 100),
    safeGetCollection<Asset>('assets', 100),
    safeGetCollection<ServiceRecord>('serviceRecords', 120),
    safeGetCollection<KnowledgeDoc>('knowledgeDocs', 50),
    safeGetCollection<IntegrationConfig>('integrations', 30),
  ]);

  let auditLogs: AuditLog[] = [];
  if (
    [
      EnterpriseRole.SYSTEM_ADMIN,
      EnterpriseRole.EXECUTIVE,
      EnterpriseRole.FINANCE_OFFICER,
      EnterpriseRole.AUDITOR,
    ].includes(role)
  ) {
    try {
      auditLogs = await safeGetCollection<AuditLog>('auditLogs', 80);
    } catch {
      auditLogs = [];
    }
  }

  let users: UserProfile[] = [];
  if (role === EnterpriseRole.SYSTEM_ADMIN) {
    try {
      users = await safeGetCollection<UserProfile>('users', 50);
    } catch {
      users = [];
    }
  }

  return {
    branches,
    products,
    inventory,
    purchaseOrders,
    customers,
    quotations,
    salesOrders,
    replenishmentOpportunities,
    assets,
    serviceRecords,
    knowledgeDocs,
    integrations,
    auditLogs,
    users,
  };
}

export async function saveDocumentWithTimestamps(
  colName: string,
  id: string,
  data: Record<string, unknown>,
  isNew: boolean,
): Promise<void> {
  try {
    const ref = doc(db, colName, id);
    if (isNew) {
      await setDoc(ref, {
        ...data,
        id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...data,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, `${colName}/${id}`);
  }
}

export async function saveImmutableDoc(
  colName: string,
  id: string,
  data: Record<string, unknown>,
): Promise<void> {
  try {
    await setDoc(doc(db, colName, id), {
      ...data,
      id,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${colName}/${id}`);
  }
}

export async function loadUserConversations(uid: string): Promise<AiConversation[]> {
  try {
    const q = query(collection(db, 'aiConversations'), where('ownerUid', '==', uid), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AiConversation);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'aiConversations');
  }
}

export async function loadConversationMessages(convId: string, uid: string): Promise<AiMessage[]> {
  try {
    const q = query(
      collection(db, 'aiConversations', convId, 'messages'),
      where('ownerUid', '==', uid),
      limit(60),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AiMessage);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `aiConversations/${convId}/messages`);
  }
}

export async function appendAiConversationMessage(params: {
  convId: string;
  title: string;
  moduleContext: string;
  message: Omit<AiMessage, 'id' | 'ownerUid'>;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user) return;
  const convRef = doc(db, 'aiConversations', params.convId);
  try {
    const convSnap = await getDoc(convRef);
    if (!convSnap.exists()) {
      await setDoc(convRef, {
        id: params.convId,
        ownerUid: user.uid,
        title: params.title.slice(0, 150),
        moduleContext: params.moduleContext,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(convRef, {
        ownerUid: user.uid,
        title: params.title.slice(0, 150),
        moduleContext: params.moduleContext,
        updatedAt: serverTimestamp(),
      });
    }

    const msgId = makeId('msg');
    await setDoc(doc(db, 'aiConversations', params.convId, 'messages', msgId), {
      id: msgId,
      ownerUid: user.uid,
      role: params.message.role,
      content: params.message.content.slice(0, 11500),
      toolCalls: (params.message.toolCalls ?? []).slice(0, 15),
      citations: (params.message.citations ?? []).slice(0, 15),
      tokenEstimate: params.message.tokenEstimate ?? Math.ceil(params.message.content.length / 4),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `aiConversations/${params.convId}`);
  }
}

/**
 * Seeds a clearly labeled sample enterprise dataset for initial demonstration & workflow verification.
 */
export async function seedSampleEnterpriseData(actorRole: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Must be signed in to seed workspace.');

  const batch = writeBatch(db);
  const ts = serverTimestamp();

  const branches: Branch[] = [
    { id: 'branch_addis_hq', name: 'Addis Ababa HQ & Central Depot', city: 'Addis Ababa', warehouseCode: 'ADD-01', managerName: 'Dawit Bekele' },
    { id: 'branch_adama', name: 'Adama Regional Hub', city: 'Adama', warehouseCode: 'ADM-02', managerName: 'Selamawit Tadesse' },
    { id: 'branch_hawassa', name: 'Hawassa Service & Distribution', city: 'Hawassa', warehouseCode: 'HWS-03', managerName: 'Yohannes Alemu' },
  ];

  const products: Product[] = [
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
      supplierName: 'Canon MEA Distribution',
      specsSummary: '45 ppm color/mono A3/A4 multifunction printer, automatic duplex, Gigabit Ethernet + Wi-Fi, 25k monthly duty cycle, secure PIN release.',
      compatibleSkus: ['TNR-8500-BLK', 'TNR-8500-CYN', 'KIT-MNT-850'],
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
      supplierName: 'HP Enterprise Supply',
      specsSummary: '43 ppm monochrome A4 MFP for bank branches & SMEs, hardware duplex, dual-band network security, 15k monthly duty cycle.',
      compatibleSkus: ['TNR-528-HY', 'KIT-MNT-520'],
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
      supplierName: 'Epson East Africa',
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
      supplierName: 'PFU Imaging Partners',
      specsSummary: '70 ppm / 140 ipm duplex document scanner with ultrasonic double-feed detection for banking KYC workflows.',
      compatibleSkus: ['KIT-MNT-520'],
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
      supplierName: 'Canon MEA Distribution',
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
      supplierName: 'HP Enterprise Supply',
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
      supplierName: 'Epson East Africa',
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
      supplierName: 'Canon MEA Distribution',
      specsSummary: '150k-page preventive fuser assembly and pickup roller kit for MFP 8500.',
      compatibleSkus: ['MFP-8500-PRO'],
      active: true,
    },
  ];

  const inventory: InventoryItem[] = [
    { id: 'inv_addis_8500', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', branchId: 'branch_addis_hq', availableQty: 8, committedQty: 3, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.65, demandStdDev: 0.3, reorderPoint: 11, safetyStock: 2, eoq: 10, daysSinceLastSale: 2, updatedBy: user.uid },
    { id: 'inv_addis_5200', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', branchId: 'branch_addis_hq', availableQty: 14, committedQty: 2, onOrderQty: 5, leadTimeDays: 10, avgDailyDemand: 0.85, demandStdDev: 0.35, reorderPoint: 11, safetyStock: 2, eoq: 14, daysSinceLastSale: 1, updatedBy: user.uid },
    { id: 'inv_addis_3100', productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', branchId: 'branch_addis_hq', availableQty: 42, committedQty: 1, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.25, demandStdDev: 0.1, reorderPoint: 4, safetyStock: 1, eoq: 8, daysSinceLastSale: 4, updatedBy: user.uid },
    { id: 'inv_addis_scn900', productId: 'prod_scn_900', sku: 'SCN-900-ADF', branchId: 'branch_addis_hq', availableQty: 9, committedQty: 2, onOrderQty: 0, leadTimeDays: 12, avgDailyDemand: 0.45, demandStdDev: 0.2, reorderPoint: 7, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: user.uid },
    { id: 'inv_addis_tnr8500', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', branchId: 'branch_addis_hq', availableQty: 19, committedQty: 6, onOrderQty: 0, leadTimeDays: 7, avgDailyDemand: 3.1, demandStdDev: 1.1, reorderPoint: 27, safetyStock: 5, eoq: 45, daysSinceLastSale: 1, updatedBy: user.uid },
    { id: 'inv_addis_tnr528', productId: 'prod_tnr_528', sku: 'TNR-528-HY', branchId: 'branch_addis_hq', availableQty: 26, committedQty: 4, onOrderQty: 20, leadTimeDays: 7, avgDailyDemand: 2.8, demandStdDev: 0.9, reorderPoint: 24, safetyStock: 4, eoq: 40, daysSinceLastSale: 1, updatedBy: user.uid },
    { id: 'inv_adama_5200', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', branchId: 'branch_adama', availableQty: 3, committedQty: 1, onOrderQty: 0, leadTimeDays: 12, avgDailyDemand: 0.4, demandStdDev: 0.18, reorderPoint: 6, safetyStock: 2, eoq: 8, daysSinceLastSale: 3, updatedBy: user.uid },
    { id: 'inv_adama_tnr528', productId: 'prod_tnr_528', sku: 'TNR-528-HY', branchId: 'branch_adama', availableQty: 12, committedQty: 2, onOrderQty: 0, leadTimeDays: 8, avgDailyDemand: 1.6, demandStdDev: 0.5, reorderPoint: 16, safetyStock: 3, eoq: 28, daysSinceLastSale: 2, updatedBy: user.uid },
    { id: 'inv_hawassa_ink', productId: 'prod_ink_5790', sku: 'INK-5790-XL', branchId: 'branch_hawassa', availableQty: 68, committedQty: 0, onOrderQty: 0, leadTimeDays: 10, avgDailyDemand: 0.15, demandStdDev: 0.08, reorderPoint: 3, safetyStock: 1, eoq: 12, daysSinceLastSale: 74, updatedBy: user.uid },
    { id: 'inv_hawassa_kit', productId: 'prod_kit_850', sku: 'KIT-MNT-850', branchId: 'branch_hawassa', availableQty: 11, committedQty: 0, onOrderQty: 0, leadTimeDays: 14, avgDailyDemand: 0.04, demandStdDev: 0.02, reorderPoint: 2, safetyStock: 1, eoq: 4, daysSinceLastSale: 132, updatedBy: user.uid },
  ];

  const customers: Customer[] = [
    { id: 'cust_cbe', name: 'Commercial Bank of Ethiopia', segment: 'Banking & Finance', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Rahel Tesfaye', contactEmail: 'procurement@cbe-enterprise.example', contactPhone: '+251-11-551-5000', assignedRepUid: user.uid, consentEmail: true, consentSms: true, consentWhatsapp: true, lifetimeValue: 184500, avgOrderValue: 12300, purchaseFrequencyDays: 45, lastPurchaseDate: '2026-11-05', retentionTier: 'High-Value' },
    { id: 'cust_atu', name: 'Addis Tech University', segment: 'Education & Healthcare', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Dr. Bereket Mulugeta', contactEmail: 'it-supplies@atu.example', contactPhone: '+251-11-123-4400', assignedRepUid: user.uid, consentEmail: true, consentSms: false, consentWhatsapp: true, lifetimeValue: 96400, avgOrderValue: 8030, purchaseFrequencyDays: 60, lastPurchaseDate: '2026-10-18', retentionTier: 'Loyal' },
    { id: 'cust_horizon', name: 'Horizon Logistics PLC', segment: 'Corporate Enterprise', city: 'Adama', branchId: 'branch_adama', contactName: 'Mekdes Hailu', contactEmail: 'ops@horizonlogistics.example', contactPhone: '+251-22-111-8890', assignedRepUid: user.uid, consentEmail: true, consentSms: true, consentWhatsapp: false, lifetimeValue: 54200, avgOrderValue: 4510, purchaseFrequencyDays: 50, lastPurchaseDate: '2026-09-12', retentionTier: 'At-Risk' },
    { id: 'cust_ethiohealth', name: 'Ethio Health Partners', segment: 'Education & Healthcare', city: 'Hawassa', branchId: 'branch_hawassa', contactName: 'Samuel Girma', contactEmail: 'admin@ethiohealth.example', contactPhone: '+251-46-220-3100', assignedRepUid: user.uid, consentEmail: true, consentSms: true, consentWhatsapp: true, lifetimeValue: 41800, avgOrderValue: 3480, purchaseFrequencyDays: 40, lastPurchaseDate: '2026-11-10', retentionTier: 'Loyal' },
    { id: 'cust_rift', name: 'Rift Valley Manufacturing', segment: 'SME', city: 'Adama', branchId: 'branch_adama', contactName: 'Tewodros Kassahun', contactEmail: 'purchasing@riftvalley.example', contactPhone: '+251-22-112-4900', assignedRepUid: user.uid, consentEmail: false, consentSms: true, consentWhatsapp: false, lifetimeValue: 22900, avgOrderValue: 1900, purchaseFrequencyDays: 65, lastPurchaseDate: '2026-07-28', retentionTier: 'Inactive' },
    { id: 'cust_atlas', name: 'Atlas Legal Chambers', segment: 'SME', city: 'Addis Ababa', branchId: 'branch_addis_hq', contactName: 'Hanna Solomon', contactEmail: 'office@atlaslegal.example', contactPhone: '+251-11-662-1200', assignedRepUid: user.uid, consentEmail: true, consentSms: false, consentWhatsapp: true, lifetimeValue: 31500, avgOrderValue: 2625, purchaseFrequencyDays: 55, lastPurchaseDate: '2026-10-29', retentionTier: 'High-Value' },
  ];

  const assets: Asset[] = [
    { id: 'ast_1001', assetTag: 'AST-1001', serialNumber: 'CN8500-2024-8841', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', brand: 'Canon', model: 'imageRUNNER 8500', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', installationLocation: 'Bole Main Branch - Floor 2', installationDate: '2024-02-15', warrantyStart: '2024-02-15', warrantyExpiry: '2027-02-15', status: 'Active', assignedTechnician: 'Abebe Kebede', monthlyPageVolume: 14500, compatibleConsumableSkus: ['TNR-8500-BLK'], createdByUid: user.uid },
    { id: 'ast_1002', assetTag: 'AST-1002', serialNumber: 'HP528-2024-3109', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', brand: 'HP', model: 'LaserJet Enterprise M528', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', installationLocation: 'Kazanchis Corporate Desk', installationDate: '2024-12-20', warrantyStart: '2024-12-20', warrantyExpiry: '2026-12-21', status: 'Active', assignedTechnician: 'Abebe Kebede', monthlyPageVolume: 11200, compatibleConsumableSkus: ['TNR-528-HY'], createdByUid: user.uid },
    { id: 'ast_1003', assetTag: 'AST-1003', serialNumber: 'CN8500-2021-1044', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', brand: 'Canon', model: 'imageRUNNER 8500', customerId: 'cust_atu', customerName: 'Addis Tech University', branchId: 'branch_addis_hq', installationLocation: 'Registrar & Exams Office', installationDate: '2021-06-10', warrantyStart: '2021-06-10', warrantyExpiry: '2024-06-10', status: 'Service Required', assignedTechnician: 'Fikru Lemma', monthlyPageVolume: 21000, compatibleConsumableSkus: ['TNR-8500-BLK'], createdByUid: user.uid },
    { id: 'ast_1004', assetTag: 'AST-1004', serialNumber: 'HP528-2025-0412', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', brand: 'HP', model: 'LaserJet Enterprise M528', customerId: 'cust_horizon', customerName: 'Horizon Logistics PLC', branchId: 'branch_adama', installationLocation: 'Adama Dispatch Center', installationDate: '2025-01-12', warrantyStart: '2025-01-12', warrantyExpiry: '2027-01-12', status: 'Active', assignedTechnician: 'Kiros Gebre', monthlyPageVolume: 8400, compatibleConsumableSkus: ['TNR-528-HY'], createdByUid: user.uid },
    { id: 'ast_1005', assetTag: 'AST-1005', serialNumber: 'EP5790-2024-7721', productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', brand: 'Epson', model: 'WorkForce Pro WF-C5790', customerId: 'cust_ethiohealth', customerName: 'Ethio Health Partners', branchId: 'branch_hawassa', installationLocation: 'Hawassa Clinic Pharmacy', installationDate: '2025-02-01', warrantyStart: '2025-02-01', warrantyExpiry: '2027-02-01', status: 'Active', assignedTechnician: 'Kiros Gebre', monthlyPageVolume: 3800, compatibleConsumableSkus: ['INK-5790-XL'], createdByUid: user.uid },
    { id: 'ast_1006', assetTag: 'AST-1006', serialNumber: 'FJ8170-2021-5532', productId: 'prod_scn_900', sku: 'SCN-900-ADF', brand: 'Fujitsu', model: 'fi-8170', customerId: 'cust_rift', customerName: 'Rift Valley Manufacturing', branchId: 'branch_adama', installationLocation: 'Finance & AP Room', installationDate: '2021-03-18', warrantyStart: '2021-03-18', warrantyExpiry: '2023-03-18', status: 'Pending Refresh', assignedTechnician: 'Fikru Lemma', monthlyPageVolume: 4200, compatibleConsumableSkus: [], createdByUid: user.uid },
  ];

  const serviceRecords: ServiceRecord[] = [
    { id: 'srv_5001', assetId: 'ast_1003', serialNumber: 'CN8500-2021-1044', customerId: 'cust_atu', customerName: 'Addis Tech University', faultDescription: 'Fuser thermal sensor error E000-0001 during peak exam printing', diagnosis: 'Worn fuser film & thermistor fatigue past 180k cycles', partsReplaced: 'Fuser Assembly FM1-W154', laborCost: 140, serviceCost: 380, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-06-14', nextMaintenanceDate: '2026-12-20', resolutionStatus: 'Resolved', createdByUid: user.uid },
    { id: 'srv_5002', assetId: 'ast_1003', serialNumber: 'CN8500-2021-1044', customerId: 'cust_atu', customerName: 'Addis Tech University', faultDescription: 'Paper jam in Tray 2 and feed clutch slipping', diagnosis: 'Separation pad wear and feed solenoid lag', partsReplaced: 'Tray 2 Pickup Roller Kit', laborCost: 95, serviceCost: 145, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-09-22', nextMaintenanceDate: '2026-12-22', resolutionStatus: 'Resolved', createdByUid: user.uid },
    { id: 'srv_5003', assetId: 'ast_1003', serialNumber: 'CN8500-2021-1044', customerId: 'cust_atu', customerName: 'Addis Tech University', faultDescription: 'Vertical streaking and drum transfer noise', diagnosis: 'Imaging unit end-of-life; chassis gear wear observed', partsReplaced: 'Pending approval', laborCost: 110, serviceCost: 260, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Fikru Lemma', serviceDate: '2026-12-08', nextMaintenanceDate: '2026-12-18', resolutionStatus: 'Open', createdByUid: user.uid },
    { id: 'srv_5004', assetId: 'ast_1001', serialNumber: 'CN8500-2024-8841', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', faultDescription: 'Scheduled 60k preventive cleaning & firmware patch', diagnosis: 'Routine maintenance nominal', partsReplaced: 'None', laborCost: 0, serviceCost: 0, warrantyClaimStatus: 'Covered Under Warranty', technicianName: 'Abebe Kebede', serviceDate: '2026-10-11', nextMaintenanceDate: '2027-04-11', resolutionStatus: 'Resolved', createdByUid: user.uid },
    { id: 'srv_5005', assetId: 'ast_1006', serialNumber: 'FJ8170-2021-5532', customerId: 'cust_rift', customerName: 'Rift Valley Manufacturing', faultDescription: 'Ultrasonic sensor false double-feed interrupts', diagnosis: 'Sensor board drift on aging unit', partsReplaced: 'Sensor calibration', laborCost: 120, serviceCost: 190, warrantyClaimStatus: 'Out of Warranty', technicianName: 'Kiros Gebre', serviceDate: '2026-11-02', resolutionStatus: 'Resolved', createdByUid: user.uid },
  ];

  const orders: SalesOrder[] = [
    { id: 'ord_901', orderNumber: 'SO-2026-0901', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 4, totalAmount: 7560, orderDate: '2026-09-04', createdByUid: user.uid },
    { id: 'ord_902', orderNumber: 'SO-2026-0902', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', quantity: 18, totalAmount: 2970, orderDate: '2026-09-19', createdByUid: user.uid },
    { id: 'ord_903', orderNumber: 'SO-2026-0903', customerId: 'cust_atu', customerName: 'Addis Tech University', branchId: 'branch_addis_hq', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', quantity: 2, totalAmount: 6900, orderDate: '2026-09-28', createdByUid: user.uid },
    { id: 'ord_904', orderNumber: 'SO-2026-0904', customerId: 'cust_horizon', customerName: 'Horizon Logistics PLC', branchId: 'branch_adama', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 10, totalAmount: 1450, orderDate: '2026-10-06', createdByUid: user.uid },
    { id: 'ord_905', orderNumber: 'SO-2026-0905', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', productId: 'prod_scn_900', sku: 'SCN-900-ADF', quantity: 5, totalAmount: 5600, orderDate: '2026-10-15', createdByUid: user.uid },
    { id: 'ord_906', orderNumber: 'SO-2026-0906', customerId: 'cust_atu', customerName: 'Addis Tech University', branchId: 'branch_addis_hq', productId: 'prod_tnr_8500b', sku: 'TNR-8500-BLK', quantity: 22, totalAmount: 3630, orderDate: '2026-10-18', createdByUid: user.uid },
    { id: 'ord_907', orderNumber: 'SO-2026-0907', customerId: 'cust_atlas', customerName: 'Atlas Legal Chambers', branchId: 'branch_addis_hq', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 3, totalAmount: 5670, orderDate: '2026-10-29', createdByUid: user.uid },
    { id: 'ord_908', orderNumber: 'SO-2026-0908', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 24, totalAmount: 3480, orderDate: '2026-11-05', createdByUid: user.uid },
    { id: 'ord_909', orderNumber: 'SO-2026-0909', customerId: 'cust_ethiohealth', customerName: 'Ethio Health Partners', branchId: 'branch_hawassa', productId: 'prod_prt_3100', sku: 'PRT-3100-DESK', quantity: 3, totalAmount: 2220, orderDate: '2026-11-10', createdByUid: user.uid },
    { id: 'ord_910', orderNumber: 'SO-2026-0910', customerId: 'cust_cbe', customerName: 'Commercial Bank of Ethiopia', branchId: 'branch_addis_hq', productId: 'prod_mfp_8500', sku: 'MFP-8500-PRO', quantity: 4, totalAmount: 13800, orderDate: '2026-11-24', createdByUid: user.uid },
    { id: 'ord_911', orderNumber: 'SO-2026-0911', customerId: 'cust_horizon', customerName: 'Horizon Logistics PLC', branchId: 'branch_adama', productId: 'prod_mfp_5200', sku: 'MFP-5200-NET', quantity: 2, totalAmount: 3780, orderDate: '2026-12-03', createdByUid: user.uid },
    { id: 'ord_912', orderNumber: 'SO-2026-0912', customerId: 'cust_atlas', customerName: 'Atlas Legal Chambers', branchId: 'branch_addis_hq', productId: 'prod_tnr_528', sku: 'TNR-528-HY', quantity: 14, totalAmount: 2030, orderDate: '2026-12-10', createdByUid: user.uid },
  ];

  const quotations: Quotation[] = [
    {
      id: 'qt_2026_101',
      quoteNumber: 'QT-2026-101',
      version: 1,
      customerId: 'cust_cbe',
      customerName: 'Commercial Bank of Ethiopia',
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
      paymentTerms: 'Net 30 Corporate PO',
      notes: 'Regional branch expansion rollout — 8% enterprise discount requires Sales Manager approval.',
      createdByUid: user.uid,
    },
    {
      id: 'qt_2026_102',
      quoteNumber: 'QT-2026-102',
      version: 2,
      customerId: 'cust_atu',
      customerName: 'Addis Tech University',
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
      paymentTerms: 'Net 15 Institutional',
      notes: 'Hardware refresh proposal replacing 2021 Registrar unit.',
      createdByUid: user.uid,
      approvedByUid: user.uid,
    },
  ];

  const purchaseOrders: PurchaseOrder[] = [
    {
      id: 'po_2026_301',
      poNumber: 'PO-2026-301',
      productId: 'prod_tnr_8500b',
      sku: 'TNR-8500-BLK',
      productName: 'LaserForce 8500 High-Yield Black Toner',
      branchId: 'branch_addis_hq',
      supplierName: 'Canon MEA Distribution',
      quantity: 45,
      unitCost: 98,
      totalCost: 4410,
      status: 'Pending Approval',
      rationale: 'Net available (13 units) covers ~4.2 days of forecasted demand vs 7-day lead time and ROP of 27.',
      requestedByUid: user.uid,
    },
    {
      id: 'po_2026_302',
      poNumber: 'PO-2026-302',
      productId: 'prod_mfp_5200',
      sku: 'MFP-5200-NET',
      productName: 'WorkStream MFP 5200dtn',
      branchId: 'branch_addis_hq',
      supplierName: 'HP Enterprise Supply',
      quantity: 14,
      unitCost: 1320,
      totalCost: 18480,
      status: 'Ordered',
      rationale: 'Scheduled EOQ replenishment for Q4 banking orders.',
      requestedByUid: user.uid,
      approvedByUid: user.uid,
    },
  ];

  const replenishments: ReplenishmentOpportunity[] = [
    {
      id: 'rep_701',
      customerId: 'cust_cbe',
      customerName: 'Commercial Bank of Ethiopia',
      consumableSku: 'TNR-528-HY',
      consumableName: 'WorkStream 89X Enterprise Toner',
      installedModel: 'WorkStream MFP 5200dtn',
      predictionBasis: 'Historical Interval',
      expectedDate: '2026-12-20',
      recommendedQty: 12,
      confidencePct: 88,
      estimatedValue: 1740,
      channel: 'Email',
      draftMessage: 'Dear Rahel, based on Commercial Bank of Ethiopia’s historical 45-day consumables cadence across your M528 fleet, you may soon need replenishment for WorkStream 89X Enterprise Toner. We currently hold verified stock in Addis Ababa HQ and can reserve 12 units for immediate dispatch.',
      status: 'Queued for Approval',
      ownerUid: user.uid,
    },
    {
      id: 'rep_702',
      customerId: 'cust_atu',
      customerName: 'Addis Tech University',
      consumableSku: 'TNR-8500-BLK',
      consumableName: 'LaserForce 8500 High-Yield Black Toner',
      installedModel: 'LaserForce Pro MFP 8500',
      predictionBasis: 'Estimated Volume',
      expectedDate: '2026-12-17',
      recommendedQty: 6,
      confidencePct: 85,
      estimatedValue: 990,
      channel: 'WhatsApp',
      draftMessage: 'Hello Dr. Bereket, considering the Registrar office monthly print volume on your LaserForce 8500, we estimate your toner reserve may need replenishment within the next week. Would you like us to prepare a 6-cartridge quotation?',
      status: 'Identified',
      ownerUid: user.uid,
    },
    {
      id: 'rep_703',
      customerId: 'cust_horizon',
      customerName: 'Horizon Logistics PLC',
      consumableSku: 'TNR-528-HY',
      consumableName: 'WorkStream 89X Enterprise Toner',
      installedModel: 'WorkStream MFP 5200dtn',
      predictionBasis: 'Historical Interval',
      expectedDate: '2026-11-01',
      recommendedQty: 4,
      confidencePct: 79,
      estimatedValue: 580,
      channel: 'SMS',
      draftMessage: 'Hi Mekdes, Horizon Logistics may be due for replacement WorkStream 89X toner for your Adama dispatch printer. Reply YES for current Adama stock availability.',
      status: 'Identified',
      ownerUid: user.uid,
    },
  ];

  const knowledgeDocs: KnowledgeDoc[] = [
    {
      id: 'kb_pricing_policy',
      title: 'Enterprise Pricing & Discount Authorization Policy',
      category: 'Pricing Policy',
      contentText: 'Sales Representatives may apply up to 5% standard discount on hardware and up to 8% on bulk consumables (>= 10 units). Discounts between 5.1% and 12% require Sales Manager approval. Orders exceeding $15,000 or margins below 15% require Finance Officer or Executive sign-off. AI assistants may draft quotations but cannot approve discounts or override list pricing.',
      uploadedByUid: user.uid,
    },
    {
      id: 'kb_warranty_policy',
      title: 'OEM Hardware Warranty & Preventive Maintenance Policy',
      category: 'Warranty Policy',
      contentText: 'Canon imageRUNNER 8500 series carries a 36-month return-to-depot or on-site corporate SLA warranty. HP LaserJet Enterprise M528 carries a 24-month warranty. Automated warranty expiry notifications must be triggered at 90, 60, 30, and 7 days prior to expiry. Devices older than 5 years or incurring >3 out-of-warranty service tickets within 12 months qualify for Hardware Refresh evaluation.',
      uploadedByUid: user.uid,
    },
    {
      id: 'kb_bank_playbook',
      title: 'Banking & Institutional Print Fleet Selection Guide',
      category: 'Sales Playbook',
      contentText: 'For bank branches printing 8,000 to 15,000 pages monthly requiring duplex printing and Gigabit Ethernet security, recommend WorkStream MFP 5200dtn (MFP-5200-NET, 43 ppm, 15k duty cycle) paired with DocuScan 900 ADF (SCN-900-ADF) for KYC capture. For high-volume hubs (>15,000 pages/month or A3 capability), recommend LaserForce Pro MFP 8500 (MFP-8500-PRO).',
      uploadedByUid: user.uid,
    },
  ];

  const integrations: IntegrationConfig[] = [
    { id: 'int_erp_sap', name: 'SAP Business One ERP', category: 'ERP', status: 'Connected', syncSchedule: 'Every 15 mins', endpointUrl: 'https://erp.internal.meridian/api/v2/sync', lastSyncAt: '2026-12-15 05:45 UTC', recordsSynced: 1420, updatedByUid: user.uid },
    { id: 'int_acc_qb', name: 'QuickBooks Enterprise Ledger', category: 'Accounting', status: 'Connected', syncSchedule: 'Hourly', endpointUrl: 'https://accounting.internal.meridian/webhook', lastSyncAt: '2026-12-15 05:00 UTC', recordsSynced: 618, updatedByUid: user.uid },
    { id: 'int_msg_wa', name: 'WhatsApp Business Cloud API', category: 'Messaging', status: 'Standby', syncSchedule: 'Event-Driven', endpointUrl: 'https://graph.facebook.com/v20.0/messages', lastSyncAt: '2026-12-14 16:20 UTC', recordsSynced: 89, updatedByUid: user.uid },
    { id: 'int_snmp_fleet', name: 'PrintFleet SNMP Telemetry Agent', category: 'Device Monitoring', status: 'Standby', syncSchedule: 'Every 6 hours', endpointUrl: 'snmp://fleet-collector.meridian.local:161', lastSyncAt: '2026-12-14 23:00 UTC', recordsSynced: 312, updatedByUid: user.uid },
    { id: 'int_edi_canon', name: 'Canon MEA Supplier EDI', category: 'Supplier EDI', status: 'Connected', syncSchedule: 'Daily 02:00 UTC', endpointUrl: 'https://edi.canon-mea.example/orders', lastSyncAt: '2026-12-15 02:00 UTC', recordsSynced: 44, updatedByUid: user.uid },
  ];

  branches.forEach((b) => batch.set(doc(db, 'branches', b.id), { ...b, createdAt: ts, updatedAt: ts }));
  products.forEach((p) => batch.set(doc(db, 'products', p.id), { ...p, createdAt: ts, updatedAt: ts }));
  inventory.forEach((i) => batch.set(doc(db, 'inventory', i.id), { ...i, createdAt: ts, updatedAt: ts }));
  customers.forEach((c) => batch.set(doc(db, 'customers', c.id), { ...c, createdAt: ts, updatedAt: ts }));
  assets.forEach((a) => batch.set(doc(db, 'assets', a.id), { ...a, createdAt: ts, updatedAt: ts }));
  serviceRecords.forEach((s) => batch.set(doc(db, 'serviceRecords', s.id), { ...s, createdAt: ts, updatedAt: ts }));
  orders.forEach((o) => batch.set(doc(db, 'salesOrders', o.id), { ...o, createdAt: ts }));
  quotations.forEach((q) => batch.set(doc(db, 'quotations', q.id), { ...q, createdAt: ts, updatedAt: ts }));
  purchaseOrders.forEach((po) => batch.set(doc(db, 'purchaseOrders', po.id), { ...po, createdAt: ts, updatedAt: ts }));
  replenishments.forEach((r) => batch.set(doc(db, 'replenishmentOpportunities', r.id), { ...r, createdAt: ts, updatedAt: ts }));
  knowledgeDocs.forEach((k) => batch.set(doc(db, 'knowledgeDocs', k.id), { ...k, createdAt: ts }));
  integrations.forEach((intg) => batch.set(doc(db, 'integrations', intg.id), { ...intg, updatedAt: ts }));

  await batch.commit();

  await writeAuditLog({
    actorRole,
    action: 'SEED_SAMPLE_DATASET',
    entityType: 'Workspace',
    entityId: 'enterprise_sample_v1',
    summary: 'Loaded sample enterprise dataset across branches, catalog, inventory, customers, quotations, assets, and knowledge docs.',
  });
}
