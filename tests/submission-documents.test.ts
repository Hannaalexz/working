import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSubmissionManifestMarkdown,
  createEmptySubmissionReviews,
  getSubmissionDocOverallStatus,
  getSubmissionPackageSummary,
  isSubmissionDocFullyApproved,
} from '../src/lib/submissionPackage.ts';
import { generateSubmissionDocumentsWithAi } from '../src/server/aiGateway.ts';

test('generateSubmissionDocumentsWithAi generates all 5 grounded deterministic drafts when live AI is unavailable', async () => {
  const result = await generateSubmissionDocumentsWithAi({
    sourceType: 'tender',
    title: 'Head Office Network & Printing Tender',
    organization: 'Ministry of Innovation',
    reference: 'TND-2026-042',
    deadline: '2027-01-15',
    preparedByName: 'Hanna Alex',
    complianceStatus: 'Compliant',
    compatibilityStatus: 'Compatible',
    powerSummary: '420W total load · 1000W UPS capacity',
    rackSummary: '4U required / 12U available',
    items: [
      {
        productId: 'prod-1',
        sku: 'PRT-3100-DESK',
        name: 'Desktop Duplex Color Printer',
        brand: 'AMU Print',
        model: '3100-D',
        category: 'Printer',
        quantity: 4,
        groupName: 'Main Equipment',
        isOptional: false,
        warrantyMonths: 24,
        specsSummary: 'Duplex color laser, Ethernet, low standby draw',
      },
    ],
    requirements: [
      {
        code: 'REQ-01',
        title: 'Duplex Color Printing',
        specification: 'Provide 4 desktop duplex color printers with 2-year warranty.',
        mandatory: true,
        reviewStatus: 'confirmed',
      },
    ],
    supportingDocTitles: ['PRT-3100-DESK Datasheet'],
    isSynthetic: true,
  });

  assert.equal(result.analysisMode, 'deterministic-fallback');
  assert.equal(result.documents.length, 5);
  const types = result.documents.map((d) => d.type).sort();
  assert.deepEqual(types, [
    'boq-schedule',
    'compliance-matrix',
    'cover-letter',
    'solution-architecture',
    'technical-proposal',
  ]);
  for (const doc of result.documents) {
    assert.ok(doc.content.length > 80, `${doc.type} should contain substantial draft text`);
    assert.equal(isSubmissionDocFullyApproved(doc), false);
    assert.equal(getSubmissionDocOverallStatus(doc), 'draft');
  }

  const matrix = result.documents.find((d) => d.type === 'compliance-matrix')!;
  assert.match(matrix.content, /REQ-01/);
  assert.match(matrix.content, /PRT-3100-DESK/);

  const boq = result.documents.find((d) => d.type === 'boq-schedule')!;
  assert.match(boq.content, /PRT-3100-DESK/);
  assert.match(boq.content.toLowerCase(), /no official quotation|no quotation|non-priced/);
});

test('approval gates require all three sign-offs and reset when edited after approval', () => {
  const baseDoc = {
    id: 'doc-1',
    type: 'technical-proposal' as const,
    title: 'Technical Proposal',
    description: 'Proposal narrative',
    includedInPackage: true,
    version: 1,
    content: '# Proposal',
    analysisMode: 'deterministic-fallback' as const,
    generatedAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    reviews: createEmptySubmissionReviews(),
    comments: [],
  };

  assert.equal(isSubmissionDocFullyApproved(baseDoc), false);
  assert.equal(getSubmissionDocOverallStatus(baseDoc), 'draft');

  const partialDoc = {
    ...baseDoc,
    reviews: {
      ...baseDoc.reviews,
      technical: { status: 'approved' as const, reviewerName: 'Eng Lead' },
    },
  };
  assert.equal(isSubmissionDocFullyApproved(partialDoc), false);
  assert.equal(getSubmissionDocOverallStatus(partialDoc), 'in-review');

  const approvedDoc = {
    ...baseDoc,
    reviews: {
      technical: { status: 'approved' as const, reviewerName: 'Eng Lead' },
      commercial: { status: 'approved' as const, reviewerName: 'Sales Lead' },
      management: { status: 'approved' as const, reviewerName: 'Director' },
    },
  };
  assert.equal(isSubmissionDocFullyApproved(approvedDoc), true);
  assert.equal(getSubmissionDocOverallStatus(approvedDoc), 'approved');
  assert.equal(getSubmissionPackageSummary([approvedDoc]).readyForFinalExport, true);

  const editedAfterApproval = {
    ...approvedDoc,
    editedSinceApproval: true,
  };
  assert.equal(isSubmissionDocFullyApproved(editedAfterApproval), false);
  assert.equal(getSubmissionPackageSummary([editedAfterApproval]).readyForFinalExport, false);

  const approvedManifest = buildSubmissionManifestMarkdown(
    { solutionTitle: 'Test Tender', sourceType: 'tender' },
    [approvedDoc, partialDoc],
    true,
  );
  assert.match(approvedManifest, /Technical Proposal/);
  assert.match(approvedManifest, /Approved documents only/);
});
