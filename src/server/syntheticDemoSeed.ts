import type {
  AmuQuotationDraft,
  CustomerIntakeRecord,
  CustomerInteractionRecord,
  KnowledgeDoc,
  SavedOpportunityRecord,
  SolutionComplianceAssessment,
} from '../types/enterprise.ts';
import { resolveDataSourceMode } from './odooConfig.ts';
import type { SalesWorkflowPersistenceBundle } from './salesWorkflowRepository.ts';

/**
 * Structured, database-agnostic synthetic demonstration dataset for AMU workflows.
 *
 * Design notes (PostgreSQL migration handoff):
 * - Every SKU, productId, customerId, branchId, price, and opportunity reference
 *   points to real records in `src/server/domainDataSource.ts` or
 *   `src/server/opportunityDiscovery.ts` (`demo-fixtures`).
 * - Clearly marked as synthetic demonstration data (`isSynthetic: true` /
 *   `isDemoFixture: true` / `provenance: 'platform-managed'`).
 * - Idempotent seeding: `seedSyntheticWorkflowStateIfEmpty()` only seeds when
 *   `AMU_DATA_SOURCE_MODE === 'synthetic-demo'` AND all five workflow stores
 *   contain zero records, so existing user-created records are never overwritten.
 */

export const SYNTHETIC_DEMO_KNOWLEDGE_DOCS: KnowledgeDoc[] = [
  {
    id: 'kb_demo_mfp_8500_ds',
    title: 'LaserForce Pro MFP 8500 Technical Datasheet (Synthetic Demo)',
    category: 'Product Datasheet',
    resourceGroup: 'product-docs',
    manufacturer: 'Canon',
    productSku: 'MFP-8500-PRO',
    linkedProductIds: ['prod_mfp_8500', 'prod_tnr_8500b', 'prod_kit_850'],
    linkedSkus: ['MFP-8500-PRO', 'TNR-8500-BLK', 'KIT-MNT-850'],
    model: 'imageRUNNER 8500',
    sourceFilename: 'synthetic-demo-laserforce-mfp-8500-datasheet.txt',
    provenance: 'platform-managed',
    status: 'indexed',
    isBuiltIn: true,
    uploadedByUid: 'synthetic_demo_seed',
    contentText: [
      'SYNTHETIC DEMO DATASHEET — FOR AMU DEMONSTRATION ONLY (NOT AN OFFICIAL CANON DOCUMENT)',
      '',
      '1. OVERVIEW & PRINT PERFORMANCE',
      'Model: LaserForce Pro MFP 8500 (SKU: MFP-8500-PRO, Demo Ref: imageRUNNER 8500).',
      'Category: Floor-standing departmental A3/A4 color and monochrome multifunction printer.',
      'Print speed: Up to 45 ppm duplex automatic document feeding.',
      'Monthly duty cycle: 25,000 pages/month.',
      'Connectivity & Interfaces: 1x RJ45 1GbE Ethernet, 2x USB 2.0 Host, Wi-Fi 802.11ac.',
      'Supported print languages: PCL6, PostScript 3, AirPrint.',
      '',
      '--- Page 2 ---',
      '',
      '2. ELECTRICAL, CONSUMABLES & MAINTENANCE',
      'Rated electrical input (synthetic demo spec): 1150W peak rated power, 230V AC / 50Hz.',
      'Form factor & mounting: Floor-standing A3 MFP. Rack mounting is NOT applicable.',
      'Required OEM toner consumable: TNR-8500-BLK (18,500 ISO pages yield).',
      'Preventive maintenance kit: KIT-MNT-850 (150,000-page fuser & roller service interval).',
      'Standard warranty (synthetic demo policy): 36 months SLA coverage.',
    ].join('\n'),
  },
  {
    id: 'kb_demo_mfp_5200_ds',
    title: 'WorkStream MFP 5200dtn Product Specification Summary (Synthetic Demo)',
    category: 'Product Datasheet',
    resourceGroup: 'product-docs',
    manufacturer: 'HP',
    productSku: 'MFP-5200-NET',
    linkedProductIds: ['prod_mfp_5200', 'prod_tnr_528'],
    linkedSkus: ['MFP-5200-NET', 'TNR-528-HY'],
    model: 'LaserJet Enterprise M528',
    sourceFilename: 'synthetic-demo-workstream-mfp-5200-summary.txt',
    provenance: 'platform-managed',
    status: 'indexed',
    isBuiltIn: true,
    uploadedByUid: 'synthetic_demo_seed',
    contentText: [
      'SYNTHETIC DEMO SPECIFICATION SUMMARY — NOT AN OFFICIAL HP DATASHEET',
      '',
      '1. OVERVIEW & BRANCH DEPLOYMENT',
      'Model: WorkStream MFP 5200dtn (SKU: MFP-5200-NET, Demo Ref: LaserJet Enterprise M528).',
      'Category: Desktop A4 monochrome workgroup multifunction printer.',
      'Print speed: Up to 43 ppm A4 monochrome with automatic hardware duplexing.',
      'Monthly duty cycle: 15,000 pages/month.',
      'Connectivity: 1x RJ45 1GbE, 1x USB 2.0, Dual-Band Wi-Fi.',
      'Supported standards: PCL6, SNMPv3.',
      '',
      '--- Page 2 ---',
      '',
      '2. POWER & CONSUMABLE CLARIFICATIONS',
      'Electrical estimate: 620W peak printing estimate at 230V AC / 50Hz (UNVERIFIED DEMO VALUE — typical operating and standby wattage must be confirmed from the official OEM datasheet before final electrical sizing).',
      'Mounting: Desktop / floor-standing. Rack enclosure is NOT applicable.',
      'Compatible toner: TNR-528-HY (10,000 ISO pages yield).',
      'Starter toner status: Unknown — confirm with supplier whether a starter cartridge ships in the box for this SKU and region.',
      'Warranty (synthetic demo policy): 24 months SLA coverage.',
    ].join('\n'),
  },
  {
    id: 'kb_demo_ups_2200_ds',
    title: 'Smart-UPS 2200VA Online Rack 2U Datasheet (Synthetic Demo)',
    category: 'Product Datasheet',
    resourceGroup: 'product-docs',
    manufacturer: 'APC',
    productSku: 'PWR-UPS-2200R',
    linkedProductIds: ['prod_ups_2200', 'prod_srv_dl380', 'prod_sw_24p', 'prod_inf_rack42'],
    linkedSkus: ['PWR-UPS-2200R', 'SRV-DL380-G11', 'NET-SW24-POE', 'INF-RACK-42U'],
    model: 'SRT2200RMXLI (Demo)',
    sourceFilename: 'synthetic-demo-smart-ups-2200r-datasheet.txt',
    provenance: 'platform-managed',
    status: 'indexed',
    isBuiltIn: true,
    uploadedByUid: 'synthetic_demo_seed',
    contentText: [
      'SYNTHETIC DEMO DATASHEET — NOT AN OFFICIAL SCHNEIDER ELECTRIC / APC DOCUMENT',
      '',
      '1. POWER PROTECTION CAPACITY',
      'Model: Smart-UPS 2200VA Online Rack 2U (SKU: PWR-UPS-2200R).',
      'Topology: Double-conversion online pure sine wave (IEC 62040).',
      'Output capacity: 2200VA / 1980W continuous load (power factor 0.9) at 230V AC / 50Hz.',
      'Outlets: 6x IEC C13, 1x IEC C19, plus 1GbE RJ45 network management interface.',
      'Form factor: 2U rackmount for standard 19-inch EIA-310-E cabinets such as INF-RACK-42U.',
      '',
      '--- Page 2 ---',
      '',
      '2. TYPICAL RACK COMPATIBILITY',
      'Designed for branch server rooms protecting SRV-DL380-G11 (800W PSU), NET-SW24-POE (410W rated), and NAS-RS1221-8B (320W).',
      'Combined nominal demo load of 1x server + 1x switch + 1x NAS is 1530W, leaving ~23% headroom under 1980W rated output. Verify actual operating draw and target battery runtime before final sign-off.',
    ].join('\n'),
  },
  {
    id: 'kb_demo_net_sw24_ds',
    title: 'Managed L2/L3 24-Port PoE+ Switch Reference Sheet (Synthetic Demo)',
    category: 'Product Datasheet',
    resourceGroup: 'product-docs',
    manufacturer: 'Cisco',
    productSku: 'NET-SW24-POE',
    linkedProductIds: ['prod_sw_24p', 'prod_ap_wifi6', 'prod_inf_dac'],
    linkedSkus: ['NET-SW24-POE', 'NET-AP6-PRO', 'CBL-DAC-SFP10G'],
    model: 'Catalyst C1300-24P-4X (Demo)',
    sourceFilename: 'synthetic-demo-managed-24p-poe-switch.txt',
    provenance: 'platform-managed',
    status: 'indexed',
    isBuiltIn: true,
    uploadedByUid: 'synthetic_demo_seed',
    contentText: [
      'SYNTHETIC DEMO REFERENCE SHEET — NOT AN OFFICIAL CISCO DOCUMENT',
      '',
      '1. SWITCHING & POE+ CAPABILITY',
      'Model: Managed L2/L3 24-Port PoE+ Switch (SKU: NET-SW24-POE).',
      'Ports: 24x 1GbE RJ45 PoE+ (IEEE 802.3at), 4x 10G SFP+ uplinks, 1x Console RJ45.',
      'PoE+ power budget: 370W total (supports multiple NET-AP6-PRO Wi-Fi 6 access points at 18W each).',
      'Forwarding capacity: 128 Gbps. Standards: IEEE 802.1Q VLAN, RSTP.',
      'Form factor: 1U rackmount. Rated electrical input: 410W at 230V AC / 50Hz.',
      'Recommended interconnect accessory: CBL-DAC-SFP10G (10G SFP+ Passive Twinax DAC Cable 2m).',
    ].join('\n'),
  },
  {
    id: 'kb_demo_rfp_bank_2026',
    title: 'Sample RFP — Demo National Bank Branch Print & Scanning Upgrade',
    category: 'Customer RFP',
    resourceGroup: 'customer-requirements',
    linkedCustomerId: 'cust_demo_bank',
    linkedOpportunityRef: 'DEMO-OPP-2026-01',
    linkedSkus: ['MFP-5200-NET', 'SCN-900-ADF', 'TNR-528-HY'],
    sourceFilename: 'synthetic-demo-bank-branch-print-rfp.txt',
    provenance: 'platform-managed',
    status: 'indexed',
    isBuiltIn: true,
    uploadedByUid: 'synthetic_demo_seed',
    contentText: [
      'SYNTHETIC DEMO CUSTOMER RFP — DEMO NATIONAL BANK PLC (REF: DEMO-OPP-2026-01)',
      '',
      '1. MANDATORY HARDWARE REQUIREMENTS',
      '- Quantity: 5 units of networked monochrome A4 multifunction printers (minimum 40 ppm duplex, 1GbE RJ45, SNMPv3 management).',
      '- Quantity: 2 units of high-speed duplex sheet-fed document scanners (minimum 60 ppm ADF) for branch KYC capture.',
      '- Monthly print volume capacity: At least 15,000 pages per month per printer.',
      '',
      '--- Page 2 ---',
      '',
      '2. CONSUMABLES, WARRANTY & CLARIFICATIONS',
      '- Initial supply: Include 10 high-yield OEM black toner cartridges (minimum 10,000 ISO pages yield).',
      '- Starter toner confirmation: Bidder must confirm in writing whether each printer includes a starter cartridge in the box.',
      '- Warranty requirement: Minimum 24-month hardware warranty and local Addis Ababa service desk coverage.',
      '- Electrical documentation: Provide verified operating and peak power consumption figures per device before installation.',
    ].join('\n'),
  },
];

export const SYNTHETIC_DEMO_INTAKES: CustomerIntakeRecord[] = [
  {
    id: 'intake_demo_meridian',
    companyName: 'Demo Meridian Insurance SC',
    segment: 'Banking & Finance',
    branchId: 'branch_addis_hq',
    contactName: 'Yonas Alemu (Demo Contact)',
    contactEmail: 'it-procurement@demo-meridian.example',
    contactPhone: '+251-11-555-0192',
    city: 'Addis Ababa',
    requirementsSummary:
      'Synthetic demo lead: Branch server room modernization requiring 1x 2U rack server (SRV-DL380-G11), 1x 24-port PoE+ switch (NET-SW24-POE), 1x 2200VA online rack UPS (PWR-UPS-2200R), 42U cabinet (INF-RACK-42U), and server OS license.',
    notes: 'Qualified during synthetic demo discovery call. Not yet created in Odoo 18 — requires official Odoo customer creation before quotation handoff.',
    status: 'qualified',
    officialOdooCustomerId: null,
    handoffConfirmed: false,
    handoffStatusMessage: 'Synthetic demo: Ready for official Odoo customer check when live Odoo is connected.',
    duplicateCheckSummary: {
      checkedAt: '2026-12-18T09:30:00.000Z',
      matchCount: 0,
      highConfidenceCount: 0,
    },
    ownerUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-15T08:00:00.000Z',
    updatedAt: '2026-12-18T09:30:00.000Z',
  },
  {
    id: 'intake_demo_blue_nile',
    companyName: 'Demo Blue Nile Diagnostics',
    segment: 'Education & Healthcare',
    branchId: 'branch_adama',
    contactName: 'Marta Bekele (Demo Contact)',
    contactEmail: 'admin@demo-bluenile.example',
    contactPhone: '+251-22-555-0148',
    city: 'Adama',
    requirementsSummary:
      'Synthetic demo lead: Clinic reception needs low-power duplex color printing (PRT-3100-DESK) with desktop surge/UPS backup (PWR-UPS-650D) and spare ink packs.',
    notes: 'Initial intake saved for Adama hub; duplicate check and qualification review pending.',
    status: 'draft-intake',
    officialOdooCustomerId: null,
    handoffConfirmed: false,
    ownerUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-20T11:15:00.000Z',
    updatedAt: '2026-12-20T11:15:00.000Z',
  },
];

export const SYNTHETIC_DEMO_SAVED_OPPORTUNITIES: SavedOpportunityRecord[] = [
  {
    id: 'saved_opp_demo_bank_print',
    sourceId: 'demo-fixtures',
    sourceName: 'AMU Demonstration Fixtures',
    sourceType: 'institutional-procurement',
    discoveryMode: 'demo-fixture',
    isDemoFixture: true,
    sourceUrl: 'https://example.org/amu-demo-opportunities/demo-2026-01',
    originalLink: 'https://example.org/amu-demo-opportunities/demo-2026-01',
    referenceNumber: 'DEMO-OPP-2026-01',
    title: 'Sample: Regional Bank Branch Multifunction Printing & Scanning Upgrade',
    procuringOrganization: 'Demo National Bank PLC',
    country: 'Ethiopia',
    region: 'Addis Ababa',
    category: 'Printing & Imaging',
    opportunityType: 'RFP',
    publicationDate: '2026-12-10',
    deadline: '2027-01-20',
    description:
      'Synthetic demo opportunity linked to Demo National Bank PLC RFP (kb_demo_rfp_bank_2026). Requests 5x networked A4 MFPs, 2x high-speed ADF scanners, and 10x high-yield toner cartridges.',
    extractedRequirements: [
      '5x networked monochrome A4 MFP (>= 40 ppm duplex, 1GbE, SNMPv3)',
      '2x duplex sheet-fed document scanner (>= 60 ppm ADF)',
      '10x high-yield OEM toner cartridges (>= 10,000 pages)',
      'Confirm starter toner inclusion and verified power specs',
      'Minimum 24-month hardware warranty',
    ],
    relevantProductMatches: [
      {
        productId: 'prod_mfp_5200',
        sku: 'MFP-5200-NET',
        productName: 'WorkStream MFP 5200dtn',
        category: 'Multifunction Printer',
        fitLevel: 'Strong',
        matchBasis: '43 ppm duplex, 1GbE, SNMPv3, 15k duty cycle, 24-month warranty (demo catalog).',
        missingInfo: 'Typical operating wattage & starter toner inclusion require supplier verification.',
        catalogSource: 'synthetic-demo',
      },
      {
        productId: 'prod_scn_900',
        sku: 'SCN-900-ADF',
        productName: 'DocuScan 900 High-Speed ADF',
        category: 'Scanner',
        fitLevel: 'Strong',
        matchBasis: '70 ppm duplex ADF with ultrasonic double-feed detection.',
        catalogSource: 'synthetic-demo',
      },
      {
        productId: 'prod_tnr_528',
        sku: 'TNR-528-HY',
        productName: 'WorkStream 89X Enterprise Toner',
        category: 'Toner Cartridge',
        fitLevel: 'Strong',
        matchBasis: '10,000-page OEM yield compatible with MFP-5200-NET.',
        catalogSource: 'synthetic-demo',
      },
    ],
    assignedOwnerName: 'Demo Account Lead',
    priority: 'High',
    internalStatus: 'Preparing Response',
    followUpDate: '2026-12-28',
    followUpNotes: 'Confirm starter toner inclusion and verified operating power sheet before submitting proposal.',
    branchId: 'branch_addis_hq',
    createdByUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-12T09:00:00.000Z',
    updatedAt: '2026-12-22T14:20:00.000Z',
    isInternalTrackingOnly: true,
  },
  {
    id: 'saved_opp_demo_adama_net',
    sourceId: 'demo-fixtures',
    sourceName: 'AMU Demonstration Fixtures',
    sourceType: 'corporate-announcement',
    discoveryMode: 'demo-fixture',
    isDemoFixture: true,
    sourceUrl: 'https://example.org/amu-demo-opportunities/demo-2026-02',
    originalLink: 'https://example.org/amu-demo-opportunities/demo-2026-02',
    referenceNumber: 'DEMO-OPP-2026-02',
    title: 'Sample: Adama Warehouse Wi-Fi 6 & PoE+ Switching Refresh',
    procuringOrganization: 'Demo Horizon Logistics',
    country: 'Ethiopia',
    region: 'Adama',
    category: 'Networking Equipment',
    opportunityType: 'RFQ',
    publicationDate: '2026-12-14',
    deadline: '2027-01-30',
    description:
      'Synthetic demo RFQ for Adama regional depot covering managed 24-port PoE+ switching, ceiling-mounted Wi-Fi 6 access points, and 10G SFP+ uplink cabling.',
    extractedRequirements: [
      '24-port 1GbE PoE+ managed switch with 10G SFP+ uplinks',
      'Enterprise Wi-Fi 6 access points powered via IEEE 802.3at PoE+',
      '10G SFP+ direct-attach interconnect cabling',
    ],
    relevantProductMatches: [
      {
        productId: 'prod_sw_24p',
        sku: 'NET-SW24-POE',
        productName: 'Managed L2/L3 24-Port PoE+ Switch',
        category: 'Networking Equipment',
        fitLevel: 'Strong',
        matchBasis: '24x 1GbE PoE+ (370W budget) and 4x 10G SFP+ uplinks.',
        catalogSource: 'synthetic-demo',
      },
      {
        productId: 'prod_ap_wifi6',
        sku: 'NET-AP6-PRO',
        productName: 'Enterprise Wi-Fi 6 Dual-Band Access Point',
        category: 'Networking Equipment',
        fitLevel: 'Strong',
        matchBasis: '802.11ax Wi-Fi 6 ceiling mount powered by 802.3at PoE+.',
        catalogSource: 'synthetic-demo',
      },
      {
        productId: 'prod_inf_dac',
        sku: 'CBL-DAC-SFP10G',
        productName: '10G SFP+ Passive Twinax DAC Cable 2m',
        category: 'Infrastructure Components',
        fitLevel: 'Partial',
        matchBasis: '2m Twinax cable fits short rack runs; verify physical rack distance.',
        missingInfo: 'Required cable length between IDF/MDF closets not yet specified.',
        catalogSource: 'synthetic-demo',
      },
    ],
    assignedOwnerName: 'Demo Adama Hub Lead',
    priority: 'Medium',
    internalStatus: 'Under Evaluation',
    followUpDate: '2026-12-26',
    followUpNotes: 'Schedule site survey to verify number of APs and SFP+ uplink distances.',
    branchId: 'branch_adama',
    createdByUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-16T10:30:00.000Z',
    updatedAt: '2026-12-21T16:10:00.000Z',
    isInternalTrackingOnly: true,
  },
];

export const SYNTHETIC_DEMO_INTERACTIONS: CustomerInteractionRecord[] = [
  {
    id: 'int_demo_bank_01',
    branchId: 'branch_addis_hq',
    targetType: 'customer',
    customerId: 'cust_demo_bank',
    type: 'meeting-note',
    title: 'Branch Print Upgrade Discovery Call (Demo)',
    content:
      'Met with Rahel Tesfaye (Demo). Requested 5 networked A4 MFPs, 2 fast KYC scanners, and 10 high-yield toner cartridges. Asked for written confirmation on starter toner inclusion and power specs.',
    followUpDueDate: '2026-12-28',
    followUpCompleted: false,
    tags: ['rfp', 'printing', 'demo'],
    source: 'amu-user',
    createdByUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
  },
  {
    id: 'int_demo_logistics_01',
    branchId: 'branch_adama',
    targetType: 'customer',
    customerId: 'cust_demo_logistics',
    type: 'follow-up',
    title: 'Adama Warehouse Wi-Fi 6 Survey Follow-Up (Demo)',
    content:
      'At-risk retention check-in combined with Wi-Fi 6 PoE+ refresh opportunity (DEMO-OPP-2026-02). Confirm AP ceiling count and uplink cable run length.',
    followUpDueDate: '2026-12-26',
    followUpCompleted: false,
    tags: ['networking', 'retention', 'demo'],
    source: 'amu-user',
    createdByUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-19T13:45:00.000Z',
    updatedAt: '2026-12-19T13:45:00.000Z',
  },
  {
    id: 'int_demo_meridian_01',
    branchId: 'branch_addis_hq',
    targetType: 'intake',
    intakeId: 'intake_demo_meridian',
    type: 'requirement',
    title: 'Server Room Power & Rack Requirement Capture (Demo)',
    content:
      'New prospect needs 1x 2U rack server, 1x 24-port PoE+ switch, 1x 2200VA online UPS, 42U cabinet, and OS license. Combined rated demo load fits under 1980W UPS output; confirm runtime target.',
    followUpDueDate: '2026-12-29',
    followUpCompleted: false,
    tags: ['server', 'ups', 'intake', 'demo'],
    source: 'amu-user',
    createdByUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-18T09:45:00.000Z',
    updatedAt: '2026-12-18T09:45:00.000Z',
  },
];

export const SYNTHETIC_DEMO_COMPLIANCE_ASSESSMENTS: SolutionComplianceAssessment[] = [
  {
    id: 'cmp_demo_bank_print_01',
    solutionId: 'sol_demo_bank_print_01',
    solutionTitle: 'Demo National Bank Branch Print & Capture Solution',
    customerName: 'Demo National Bank PLC',
    linkedCustomerId: 'cust_demo_bank',
    linkedOpportunityRef: 'DEMO-OPP-2026-01',
    branchId: 'branch_addis_hq',
    productIds: ['prod_mfp_5200', 'prod_scn_900', 'prod_tnr_528'],
    productSkus: ['MFP-5200-NET', 'SCN-900-ADF', 'TNR-528-HY'],
    overallStatus: 'Partially compliant',
    summary:
      'Core printer, scanner, and toner selections meet the stated speed, networking, yield, and warranty clauses (synthetic demo data). Two documentation items remain open: verified typical operating power and written starter-toner confirmation.',
    compatibilitySummary:
      'MFP-5200-NET pairs cleanly with TNR-528-HY OEM toner; SCN-900-ADF connects via USB 3.2 or 1GbE. Rack enclosure and server UPS are NOT applicable for desktop printing hardware.',
    missingComponents: [
      'Written supplier confirmation on starter toner inclusion for MFP-5200-NET',
      'Verified OEM typical operating wattage sheet (catalog value 620W is unverified peak estimate)',
    ],
    recommendedActions: [
      'Request official datasheet for MFP-5200-NET to verify typical operating vs peak power.',
      'Confirm in writing whether starter cartridges ship in the box before finalizing bid quantities.',
      'Check Addis Ababa HQ stock for MFP-5200-NET (14 available, 2 committed, 5 on order).',
    ],
    matrixRows: [
      {
        id: 'row_demo_mfp_speed',
        requirementId: 'req_bank_01',
        requirementCode: 'REQ-01',
        requirementTitle: '5x Networked A4 Mono MFP (>= 40 ppm duplex, 1GbE, SNMPv3)',
        requirementText:
          '5 units of networked monochrome A4 multifunction printers with >= 40 ppm duplex, 1GbE RJ45, SNMPv3, and >= 15k/month duty cycle.',
        sourceDocumentId: 'kb_demo_rfp_bank_2026',
        sourceDocumentTitle: 'Sample RFP — Demo National Bank Branch Print & Scanning Upgrade',
        sourcePage: 1,
        mandatory: true,
        overallStatus: 'Compliant',
        level: 'individual',
        matchedProductIds: ['prod_mfp_5200'],
        matchedSkus: ['MFP-5200-NET'],
        individualEvaluations: [
          {
            productId: 'prod_mfp_5200',
            sku: 'MFP-5200-NET',
            productName: 'WorkStream MFP 5200dtn',
            status: 'Compliant',
            explanation: 'Demo datasheet lists 43 ppm A4 mono duplex, 1GbE RJ45, SNMPv3, and 15,000 pages/month duty cycle.',
            evidenceDocId: 'kb_demo_mfp_5200_ds',
            evidenceDocTitle: 'WorkStream MFP 5200dtn Product Specification Summary (Synthetic Demo)',
            evidencePage: 1,
            evidenceExcerpt: 'Up to 43 ppm A4 monochrome... 1x RJ45 1GbE... PCL6, SNMPv3.',
          },
        ],
        explanation: 'Meets stated speed, duplex, networking, and duty cycle requirements (synthetic demo specs).',
      },
      {
        id: 'row_demo_scn_adf',
        requirementId: 'req_bank_02',
        requirementCode: 'REQ-02',
        requirementTitle: '2x High-Speed Duplex ADF Scanners (>= 60 ppm)',
        requirementText: '2 units of duplex sheet-fed document scanners capable of at least 60 ppm ADF capture.',
        sourceDocumentId: 'kb_demo_rfp_bank_2026',
        sourceDocumentTitle: 'Sample RFP — Demo National Bank Branch Print & Scanning Upgrade',
        sourcePage: 1,
        mandatory: true,
        overallStatus: 'Compliant',
        level: 'individual',
        matchedProductIds: ['prod_scn_900'],
        matchedSkus: ['SCN-900-ADF'],
        individualEvaluations: [
          {
            productId: 'prod_scn_900',
            sku: 'SCN-900-ADF',
            productName: 'DocuScan 900 High-Speed ADF',
            status: 'Compliant',
            explanation: '70 ppm / 140 ipm duplex sheet-fed ADF scanner exceeds the 60 ppm requirement.',
          },
        ],
        explanation: 'Exceeds stated scanning throughput requirement (synthetic demo catalog).',
      },
      {
        id: 'row_demo_starter_toner',
        requirementId: 'req_bank_03',
        requirementCode: 'REQ-03',
        requirementTitle: 'Confirm Starter Toner Inclusion in Box',
        requirementText: 'Bidder must confirm in writing whether each printer includes a starter cartridge in the box.',
        sourceDocumentId: 'kb_demo_rfp_bank_2026',
        sourceDocumentTitle: 'Sample RFP — Demo National Bank Branch Print & Scanning Upgrade',
        sourcePage: 2,
        mandatory: true,
        overallStatus: 'Requires clarification',
        level: 'solution-level',
        matchedProductIds: ['prod_mfp_5200', 'prod_tnr_528'],
        matchedSkus: ['MFP-5200-NET', 'TNR-528-HY'],
        individualEvaluations: [],
        explanation: 'Catalog metadata marks starter cartridge inclusion as unknown — cannot claim compliance without supplier confirmation.',
        evidenceDocId: 'kb_demo_mfp_5200_ds',
        evidenceDocTitle: 'WorkStream MFP 5200dtn Product Specification Summary (Synthetic Demo)',
        evidencePage: 2,
        evidenceExcerpt: 'Starter toner status: Unknown — confirm with supplier whether a starter cartridge ships in the box.',
        gapOrLimitation: 'Missing verified OEM packing list confirmation.',
        recommendedAction: 'Confirm with supplier before final submission; retain 10x TNR-528-HY spare toners on draft quote.',
      },
      {
        id: 'row_demo_power_docs',
        requirementId: 'req_bank_04',
        requirementCode: 'REQ-04',
        requirementTitle: 'Verified Electrical Power Consumption Documentation',
        requirementText: 'Provide verified operating and peak power consumption figures per device before installation.',
        sourceDocumentId: 'kb_demo_rfp_bank_2026',
        sourceDocumentTitle: 'Sample RFP — Demo National Bank Branch Print & Scanning Upgrade',
        sourcePage: 2,
        mandatory: true,
        overallStatus: 'Partially compliant',
        level: 'solution-level',
        matchedProductIds: ['prod_mfp_5200'],
        matchedSkus: ['MFP-5200-NET'],
        individualEvaluations: [],
        explanation: 'Only an unverified demo peak estimate (620W) is recorded for MFP-5200-NET; verified typical operating and standby wattage are missing.',
        evidenceDocId: 'kb_demo_mfp_5200_ds',
        evidenceDocTitle: 'WorkStream MFP 5200dtn Product Specification Summary (Synthetic Demo)',
        evidencePage: 2,
        evidenceExcerpt: '620W peak printing estimate... UNVERIFIED DEMO VALUE.',
        gapOrLimitation: 'Official OEM power specification sheet has not been uploaded.',
        recommendedAction: 'Upload official HP datasheet to Knowledge Library and re-run electrical check.',
      },
    ],
    reviewStatus: 'pending-review',
    evaluatedAt: '2026-12-21T15:00:00.000Z',
    updatedAt: '2026-12-21T15:00:00.000Z',
  },
];

export const SYNTHETIC_DEMO_QUOTATION_DRAFTS: AmuQuotationDraft[] = [
  {
    id: 'draft_demo_bank_101',
    draftNumber: 'AMU-DRF-091',
    title: 'Demo National Bank — Branch Print & Scanning Proposal (Synthetic Draft)',
    branchId: 'branch_addis_hq',
    customerSource: 'synthetic-customer',
    customerId: 'cust_demo_bank',
    customerName: 'Demo National Bank PLC',
    status: 'Pending Review',
    officialOdooQuoteId: null,
    officialOdooQuoteRef: null,
    currency: 'USD',
    provenanceLabel: 'Synthetic Demo Draft — Not an Official Odoo Quotation',
    isSynthetic: true,
    paymentTerms: 'Net 30 Corporate PO (Demo)',
    discountPct: 5,
    deliveryFee: 120,
    subtotal: 13140,
    discountAmount: 657,
    estimatedTaxAmount: 1872.45,
    estimatedTotal: 14475.45,
    pricingComplete: true,
    unavailablePriceCount: 0,
    taxNote: 'Synthetic demo estimate (15% illustrative VAT). Official taxes and totals come from Odoo 18 when enabled.',
    estimatedMarginPct: 27.7,
    estimatedGrossProfit: 3463,
    requirementsSnapshot:
      'Linked to DEMO-OPP-2026-01 & cmp_demo_bank_print_01. 5x MFP-5200-NET, 2x SCN-900-ADF, 10x TNR-528-HY.',
    compatibilitySummary:
      'Partially compliant: confirm starter toner inclusion and verified typical operating wattage before bid submission.',
    notes: 'Prepared for demonstration review only. Odoo handoff is disabled in synthetic-demo mode.',
    lines: [
      {
        id: 'line_demo_bank_1',
        productId: 'prod_mfp_5200',
        sku: 'MFP-5200-NET',
        productName: 'WorkStream MFP 5200dtn',
        quantity: 5,
        unitPrice: 1890,
        lineTotal: 9450,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 12,
        compatibilityNote: 'Confirm starter toner inclusion & typical wattage.',
        unitCost: 1320,
      },
      {
        id: 'line_demo_bank_2',
        productId: 'prod_scn_900',
        sku: 'SCN-900-ADF',
        productName: 'DocuScan 900 High-Speed ADF',
        quantity: 2,
        unitPrice: 1120,
        lineTotal: 2240,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 7,
        unitCost: 780,
      },
      {
        id: 'line_demo_bank_3',
        productId: 'prod_tnr_528',
        sku: 'TNR-528-HY',
        productName: 'WorkStream 89X Enterprise Toner',
        quantity: 10,
        unitPrice: 145,
        lineTotal: 1450,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 22,
        unitCost: 86,
      },
    ],
    handoffConfirmed: false,
    ownerUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-21T15:20:00.000Z',
    updatedAt: '2026-12-22T09:10:00.000Z',
  },
  {
    id: 'draft_demo_meridian_102',
    draftNumber: 'AMU-DRF-092',
    title: 'Demo Meridian Insurance — Server Room Core Bundle (Intake Draft)',
    branchId: 'branch_addis_hq',
    customerSource: 'amu-intake',
    intakeId: 'intake_demo_meridian',
    customerName: 'Demo Meridian Insurance SC',
    status: 'AMU Advisory Draft',
    officialOdooQuoteId: null,
    officialOdooQuoteRef: null,
    officialOdooCustomerId: null,
    currency: 'USD',
    provenanceLabel: 'Synthetic Demo Draft — Not an Official Odoo Quotation',
    isSynthetic: true,
    paymentTerms: 'Review required',
    discountPct: 0,
    deliveryFee: 0,
    subtotal: 12800,
    discountAmount: 0,
    estimatedTaxAmount: 1920,
    estimatedTotal: 14720,
    pricingComplete: true,
    unavailablePriceCount: 0,
    taxNote: 'Synthetic demo estimate (15% illustrative VAT). Official taxes require Odoo 18.',
    estimatedMarginPct: 24.5,
    estimatedGrossProfit: 3130,
    requirementsSnapshot:
      'Qualified lead (intake_demo_meridian): 1x 2U server, 1x 24-port PoE+ switch, 1x 2200VA online rack UPS, 42U cabinet, and OS license.',
    compatibilitySummary:
      'Rated demo electrical load: 1210W (800W server + 410W switch) fits under 1980W UPS rating. Confirm target runtime and CBL-DAC-SFP10G uplink cabling.',
    notes: 'Workflow 3 demo draft: customer must be created in Odoo before official quotation handoff.',
    lines: [
      {
        id: 'line_demo_mer_1',
        productId: 'prod_srv_dl380',
        sku: 'SRV-DL380-G11',
        productName: 'ProLiant Rack Server 2U G11',
        quantity: 1,
        unitPrice: 6850,
        lineTotal: 6850,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 3,
        unitCost: 5280,
      },
      {
        id: 'line_demo_mer_2',
        productId: 'prod_sw_24p',
        sku: 'NET-SW24-POE',
        productName: 'Managed L2/L3 24-Port PoE+ Switch',
        quantity: 1,
        unitPrice: 1620,
        lineTotal: 1620,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 7,
        unitCost: 1180,
      },
      {
        id: 'line_demo_mer_3',
        productId: 'prod_ups_2200',
        sku: 'PWR-UPS-2200R',
        productName: 'Smart-UPS 2200VA Online Rack 2U',
        quantity: 1,
        unitPrice: 1790,
        lineTotal: 1790,
        priceProvenance: 'synthetic-demo',
        stockStatus: 'Healthy',
        netAvailable: 4,
        unitCost: 1310,
      },
      {
        id: 'line_demo_mer_4',
        productId: 'prod_inf_rack42',
        sku: 'INF-RACK-42U',
        productName: '42U Perforated Server & Network Cabinet',
        quantity: 1,
        unitPrice: 1450,
        lineTotal: 1450,
        priceProvenance: 'synthetic-demo',
        unitCost: 1030,
      },
      {
        id: 'line_demo_mer_5',
        productId: 'prod_lic_win',
        sku: 'LIC-OS-SRV-STD',
        productName: 'Server OS Standard 16-Core License Pack',
        quantity: 1,
        unitPrice: 1090,
        lineTotal: 1090,
        priceProvenance: 'synthetic-demo',
        unitCost: 870,
      },
    ],
    handoffConfirmed: false,
    ownerUid: 'synthetic_seed',
    createdByEmail: 'demo-sales@amu.example',
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
  },
];

export interface SyntheticDemoSeedBundle {
  knowledgeDocs: KnowledgeDoc[];
  intakes: CustomerIntakeRecord[];
  savedOpportunities: SavedOpportunityRecord[];
  interactions: CustomerInteractionRecord[];
  complianceAssessments: SolutionComplianceAssessment[];
  quotationDrafts: AmuQuotationDraft[];
}

export function getAllSyntheticDemoSeedData(): SyntheticDemoSeedBundle {
  return {
    knowledgeDocs: SYNTHETIC_DEMO_KNOWLEDGE_DOCS.map((d) => ({ ...d })),
    intakes: SYNTHETIC_DEMO_INTAKES.map((i) => ({ ...i })),
    savedOpportunities: SYNTHETIC_DEMO_SAVED_OPPORTUNITIES.map((o) => ({
      ...o,
      extractedRequirements: [...o.extractedRequirements],
      relevantProductMatches: o.relevantProductMatches.map((m) => ({ ...m })),
    })),
    interactions: SYNTHETIC_DEMO_INTERACTIONS.map((r) => ({
      ...r,
      tags: r.tags ? [...r.tags] : undefined,
    })),
    complianceAssessments: SYNTHETIC_DEMO_COMPLIANCE_ASSESSMENTS.map((a) => ({
      ...a,
      productIds: [...a.productIds],
      productSkus: [...a.productSkus],
      missingComponents: [...a.missingComponents],
      recommendedActions: [...a.recommendedActions],
      matrixRows: a.matrixRows.map((row) => ({ ...row })),
    })),
    quotationDrafts: SYNTHETIC_DEMO_QUOTATION_DRAFTS.map((d) => ({
      ...d,
      lines: d.lines.map((l) => ({ ...l })),
    })),
  };
}

export async function seedSyntheticWorkflowStateIfEmpty(
  store: SalesWorkflowPersistenceBundle,
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<{
  seeded: boolean;
  reason?: string;
  counts: {
    intakes: number;
    savedOpportunities: number;
    interactions: number;
    complianceAssessments: number;
    quotationDrafts: number;
  };
}> {
  const env = options.env ?? process.env;
  if ((env.AMU_DISABLE_DEMO_SEED || '').trim() === '1') {
    return {
      seeded: false,
      reason: 'AMU_DISABLE_DEMO_SEED=1',
      counts: { intakes: 0, savedOpportunities: 0, interactions: 0, complianceAssessments: 0, quotationDrafts: 0 },
    };
  }
  let mode: string;
  try {
    mode = resolveDataSourceMode(env);
  } catch {
    return {
      seeded: false,
      reason: 'invalid-data-source-mode',
      counts: { intakes: 0, savedOpportunities: 0, interactions: 0, complianceAssessments: 0, quotationDrafts: 0 },
    };
  }
  if (mode !== 'synthetic-demo') {
    return {
      seeded: false,
      reason: `mode=${mode}`,
      counts: { intakes: 0, savedOpportunities: 0, interactions: 0, complianceAssessments: 0, quotationDrafts: 0 },
    };
  }

  const [existingIntakes, existingOpps, existingInteractions, existingAssessments, existingDrafts] =
    await Promise.all([
      store.intakes.listIntakes(),
      store.savedOpportunities.listOpportunities(),
      store.interactions.listInteractions(),
      store.complianceAssessments.listAssessments(),
      store.drafts.listDrafts(),
    ]);

  const hasAnyExisting =
    existingIntakes.length > 0 ||
    existingOpps.length > 0 ||
    existingInteractions.length > 0 ||
    existingAssessments.length > 0 ||
    existingDrafts.length > 0;

  if (hasAnyExisting) {
    return {
      seeded: false,
      reason: 'store-not-empty',
      counts: {
        intakes: existingIntakes.length,
        savedOpportunities: existingOpps.length,
        interactions: existingInteractions.length,
        complianceAssessments: existingAssessments.length,
        quotationDrafts: existingDrafts.length,
      },
    };
  }

  const bundle = getAllSyntheticDemoSeedData();
  for (const intake of bundle.intakes) {
    await store.intakes.saveIntake(intake);
  }
  for (const opp of bundle.savedOpportunities) {
    await store.savedOpportunities.saveOpportunity(opp);
  }
  for (const interaction of bundle.interactions) {
    await store.interactions.saveInteraction(interaction);
  }
  for (const assessment of bundle.complianceAssessments) {
    await store.complianceAssessments.saveAssessment(assessment);
  }
  for (const draft of bundle.quotationDrafts) {
    await store.drafts.saveDraft(draft);
  }

  return {
    seeded: true,
    counts: {
      intakes: bundle.intakes.length,
      savedOpportunities: bundle.savedOpportunities.length,
      interactions: bundle.interactions.length,
      complianceAssessments: bundle.complianceAssessments.length,
      quotationDrafts: bundle.quotationDrafts.length,
    },
  };
}
