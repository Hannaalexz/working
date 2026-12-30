/**
 * Shared plain-language terminology, action labels, button explanations,
 * and workflow guides used across the AMU user interface.
 *
 * Backend API routes, database fields, and internal identifiers remain unchanged.
 */

export const TERMS = {
  customerRequestRfp: 'Customer Request (RFP)',
  salesOpportunity: 'Sales Opportunity',
  requirementsToReview: 'Checklist',
  buildSolution: 'Build a Solution',
  solutionComplianceCheck: 'Solution Compliance Check',
  productCompatibilityCheck: 'Product Compatibility Check',
  supportingDocuments: 'Supporting Documents',
  technicalReviewer: 'Technical Reviewer',
  quotationDraft: 'Quotation Draft',
  officialQuotation: 'Official Quotation',
  sendToOdoo: 'Send to Odoo',
  customerActivityRetention: 'Customer Activity & Retention',
  repeatPurchaseOpportunities: 'Repeat Purchase Opportunities',
  productCodeSku: 'Product Code (SKU)',
  referenceDocumentSearch: 'Reference Document Search',
  demoDataNotice: 'Demo Data – Not Live Business Records',
  aiUnavailableBasicAnalysis: 'AI Unavailable – Basic Analysis Active',
  selectedBranch: 'Selected Department',
} as const;

export const ACTIONS = {
  analyzeOpportunity: 'Analyze Opportunity',
  analyzeAgain: 'Analyze Again',
  checkWebsite: 'Check Website',
  prepareSolution: 'Prepare a Solution',
  startSolution: 'Start Solution',
  openSolutionBuilder: 'Open Solution Builder',
  checkSolutionCompliance: 'Check Solution Compliance',
  saveComplianceResults: 'Save Compliance Results',
  approveTechnicalReview: 'Approve Technical Review',
  requestChanges: 'Request Changes',
  rejectSolution: 'Reject Solution',
  prepareQuotation: 'Prepare Quotation',
  prepareQuotationDraft: 'Prepare Quotation Draft',
  submitForReview: 'Submit for Review',
  confirmAndSendToOdoo: 'Confirm & Send to Odoo',
  createCustomerInOdoo: 'Create Customer in Odoo',
  saveCustomerLead: 'Save Customer Lead',
  checkForExistingCustomer: 'Check for Existing Customer',
  markAsQualifiedLead: 'Mark as Qualified Lead',
  prepareCustomerMessage: 'Prepare Customer Message',
  addCustomerNoteOrReq: 'Add Customer Note or Requirement',
  explainProductSpecs: 'Explain Specifications',
  compareProducts: 'Compare Products',
  buildSolutionWithProduct: 'Add to Solution',
  addToSolution: 'Add to Solution',
  compareProduct: 'Compare Product',
  viewProduct: 'View Product',
  openDocument: 'Open Document',
  uploadOrLinkDocument: 'Upload or Link Document',
  saveOpportunity: 'Save Opportunity',
  checkTenderWebsite: 'Check a Public Tender Website or Feed',
  saveDocument: 'Save Document',
  extractDocAgain: 'Re-read Document',
  updateDocumentSearch: 'Update Document Search',
  askAmuAboutDocs: 'Ask AI About These Documents',
  checkPricingApprovalRules: 'Check Pricing & Approval Rules',
  checkAndSaveQuotationDraft: 'Check & Save Quotation Draft',
  exportSolutionReport: 'Export Solution Report',
  downloadQuotationPdf: 'Download Quotation PDF',
  addUser: 'Add User',
  accessGroups: 'Access Groups',
  defaultRolePermissions: 'Default Role Permissions',
  testConnections: 'Test Connections',
  checkSystemStatus: 'Check System Status',
  saveMyPreferences: 'Save My Preferences',
} as const;

export const ACTION_HINTS = {
  checkSolutionCompliance:
    "Check whether the selected products meet the customer's requirements and work together. Supporting documents are used where available.",
  approveTechnicalReview:
    'Confirm that you have reviewed the technical requirements and supporting evidence.',
  submitForReview:
    'Send this quotation draft for the required internal review.',
  confirmAndSendToOdoo:
    'Submit this approved quotation draft to Odoo. This action may create an official business record.',
  saveCustomerLead:
    'Save this customer information in your department workspace. This does not create a customer in Odoo.',
  saveDocument:
    'Store this document in your department workspace and make its contents searchable.',
  createCustomerInOdoo:
    'Send this qualified lead to Odoo so an official customer record can be created.',
  checkPricingApprovalRules:
    'Check pricing limits, discounts, and required approvals before saving or submitting.',
} as const;

export const WORKFLOW_STEPS = {
  tender: [
    'Find an Opportunity',
    'Analyze the Opportunity',
    'Save Opportunity',
    'Build a Solution',
    'Check Solution Compliance',
    'Complete Technical Review',
    'Prepare Quotation',
    'Check Pricing & Approval Rules',
    'Send to Odoo',
  ],
  customerRfp: [
    'Start a solution',
    'Add customer requirements',
    'Find suitable products',
    'Organize product groups',
    'Technical compliance review',
    'Review the solution',
    'Prepare quotation draft',
  ],
  newCustomer: [
    'Add Customer Lead',
    'Check for Existing Customer',
    'Save Customer Lead',
    'Mark as Qualified Lead',
    'Prepare Quotation Draft or Create Customer in Odoo',
  ],
} as const;
