import { apiRequestJson } from '../lib/firebase.ts';
import type {
  AmuQuotationDraft,
  CustomerDuplicateMatch,
  CustomerIntakeRecord,
  CustomerInteractionRecord,
  CustomerInteractionType,
  CustomerSegment,
} from '../types/enterprise.ts';

export async function listCustomerIntakesApi(branchId?: string): Promise<{
  intakes: CustomerIntakeRecord[];
  durable: boolean;
}> {
  const qs = branchId && branchId !== 'ALL' ? `?branchId=${encodeURIComponent(branchId)}` : '';
  return apiRequestJson(`/api/customer-intakes${qs}`, { method: 'GET' });
}

export async function checkCustomerDuplicatesApi(input: {
  companyName: string;
  contactEmail?: string;
  contactPhone?: string;
  excludeIntakeId?: string;
}): Promise<{
  checkedAt: string;
  matchCount: number;
  highConfidenceCount: number;
  matches: CustomerDuplicateMatch[];
  provenance?: { isSynthetic?: boolean; label?: string };
}> {
  return apiRequestJson('/api/customer-intakes/duplicate-check', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function createCustomerIntakeApi(input: {
  companyName: string;
  segment: CustomerSegment;
  branchId: string;
  contactName?: string;
  contactEmail?: string;
  contactPhone?: string;
  city?: string;
  requirementsSummary: string;
  notes?: string;
  status?: 'draft-intake' | 'qualified';
}): Promise<{
  intake: CustomerIntakeRecord;
  duplicates: CustomerDuplicateMatch[];
  officialOdooRecordCreated: boolean;
}> {
  return apiRequestJson('/api/customer-intakes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateCustomerIntakeApi(
  intakeId: string,
  patch: Partial<{
    companyName: string;
    segment: CustomerSegment;
    contactName: string;
    contactEmail: string;
    contactPhone: string;
    city: string;
    requirementsSummary: string;
    notes: string;
    status: 'draft-intake' | 'qualified' | 'archived';
  }>,
): Promise<{ intake: CustomerIntakeRecord }> {
  return apiRequestJson(`/api/customer-intakes/${encodeURIComponent(intakeId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function confirmCustomerIntakeHandoffApi(
  intakeId: string,
): Promise<{
  intake: CustomerIntakeRecord;
  odooConnected: boolean;
  officialOdooCustomerId: string | null;
  message: string;
}> {
  return apiRequestJson(`/api/customer-intakes/${encodeURIComponent(intakeId)}/confirm-odoo-handoff`, {
    method: 'POST',
    body: JSON.stringify({ confirmHandoff: true }),
  });
}

export async function listCustomerInteractionsApi(params: {
  customerId?: string;
  intakeId?: string;
}): Promise<{ interactions: CustomerInteractionRecord[]; durable: boolean }> {
  const qs = new URLSearchParams();
  if (params.customerId) qs.set('customerId', params.customerId);
  if (params.intakeId) qs.set('intakeId', params.intakeId);
  const query = qs.toString();
  return apiRequestJson(`/api/customer-interactions${query ? `?${query}` : ''}`, { method: 'GET' });
}

export async function createCustomerInteractionApi(input: {
  customerId?: string;
  intakeId?: string;
  branchId: string;
  type: CustomerInteractionType;
  title: string;
  content: string;
  followUpDueDate?: string;
  tags?: string[];
  source?: 'amu-user' | 'amu-ai-advisory';
}): Promise<{ interaction: CustomerInteractionRecord }> {
  return apiRequestJson('/api/customer-interactions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateCustomerInteractionApi(
  id: string,
  patch: {
    title?: string;
    content?: string;
    followUpDueDate?: string;
    followUpCompleted?: boolean;
  },
): Promise<{ interaction: CustomerInteractionRecord }> {
  return apiRequestJson(`/api/customer-interactions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function listQuotationDraftsApi(): Promise<{
  drafts: AmuQuotationDraft[];
  durable: boolean;
}> {
  return apiRequestJson('/api/quotation-drafts', { method: 'GET' });
}

export async function createQuotationDraftApi(input: {
  title?: string;
  branchId: string;
  customerId?: string;
  intakeId?: string;
  paymentTerms?: string;
  discountPct?: number;
  deliveryFee?: number;
  requirementsSnapshot?: string;
  compatibilitySummary?: string;
  notes?: string;
  status?: 'AMU Advisory Draft' | 'Pending Review';
  lines: Array<{ productId?: string; sku?: string; quantity: number; unitPrice?: number; compatibilityNote?: string }>;
}): Promise<{ draft: AmuQuotationDraft }> {
  return apiRequestJson('/api/quotation-drafts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateQuotationDraftApi(
  id: string,
  patch: {
    title?: string;
    paymentTerms?: string;
    discountPct?: number;
    deliveryFee?: number;
    requirementsSnapshot?: string;
    notes?: string;
    status?: 'AMU Advisory Draft' | 'Pending Review';
    lines?: Array<{ productId?: string; sku?: string; quantity: number; unitPrice?: number; compatibilityNote?: string }>;
  },
): Promise<{ draft: AmuQuotationDraft }> {
  return apiRequestJson(`/api/quotation-drafts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteQuotationDraftApi(id: string): Promise<{ deleted: boolean; id: string }> {
  return apiRequestJson(`/api/quotation-drafts/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function confirmQuotationDraftHandoffApi(
  draftId: string,
  acknowledgeCustomerHandoffFirst?: boolean,
): Promise<{
  draft: AmuQuotationDraft;
  odooConnected: boolean;
  officialOdooQuoteRef: string | null;
  officialOdooQuoteId?: number | null;
  deduplicated?: boolean;
  message: string;
}> {
  return apiRequestJson(`/api/quotation-drafts/${encodeURIComponent(draftId)}/confirm-odoo-handoff`, {
    method: 'POST',
    body: JSON.stringify({
      confirmHandoff: true,
      acknowledgeCustomerHandoffFirst: Boolean(acknowledgeCustomerHandoffFirst),
    }),
  });
}
