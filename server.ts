import 'dotenv/config';
import { assigned, readProfiles, registerAgentDirectory } from './src/server/agentDirectory.ts';
import { isAgentKey, questionOwner, SPECIALISTS } from './src/lib/agents.ts';
import { registerCatalog, withLocalCatalog } from './src/server/localCatalog.ts';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import http from 'node:http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { computeEnterpriseMetricsSummary } from './src/engines/businessMetrics.ts';
import {
  buildCustomerIntelligence,
  buildSalesCopilotOpportunities,
  filterCustomerIntelligenceForPermissions,
} from './src/engines/customerIntelligence.ts';
import {
  analyzeInventoryItem,
  buildDemandInventoryIntelligence,
  type ForecastHorizon,
} from './src/engines/forecasting.ts';
import {
  buildCombinedForecast,
  type ExternalSignalCategory,
} from './src/engines/combinedForecast.ts';
import {
  addCustomExternalSignal,
  deleteCustomExternalSignal,
  getExternalForecastState,
  runLiveExternalMarketAnalysis,
} from './src/server/externalForecastService.ts';
import {
  buildInstalledBaseIntelligence,
  calculateQuotationDeterministic,
} from './src/engines/pricingAndAssets.ts';
import {
  AiConfigError,
  analyzeOpportunityIntelligence,
  prepareSolutionWithAi,
  generateSubmissionDocumentsWithAi,
  reviseSubmissionDocumentWithAi,
  generateExecutiveBriefing,
  generatePersonalizedOutreach,
  resolvePrimaryModelId,
  runEnterpriseAssistantChat,
  type AiInteractionClient,
} from './src/server/aiGateway.ts';
import {
  BranchAccessDeniedError,
  defaultDomainDataSource,
  filterDatasetByBranchScope,
  filterInventoryHealthForPermissions,
  filterPricingResultForPermissions,
  filterWorkspaceDataset,
  type DomainDataset,
  type DomainDataSource,
} from './src/server/domainDataSource.ts';
import { OdooConnectionError } from './src/server/odooClient.ts';
import {
  extractSanitizationHintsFromEnv,
  OdooConfigError,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
} from './src/server/odooConfig.ts';
import {
  buildIntegrationDiagnostics,
  createConfiguredDomainDataSource,
} from './src/server/odooDataSource.ts';
import {
  handoffDraftToOdooQuotation,
  isOdooQuotationHandoffEnabled,
} from './src/server/odooQuotationHandoff.ts';
import {
  normalizeDepartmentId,
} from './src/lib/departments.ts';
import {
  isValidConfiguredDepartmentId,
  registerDepartmentDirectory,
} from './src/server/departmentDirectory.ts';
import {
  adminAuth,
  AuthActionError,
  AuthPersistenceUnavailableError,
  bootstrapSystemAdminWithSecret,
  claimFirstAdminIfNoneAsync,
  getAuthPersistenceStatus,
  isBranchAuthorized,
  isExplicitProvisioningRequired,
  listServerAmuGroupsAsync,
  listServerUserDirectoryAsync,
  provisionServerUserByEmailAsync,
  queryServerAuthAuditEvents,
  recordBranchDenialAudit,
  recordSecurityAuditEvent,
  requireAnyAgent,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  requireRole,
  resolveServerAuthContextAsync,
  saveServerAmuGroupAsync,
  setOwnInitialDepartmentAsync,
  setServerUserAssignmentAsync,
  verifyAnyBearerToken,
  type AuthRequest,
} from './src/server/authMiddleware.ts';
import { registerEmailAuthRoutes } from './src/server/emailAuth.ts';
import {
  DocumentExtractionError,
  DocumentValidationError,
} from './src/rag/ingestion.ts';
import {
  isDocumentAuthorized,
  KnowledgeConflictError,
  type KnowledgeService,
} from './src/rag/knowledgeService.ts';
import {
  getKnowledgeBackendKind,
  getServerKnowledgeService,
} from './src/rag/runtimeKnowledgeStore.ts';
import {
  checkPostgresHealth,
  getSharedPostgresPool,
  isPostgresConfigured,
} from './src/server/db/postgresPool.ts';
import { PostgresSyntheticDomainDataSource } from './src/server/postgresDomainDataSource.ts';
import { PostgresUserWorkspaceStore } from './src/server/postgresUserWorkspaceAdapter.ts';
import {
  EnterpriseRole,
  type AmuQuotationDraft,
  type AmuQuotationDraftLine,
  type CustomerIntakeRecord,
  type CustomerInteractionRecord,
  type CustomerInteractionType,
  type CustomerSegment,
  type DocumentProductAssociation,
  type ExtractedRequirementItem,
  type KnowledgeCategory,
  type KnowledgeDoc,
  type KnowledgeDocumentScope,
  type KnowledgeResourceGroup,
  type SolutionComplianceAssessment,
  SAVED_OPPORTUNITY_STATUSES,
  type DiscoveredOpportunityRecord,
  type ExternalOpportunitySourceType,
  type OpportunityPriority,
  type SavedOpportunityRecord,
  type SavedOpportunityStatus,
} from './src/types/enterprise.ts';
import {
  createWorkflowId,
  findCustomerDuplicates,
  generateNextDraftNumber,
  getSalesWorkflowPersistence,
  redactDraftForPermissions,
  redactIntakeForPermissions,
  redactInteractionForPermissions,
} from './src/server/salesWorkflowRepository.ts';
import {
  evaluateMultiProductCompliance,
  validateSolutionCompatibility,
} from './src/engines/productIntelligence.ts';
import { classifyRfpOrRfq } from './src/lib/documentMetadata.ts';
import { deriveResourceGroup } from './src/rag/documentIntelligence.ts';
import { computeWorkspaceNotifications } from './src/engines/notifications.ts';
import {
  checkPublicOpportunitySources,
  discoverOpportunitiesFromPublicUrl,
  discoverPublicOpportunities,
  getOpportunitySourcesWithStatus,
  isSafePublicUrl,
  sanitizeExternalLink,
} from './src/server/opportunityDiscovery.ts';
import {
  SYNTHETIC_DEMO_KNOWLEDGE_DOCS,
  seedSyntheticWorkflowStateIfEmpty,
} from './src/server/syntheticDemoSeed.ts';

const VALID_KNOWLEDGE_CATEGORIES: readonly KnowledgeCategory[] = [
  'Product Manual',
  'Warranty Policy',
  'Pricing Policy',
  'Service SOP',
  'Sales Playbook',
  'Product Datasheet',
  'Installation Guide',
  'Troubleshooting Guide',
  'Product Catalogue',
  'Technical Certificate',
  'Technical Standard',
  'General Reference',
  'Other',
  'Customer RFP',
  'Customer RFQ',
  'Customer Requirements',
  'Clarification Document',
];

const VALID_DOCUMENT_SCOPES: readonly KnowledgeDocumentScope[] = [
  'general-reference',
  'product-category',
  'multiple-products',
  'specific-product',
  'supplier-portfolio',
];

const VALID_RESOURCE_GROUPS: readonly KnowledgeResourceGroup[] = [
  'product-docs',
  'commercial-resources',
  'customer-requirements',
];

function parseStringArrayField(raw: unknown): string[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string')) return null;
  return Array.from(new Set(raw.map((v) => v.trim()).filter(Boolean))).slice(0, 100);
}

function parseProductAssociationsField(
  raw: unknown,
  actor?: { uid: string; name: string },
): DocumentProductAssociation[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const now = new Date().toISOString();
  const results: DocumentProductAssociation[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!isPlainObject(item)) return null;
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    if (!productId) return null;
    const assocType =
      item.associationType === 'primary' ||
      item.associationType === 'applicable' ||
      item.associationType === 'reference' ||
      item.associationType === 'mentioned'
        ? item.associationType
        : 'applicable';
    const verStatus =
      item.verificationStatus === 'verified' ||
      item.verificationStatus === 'suggested' ||
      item.verificationStatus === 'rejected'
        ? item.verificationStatus
        : 'suggested';
    results.push({
      productId,
      sku: typeof item.sku === 'string' ? item.sku.trim() || undefined : undefined,
      productName: typeof item.productName === 'string' ? item.productName.trim() || undefined : undefined,
      associationType: assocType,
      verificationStatus: verStatus,
      verifiedByUid:
        verStatus === 'verified' || verStatus === 'rejected'
          ? (typeof item.verifiedByUid === 'string' ? item.verifiedByUid : actor?.uid)
          : undefined,
      verifiedByName:
        verStatus === 'verified' || verStatus === 'rejected'
          ? (typeof item.verifiedByName === 'string' ? item.verifiedByName : actor?.name)
          : undefined,
      verifiedAt:
        verStatus === 'verified' || verStatus === 'rejected'
          ? (typeof item.verifiedAt === 'string' ? item.verifiedAt : now)
          : undefined,
      confidenceNote:
        typeof item.confidenceNote === 'string' ? item.confidenceNote.slice(0, 300) : undefined,
    });
  }
  return results;
}


function sanitizeServerOdooError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? 'Odoo connection error');
  return sanitizeOdooErrorText(raw, extractSanitizationHintsFromEnv(process.env));
}

function findUnexpectedFields(body: Record<string, unknown>, allowedKeys: readonly string[]): string[] {
  const allowed = new Set(allowedKeys);
  return Object.keys(body).filter((key) => !allowed.has(key));
}

function decodeBase64Payload(raw: unknown): Buffer | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new DocumentValidationError('fileBase64 must be a base64-encoded string.');
  }
  const cleanB64 = raw.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleanB64) return undefined;
  if (cleanB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
    throw new DocumentValidationError('Malformed base64 file payload.');
  }
  return Buffer.from(cleanB64, 'base64');
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function shouldUsePostgresCatalog(env: NodeJS.ProcessEnv = process.env): boolean {
  const mode = (env.AMU_DATA_SOURCE_MODE || 'synthetic-demo').trim().toLowerCase();
  if (mode !== 'synthetic-demo' && mode !== '') return false;
  if (!isPostgresConfigured(env)) return false;
  const dataBackend = (env.AMU_DATA_BACKEND || '').trim().toLowerCase();
  if (dataBackend === 'postgres') return true;
  if (dataBackend === 'synthetic-memory' || dataBackend === 'memory') return false;
  const authStore = (env.AMU_AUTH_STORE || '').trim().toLowerCase();
  return authStore !== 'file' && authStore !== 'memory-test';
}

export function registerAuthAndWorkspaceRoutes(
  app: express.Express,
  deps: {
    authMiddleware?: express.RequestHandler;
    dataSource?: DomainDataSource;
    bootstrapLimiter?: express.RequestHandler;
    knowledgeService?: KnowledgeService;
  } = {},
) {
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const resolveDataSource = (): DomainDataSource => {
    if (deps.dataSource) return withLocalCatalog(deps.dataSource);
    const syntheticBase = shouldUsePostgresCatalog(process.env)
      ? new PostgresSyntheticDomainDataSource(getSharedPostgresPool(process.env))
      : defaultDomainDataSource;
    return withLocalCatalog(createConfiguredDomainDataSource(syntheticBase));
  };
  registerCatalog(app, authMiddleware, resolveDataSource);
  registerAgentDirectory(app, authMiddleware);
  registerDepartmentDirectory(app, {
    auth: authMiddleware,
    requireAdmin: requirePermission('manageUsersAndIntegrations'),
    listUsers: () => listServerUserDirectoryAsync(500),
    recordAudit: recordSecurityAuditEvent,
  });
  registerEmailAuthRoutes(app);
  const bootstrapLimiter =
    deps.bootstrapLimiter ??
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many administrator bootstrap attempts. Please wait before retrying.' },
    });

  app.post('/api/auth/register-department', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: Sign in required to select your department.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Unauthorized: Missing session token.' });
      return;
    }
    let decoded: { uid: string; email?: string; name?: string };
    try {
      decoded = await verifyAnyBearerToken(token);
    } catch {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
      return;
    }
    if (!decoded.uid || !decoded.email) {
      res.status(403).json({ error: 'A valid account email is required to register your department.' });
      return;
    }
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim()
        : decoded.name;
    try {
      const result = await setOwnInitialDepartmentAsync({
        uid: decoded.uid,
        email: decoded.email,
        displayName,
        departmentId: req.body?.departmentId,
      });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof AuthActionError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      if (error instanceof AuthPersistenceUnavailableError) {
        res.status(503).json({ error: error.message });
        return;
      }
      res.status(500).json({ error: 'Could not save your department selection right now.' });
    }
  });

  app.get('/api/auth/me', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    let activeAuthContext = req.authContext;
    if (
      activeAuthContext.role !== EnterpriseRole.SYSTEM_ADMIN &&
      !isExplicitProvisioningRequired() &&
      req.user
    ) {
      try {
        const promoted = await claimFirstAdminIfNoneAsync({
          uid: activeAuthContext.uid,
          email: activeAuthContext.email,
          displayName: activeAuthContext.displayName,
        });
        if (promoted) {
          activeAuthContext = await resolveServerAuthContextAsync(req.user);
          req.authContext = activeAuthContext;
        }
      } catch (err) {
        if (err instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: err.message });
          return;
        }
      }
    }
    const needsDepartmentSelection =
      !activeAuthContext.allowAllBranches && !activeAuthContext.departmentSelected;
    res.json({
      authContext: activeAuthContext,
      needsDepartmentSelection,
    });
  });

  async function loadAuthorizedFilteredDataset(
    req: AuthRequest,
    rawBranch: unknown,
    includeManagedKnowledge: boolean,
  ): Promise<{
    authContext: NonNullable<AuthRequest['authContext']>;
    filtered: ReturnType<typeof filterWorkspaceDataset>;
    scoped: DomainDataset;
  } | { status: number; body: Record<string, unknown> }> {
    if (!req.authContext) {
      return { status: 401, body: { error: 'Unauthorized: Verified server auth context missing.' } };
    }
    if (rawBranch !== undefined && typeof rawBranch !== 'string') {
      return { status: 400, body: { error: 'Department filter parameter must be a string.' } };
    }
    const rawClean = typeof rawBranch === 'string' && rawBranch.trim() ? rawBranch.trim() : '';
    const requestedBranchId = rawClean ? normalizeDepartmentId(rawClean) : undefined;
    if (requestedBranchId && !isBranchAuthorized(req.authContext, requestedBranchId)) {
      recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, requestedBranchId);
      return {
        status: 403,
        body: {
          error: `Forbidden: Department '${requestedBranchId}' is outside your authorized department group.`,
        },
      };
    }

    const activeSource = resolveDataSource();
    const dataset = await activeSource.loadDomainDataset(req.authContext);
    let mergedDataset = dataset;
    if (includeManagedKnowledge) {
      const knowledgeSvc = await (deps.knowledgeService
        ? Promise.resolve(deps.knowledgeService)
        : getServerKnowledgeService());
      if (dataset.knowledgeDocs.length > 0 && !dataset.provenance.isSynthetic) {
        await knowledgeSvc.syncOdooKnowledgeDocs(dataset.knowledgeDocs);
      }
      const managedDocs = await knowledgeSvc.listAuthorizedDocuments(
        req.authContext,
        requestedBranchId,
      );
      const mergedById = new Map<string, KnowledgeDoc>();
      for (const doc of managedDocs) mergedById.set(doc.id, doc);
      for (const doc of dataset.knowledgeDocs) {
        if (!mergedById.has(doc.id)) mergedById.set(doc.id, doc);
      }
      mergedDataset = {
        ...dataset,
        knowledgeDocs: Array.from(mergedById.values()),
      };
    }

    const scoped = filterDatasetByBranchScope(mergedDataset, req.authContext, requestedBranchId);
    const filtered = filterWorkspaceDataset(scoped, req.authContext);
    return { authContext: req.authContext, filtered, scoped };
  }

  app.get('/api/workspace', authMiddleware, async (req: AuthRequest, res) => {
    try {
      const resolved = await loadAuthorizedFilteredDataset(req, req.query.branchId, true);
      if ('status' in resolved) {
        res.status(resolved.status).json(resolved.body);
        return;
      }
      res.json({
        ...resolved.filtered,
        metricsSummary: computeEnterpriseMetricsSummary(
          resolved.filtered,
          resolved.authContext.permissions,
        ),
      });
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Failed to load filtered workspace data:', error);
      res.status(500).json({ error: 'Failed to load authorized workspace data.' });
    }
  });

  app.get(
    '/api/customer-intelligence',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
    try {
      const resolved = await loadAuthorizedFilteredDataset(req, req.query.branchId, false);
      if ('status' in resolved) {
        res.status(resolved.status).json(resolved.body);
        return;
      }

      const intelligence = buildCustomerIntelligence(resolved.scoped);
      res.json({
        ...filterCustomerIntelligenceForPermissions(
          intelligence,
          resolved.authContext.permissions,
        ),
        redactions: {
          customerPiiRedacted: !resolved.authContext.permissions.viewCustomerPii,
          customerFinancialsRedacted: !resolved.authContext.permissions.viewCostsAndMargins,
        },
      });
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Failed to build customer intelligence:', error);
      res.status(500).json({ error: 'Failed to build authorized customer intelligence.' });
    }
  });

  app.get(
    '/api/analytics/summary',
    authMiddleware,
    requireAnyAgent('executive', 'sales', 'inventory'),
    async (req: AuthRequest, res) => {
    try {
      const resolved = await loadAuthorizedFilteredDataset(req, req.query.branchId, false);
      if ('status' in resolved) {
        res.status(resolved.status).json(resolved.body);
        return;
      }
      const summary = computeEnterpriseMetricsSummary(
        resolved.filtered,
        resolved.authContext.permissions,
      );
      res.json({
        branchScope: typeof req.query.branchId === 'string' && req.query.branchId.trim()
          ? req.query.branchId.trim()
          : 'all-authorized',
        viewerRole: resolved.authContext.role,
        summary,
      });
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Failed to compute analytics summary:', error);
      res.status(500).json({ error: 'Failed to compute analytics summary.' });
    }
  });

  app.get(
    '/api/audit-logs',
    authMiddleware,
    requirePermission('viewAuditLogs'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const events = await queryServerAuthAuditEvents({
          authContext: req.authContext,
          limit: 150,
        });
        const persistence = getAuthPersistenceStatus();
        res.json({
          auditLogs: events.map((ev) => ({
            id: ev.id,
            actorUid: ev.actorUid,
            actorEmail: ev.actorEmail,
            actorRole: ev.actorRole,
            targetUid: ev.targetUid,
            category: ev.category,
            action: ev.action,
            outcome: ev.outcome,
            entityType: ev.category,
            entityId: ev.resourceId || ev.path,
            branchId: ev.branchId,
            summary: ev.detail,
            metadata: ev.metadata,
            createdAt: ev.timestamp,
          })),
          source: 'server-security-audit',
          persistence,
        });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        console.error('Failed to query server audit logs:', error);
        res.status(500).json({ error: 'Failed to load server security audit logs.' });
      }
    },
  );

  app.get(
    '/api/admin/users',
    authMiddleware,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const [users, groups] = await Promise.all([
          listServerUserDirectoryAsync(200),
          listServerAmuGroupsAsync(),
        ]);
        res.json({
          users,
          groups,
          persistence: getAuthPersistenceStatus(),
        });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        console.error('Failed to load server user directory:', error);
        res.status(500).json({ error: 'Failed to load server user directory.' });
      }
    },
  );

  app.post(
    '/api/admin/users',
    authMiddleware,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'email',
          'displayName',
          'groupIds',
          'branchId',
          'allowedBranchIds',
          'active',
          'reason',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported request field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const { email, displayName, groupIds, branchId, allowedBranchIds, active, reason } = req.body;
        if (typeof email !== 'string' || !email.trim()) {
          res.status(400).json({ error: 'A valid employee email address is required.' });
          return;
        }
        if (!Array.isArray(groupIds) || groupIds.length === 0 || groupIds.some((g) => typeof g !== 'string')) {
          res.status(400).json({ error: 'At least one access groupId must be selected.' });
          return;
        }
        if (typeof reason !== 'string' || reason.trim().length < 3) {
          res.status(400).json({ error: 'A clear audit reason (min 3 characters) is required.' });
          return;
        }
        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string.' });
          return;
        }
        if (
          allowedBranchIds !== undefined &&
          (!Array.isArray(allowedBranchIds) || allowedBranchIds.some((b) => typeof b !== 'string'))
        ) {
          res.status(400).json({ error: 'allowedBranchIds must be an array of strings.' });
          return;
        }
        if (active !== undefined && typeof active !== 'boolean') {
          res.status(400).json({ error: 'active must be a boolean.' });
          return;
        }
        const resolvedBranchId =
          typeof branchId === 'string' && branchId.trim()
            ? normalizeDepartmentId(branchId)
            : undefined;
        if (resolvedBranchId && !isValidConfiguredDepartmentId(resolvedBranchId)) {
          res.status(400).json({ error: `Department '${branchId}' is not an active configured department.` });
          return;
        }
        const resolvedAllowedBranchIds = Array.isArray(allowedBranchIds)
          ? (allowedBranchIds as string[]).map((b) => normalizeDepartmentId(b))
          : undefined;
        if (resolvedAllowedBranchIds?.some((b) => !isValidConfiguredDepartmentId(b))) {
          res.status(400).json({ error: 'One or more selected departments are not active configured departments.' });
          return;
        }

        const assignment = await provisionServerUserByEmailAsync({
          email,
          displayName: typeof displayName === 'string' ? displayName : undefined,
          groupIds: groupIds as string[],
          branchId: resolvedBranchId,
          allowedBranchIds: resolvedAllowedBranchIds,
          active: typeof active === 'boolean' ? active : true,
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          reason,
        });
        res.status(201).json({ assignment });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        if (error instanceof AuthActionError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to provision workspace user:', error);
        res.status(500).json({ error: 'Failed to provision workspace user.' });
      }
    },
  );

  app.get(
    '/api/admin/groups',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const groups = await listServerAmuGroupsAsync();
        res.json({ groups, persistence: getAuthPersistenceStatus() });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        console.error('Failed to list access groups:', error);
        res.status(500).json({ error: 'Failed to list access groups.' });
      }
    },
  );

  app.post(
    '/api/admin/groups',
    authMiddleware,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'name',
          'description',
          'baseRole',
          'allowedAgents',
          'permissions',
          'allowAllBranches',
          'reason',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported request field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const group = await saveServerAmuGroupAsync({
          name: req.body.name,
          description: req.body.description,
          baseRole: req.body.baseRole,
          allowedAgents: req.body.allowedAgents,
          permissions: req.body.permissions,
          allowAllBranches: req.body.allowAllBranches,
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          reason: typeof req.body.reason === 'string' ? req.body.reason : undefined,
        });
        res.status(201).json({ group });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        if (error instanceof AuthActionError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to create access group:', error);
        res.status(500).json({ error: 'Failed to create access group.' });
      }
    },
  );

  app.put(
    '/api/admin/groups/:id',
    authMiddleware,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'name',
          'description',
          'baseRole',
          'allowedAgents',
          'permissions',
          'allowAllBranches',
          'reason',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported request field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const groupId = String(req.params.id || '').trim();
        const group = await saveServerAmuGroupAsync({
          id: groupId,
          name: req.body.name,
          description: req.body.description,
          baseRole: req.body.baseRole,
          allowedAgents: req.body.allowedAgents,
          permissions: req.body.permissions,
          allowAllBranches: req.body.allowAllBranches,
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          reason: typeof req.body.reason === 'string' ? req.body.reason : undefined,
        });
        res.json({ group });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        if (error instanceof AuthActionError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to update access group:', error);
        res.status(500).json({ error: 'Failed to update access group.' });
      }
    },
  );

  app.put(
    '/api/admin/users/:uid/assignment',
    authMiddleware,
    requireRole(EnterpriseRole.SYSTEM_ADMIN),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'email',
          'displayName',
          'role',
          'groupIds',
          'branchId',
          'allowedBranchIds',
          'active',
          'reason',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}.`,
          });
          return;
        }

        const targetUid = String(req.params.uid || '').trim();
        const { email, displayName, role, groupIds, branchId, allowedBranchIds, active, reason } = req.body;
        if (!targetUid || typeof email !== 'string' || !email.trim()) {
          res.status(400).json({ error: 'Target uid and email are required.' });
          return;
        }
        const hasGroupIds =
          Array.isArray(groupIds) && groupIds.length > 0 && groupIds.every((g) => typeof g === 'string');
        if (groupIds !== undefined && !hasGroupIds) {
          res.status(400).json({ error: 'groupIds must be a non-empty array of group IDs when provided.' });
          return;
        }
        if (!hasGroupIds && (typeof role !== 'string' || !Object.values(EnterpriseRole).includes(role as EnterpriseRole))) {
          res.status(400).json({ error: 'Valid enterprise role or groupIds is required.' });
          return;
        }
        if (typeof reason !== 'string' || reason.trim().length < 3) {
          res.status(400).json({ error: 'A clear audit reason (min 3 characters) is required.' });
          return;
        }
        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string.' });
          return;
        }
        if (
          allowedBranchIds !== undefined &&
          (!Array.isArray(allowedBranchIds) || allowedBranchIds.some((b) => typeof b !== 'string'))
        ) {
          res.status(400).json({ error: 'allowedBranchIds must be an array of strings.' });
          return;
        }
        if (active !== undefined && typeof active !== 'boolean') {
          res.status(400).json({ error: 'active must be a boolean.' });
          return;
        }
        const resolvedBranchId =
          typeof branchId === 'string' && branchId.trim()
            ? normalizeDepartmentId(branchId)
            : undefined;
        if (resolvedBranchId && !isValidConfiguredDepartmentId(resolvedBranchId, { allowInactive: true })) {
          res.status(400).json({ error: `Department '${branchId}' does not match any configured department.` });
          return;
        }
        const resolvedAllowedBranchIds = Array.isArray(allowedBranchIds)
          ? (allowedBranchIds as string[]).map((b) => normalizeDepartmentId(b))
          : undefined;
        if (resolvedAllowedBranchIds?.some((b) => !isValidConfiguredDepartmentId(b, { allowInactive: true }))) {
          res.status(400).json({ error: 'One or more selected departments do not match any configured department.' });
          return;
        }

        const updated = await setServerUserAssignmentAsync({
          uid: targetUid,
          email,
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: typeof role === 'string' ? (role as EnterpriseRole) : undefined,
          groupIds: hasGroupIds ? (groupIds as string[]) : undefined,
          branchId: resolvedBranchId,
          allowedBranchIds: resolvedAllowedBranchIds,
          active: typeof active === 'boolean' ? active : undefined,
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          reason,
        });
        res.json({ assignment: updated });
      } catch (error) {
        if (error instanceof AuthPersistenceUnavailableError) {
          res.status(503).json({ error: error.message });
          return;
        }
        if (error instanceof AuthActionError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to update user role assignment:', error);
        res.status(500).json({ error: 'Failed to update server user assignment.' });
      }
    },
  );

  app.post('/api/admin/bootstrap', bootstrapLimiter, authMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const headerSecret = req.headers['x-admin-bootstrap-secret'];
      const suppliedSecret = typeof headerSecret === 'string' ? headerSecret : '';
      if (!suppliedSecret.trim()) {
        res.status(400).json({ error: 'Missing X-Admin-Bootstrap-Secret header.' });
        return;
      }

      const assignment = await bootstrapSystemAdminWithSecret({
        uid: req.authContext.uid,
        email: req.authContext.email,
        displayName: req.authContext.displayName,
        suppliedSecret,
      });
      res.json({ assignment });
    } catch (error) {
      if (error instanceof AuthPersistenceUnavailableError) {
        res.status(503).json({ error: error.message });
        return;
      }
      if (error instanceof AuthActionError) {
        res.status(error.statusCode).json({ error: error.message });
        return;
      }
      console.error('Admin bootstrap failed:', error);
      res.status(500).json({ error: 'Administrator bootstrap failed.' });
    }
  });

  app.get(
    '/api/integrations/health',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const probe = req.query.probe === 'true';
        const activeSource = resolveDataSource();
        const diagnostics = await buildIntegrationDiagnostics(activeSource, { probe });
        res.json(diagnostics);
      } catch (error) {
        if (error instanceof OdooConfigError || error instanceof OdooConnectionError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeServerOdooError(error),
            code: error.code,
          });
          return;
        }
        console.error('Failed to run integration diagnostics:', error);
        res.status(500).json({ error: 'Failed to inspect integration diagnostics.' });
      }
    },
  );
}

export function registerSecuredApiRoutes(
  app: express.Express,
  deps: {
    authMiddleware?: express.RequestHandler;
    dataSource?: DomainDataSource;
    aiLimiter?: express.RequestHandler;
    aiClientOverride?: AiInteractionClient;
    knowledgeService?: KnowledgeService;
  } = {},
) {
  const authMiddleware = deps.authMiddleware ?? requireAuth;
  const resolveDataSource = (): DomainDataSource => {
    if (deps.dataSource) return withLocalCatalog(deps.dataSource);
    const syntheticBase = shouldUsePostgresCatalog(process.env)
      ? new PostgresSyntheticDomainDataSource(getSharedPostgresPool(process.env))
      : defaultDomainDataSource;
    return withLocalCatalog(createConfiguredDomainDataSource(syntheticBase));
  };
  const resolveKnowledgeService = (): Promise<KnowledgeService> =>
    deps.knowledgeService ? Promise.resolve(deps.knowledgeService) : getServerKnowledgeService();
  const aiLimiterMiddleware: express.RequestHandler =
    deps.aiLimiter ?? ((_req, _res, next) => next());

  function parseOptionalQueryString(
    value: unknown,
    fieldName: string,
  ): { ok: true; value?: string } | { ok: false; error: string } {
    if (value === undefined) return { ok: true, value: undefined };
    if (typeof value !== 'string') {
      return { ok: false, error: `${fieldName} query parameter must be a single string.` };
    }
    const trimmed = value.trim();
    return { ok: true, value: trimmed || undefined };
  }

  app.get(
    '/api/installed-base/intelligence',
    authMiddleware,
    requireAnyAgent('assets', 'executive'),
    async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const parsedBranch = parseOptionalQueryString(req.query.branchId, 'branchId');
      if (!parsedBranch.ok) {
        res.status(400).json({ error: parsedBranch.error });
        return;
      }
      const branchId = parsedBranch.value;
      if (branchId && !isBranchAuthorized(req.authContext, branchId)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
        res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
        return;
      }
      const attentionValue =
        req.query.attentionDays === undefined ? 90 : Number(req.query.attentionDays);
      if (!Number.isInteger(attentionValue) || attentionValue < 1 || attentionValue > 365) {
        res.status(400).json({ error: 'attentionDays must be an integer from 1 to 365.' });
        return;
      }
      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const scoped = filterDatasetByBranchScope(dataset, req.authContext, branchId);
      const filtered = filterWorkspaceDataset(scoped, req.authContext);
      const intelligence = buildInstalledBaseIntelligence({
        assets: filtered.assets,
        serviceRecords: filtered.serviceRecords,
        products: filtered.products,
        customers: filtered.customers,
        provenance: scoped.provenance,
        permissions: req.authContext.permissions,
        attentionDays: attentionValue,
      });
      res.json(intelligence);
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Installed-base intelligence failed:', error);
      res.status(500).json({ error: 'Failed to compute authorized installed-base intelligence.' });
    }
  });

  app.get(
    '/api/sales-copilot/opportunities',
    authMiddleware,
    requireAnyAgent('sales', 'customer', 'executive'),
    async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const parsedBranch = parseOptionalQueryString(req.query.branchId, 'branchId');
      if (!parsedBranch.ok) {
        res.status(400).json({ error: parsedBranch.error });
        return;
      }
      const branchId = parsedBranch.value;
      if (branchId && !isBranchAuthorized(req.authContext, branchId)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
        res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
        return;
      }
      const resolved = await resolveDataSource().loadDomainDataset(req.authContext);
      const scoped = filterDatasetByBranchScope(resolved, req.authContext, branchId);
      const intelligence = buildCustomerIntelligence(scoped);
      const filtered = filterCustomerIntelligenceForPermissions(
        intelligence,
        req.authContext.permissions,
      );
      res.json({
        provenance: scoped.provenance,
        opportunities: buildSalesCopilotOpportunities(filtered),
        branchScope: {
          requestedBranchId: branchId ?? null,
          authorizedBranchIds: req.authContext.allowAllBranches
            ? scoped.branches.map((branch) => branch.id)
            : [...req.authContext.allowedBranchIds],
        },
        advisoryOnly: true,
      });
    } catch (error) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
          mode: 'odoo-readonly',
        });
        return;
      }
      console.error('Sales Copilot opportunity analysis failed:', error);
      res.status(500).json({ error: 'Failed to compute authorized sales opportunities.' });
    }
  });

  app.get('/api/knowledge/documents', authMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const parsedQ = parseOptionalQueryString(req.query.q, 'q');
      const parsedCategory = parseOptionalQueryString(req.query.category, 'category');
      const parsedSku = parseOptionalQueryString(req.query.sku, 'sku');
      const parsedProductId = parseOptionalQueryString(req.query.productId, 'productId');
      const parsedLinkedProductId = parseOptionalQueryString(req.query.linkedProductId, 'linkedProductId');
      const parsedProductName = parseOptionalQueryString(req.query.productName, 'productName');
      const parsedResourceGroup = parseOptionalQueryString(req.query.resourceGroup, 'resourceGroup');
      const parsedDocumentScope = parseOptionalQueryString(req.query.documentScope, 'documentScope');
      const parsedEmbeddingStatus = parseOptionalQueryString(req.query.embeddingStatus, 'embeddingStatus');
      const parsedExtractionStatus = parseOptionalQueryString(req.query.extractionStatus, 'extractionStatus');
      const parsedAssocFilter = parseOptionalQueryString(req.query.associationStatus, 'associationStatus');
      const parsedCustomerId = parseOptionalQueryString(req.query.linkedCustomerId, 'linkedCustomerId');
      const parsedIntakeId = parseOptionalQueryString(req.query.linkedIntakeId, 'linkedIntakeId');
      const parsedOppRef = parseOptionalQueryString(req.query.linkedOpportunityRef, 'linkedOpportunityRef');
      const parsedManufacturer = parseOptionalQueryString(req.query.manufacturer, 'manufacturer');
      const parsedBranchFilter = parseOptionalQueryString(req.query.branchFilter, 'branchFilter');
      const includeArchived = req.query.includeArchived === 'true';
      if (!parsedQ.ok) { res.status(400).json({ error: parsedQ.error }); return; }
      if (!parsedCategory.ok) { res.status(400).json({ error: parsedCategory.error }); return; }
      if (!parsedSku.ok) { res.status(400).json({ error: parsedSku.error }); return; }
      if (!parsedProductId.ok) { res.status(400).json({ error: parsedProductId.error }); return; }
      if (!parsedLinkedProductId.ok) { res.status(400).json({ error: parsedLinkedProductId.error }); return; }
      if (!parsedProductName.ok) { res.status(400).json({ error: parsedProductName.error }); return; }
      if (!parsedResourceGroup.ok) { res.status(400).json({ error: parsedResourceGroup.error }); return; }
      if (!parsedDocumentScope.ok) { res.status(400).json({ error: parsedDocumentScope.error }); return; }
      if (!parsedEmbeddingStatus.ok) { res.status(400).json({ error: parsedEmbeddingStatus.error }); return; }
      if (!parsedExtractionStatus.ok) { res.status(400).json({ error: parsedExtractionStatus.error }); return; }
      if (!parsedAssocFilter.ok) { res.status(400).json({ error: parsedAssocFilter.error }); return; }
      if (!parsedCustomerId.ok) { res.status(400).json({ error: parsedCustomerId.error }); return; }
      if (!parsedIntakeId.ok) { res.status(400).json({ error: parsedIntakeId.error }); return; }
      if (!parsedOppRef.ok) { res.status(400).json({ error: parsedOppRef.error }); return; }
      if (!parsedManufacturer.ok) { res.status(400).json({ error: parsedManufacturer.error }); return; }
      if (!parsedBranchFilter.ok) { res.status(400).json({ error: parsedBranchFilter.error }); return; }
      const q = parsedQ.value ?? '';
      const category = parsedCategory.value as KnowledgeCategory | undefined;
      const productSku = parsedSku.value;
      const productId = parsedProductId.value ?? parsedLinkedProductId.value;
      const productName = parsedProductName.value?.toLowerCase();
      const resourceGroup = parsedResourceGroup.value as KnowledgeResourceGroup | undefined;
      const documentScope = parsedDocumentScope.value as KnowledgeDocumentScope | undefined;
      const embeddingStatusFilter = parsedEmbeddingStatus.value;
      const extractionStatusFilter = parsedExtractionStatus.value;
      const assocStatusFilter = parsedAssocFilter.value;
      const linkedCustomerId = parsedCustomerId.value;
      const linkedIntakeId = parsedIntakeId.value;
      const linkedOpportunityRef = parsedOppRef.value;
      const manufacturer = parsedManufacturer.value;
      const branchFilter = parsedBranchFilter.value;

      if (
        documentScope &&
        !VALID_DOCUMENT_SCOPES.includes(documentScope)
      ) {
        res.status(400).json({ error: `Invalid documentScope '${documentScope}'.` });
        return;
      }

      if (branchFilter && branchFilter !== 'ALL' && !isBranchAuthorized(req.authContext, branchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${branchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const svc = await resolveKnowledgeService();
      const canViewPricingDocs = Boolean(req.authContext.permissions.viewCostsAndMargins);
      const authorizedDocs = await svc.listAuthorizedDocuments(req.authContext, branchFilter);
      const filteredDocs = authorizedDocs
        .map((d) => ({
          ...d,
          resourceGroup: d.resourceGroup ?? deriveResourceGroup(d.category),
        }))
        .filter((d) => includeArchived || !d.isArchived)
        .filter((d) => (canViewPricingDocs || d.category !== 'Pricing Policy'))
        .filter((d) => (!category || d.category === category))
        .filter((d) => (!resourceGroup || d.resourceGroup === resourceGroup))
        .filter((d) => (!documentScope || (d.documentScope ?? 'general-reference') === documentScope))
        .filter((d) => (!embeddingStatusFilter || d.embeddingStatus === embeddingStatusFilter))
        .filter((d) => (!extractionStatusFilter || d.extractionStatus === extractionStatusFilter))
        .filter((d) => {
          if (!assocStatusFilter) return true;
          const verifiedCount =
            (d.productAssociations ?? []).filter((a) => a.verificationStatus === 'verified').length ||
            (d.linkedProductIds ?? []).length;
          const suggestedCount = (d.productAssociations ?? []).filter(
            (a) => a.verificationStatus === 'suggested',
          ).length;
          if (assocStatusFilter === 'verified') return verifiedCount > 0;
          if (assocStatusFilter === 'suggested') return suggestedCount > 0;
          if (assocStatusFilter === 'unlinked') return verifiedCount === 0;
          return true;
        })
        .filter((d) => {
          if (!productSku) return true;
          const needle = productSku.toLowerCase();
          return (
            (d.productSku || '').toLowerCase() === needle ||
            (d.linkedSkus ?? []).some((s) => s.toLowerCase() === needle)
          );
        })
        .filter((d) => (!productId || (d.linkedProductIds ?? []).includes(productId)))
        .filter((d) => (!linkedCustomerId || d.linkedCustomerId === linkedCustomerId))
        .filter((d) => (!linkedIntakeId || d.linkedIntakeId === linkedIntakeId))
        .filter((d) => (!linkedOpportunityRef || (d.linkedOpportunityRef || '').toLowerCase() === linkedOpportunityRef.toLowerCase()))
        .filter((d) => (!manufacturer || (d.manufacturer || '').toLowerCase() === manufacturer.toLowerCase()))
        .filter((d) => {
          if (!productName) return true;
          return `${d.title} ${d.model ?? ''} ${(d.modelNumbers ?? []).join(' ')} ${d.productSku ?? ''} ${(d.linkedSkus ?? []).join(' ')} ${d.contentText.slice(0, 600)}`.toLowerCase().includes(productName);
        })
        .filter((d) => isDocumentAuthorized(d, req.authContext, branchFilter));

      const retrieval = q
        ? await svc.retrieve({
            query: q,
            authContext: req.authContext,
            branchFilter,
            category,
            productSku,
            linkedProductId: productId,
            documentScope,
            includeArchived,
            manufacturer,
            topK: 10,
          })
        : null;

      // Redact Pricing Policy chunks from retrieval results if user lacks cost/margin permission
      const safeRetrieval =
        retrieval && !canViewPricingDocs
          ? {
              ...retrieval,
              results: retrieval.results.filter((r) => r.chunk.metadata.category !== 'Pricing Policy'),
              citations: retrieval.citations.filter((c) => c.category !== 'Pricing Policy'),
            }
          : retrieval;

      const diagnostics = await svc.getIndexDiagnostics();

      res.json({
        documents: filteredDocs,
        retrieval: safeRetrieval,
        indexStatus: {
          indexingEnabled: diagnostics.indexingEnabled,
          embeddingConfigured: diagnostics.embeddingConfigured,
          vectorsGenerated: diagnostics.vectorsGenerated,
          activeRetrievalMode: diagnostics.activeRetrievalMode,
          modeExplanation: diagnostics.modeExplanation,
          embeddingModel: diagnostics.embeddingModel ?? null,
          embeddingDimensions: diagnostics.embeddingDimensions ?? null,
          embeddingIndexVersion: diagnostics.embeddingIndexVersion ?? 1,
          vectorCount: diagnostics.vectorCount,
          documentsStored: diagnostics.documentsStored,
          documentsExtracted: diagnostics.documentsExtracted,
          documentsArchived: diagnostics.documentsArchived,
          chunksStored: diagnostics.chunksStored,
          failedOrPendingCount: diagnostics.failedOrPendingCount,
          embeddingErrorSummary: diagnostics.embeddingErrorSummary,
        },
        canManageKnowledge: Boolean(req.authContext.permissions.manageUsersAndIntegrations),
        canUploadCustomerRequirements: Boolean(
          req.authContext.permissions.manageUsersAndIntegrations ||
            req.authContext.permissions.createQuotations,
        ),
      });
    } catch (error) {
      console.error('Failed to load or search knowledge documents:', error);
      res.status(500).json({ error: 'Failed to retrieve authorized knowledge documents.' });
    }
  });

  app.get('/api/knowledge/documents/:id', authMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const docId = String(req.params.id || '').trim();
      if (!docId) {
        res.status(400).json({ error: 'Document ID is required.' });
        return;
      }
      const svc = await resolveKnowledgeService();
      const detail = await svc.getDocumentDetail(docId);
      if (!detail || !isDocumentAuthorized(detail.document, req.authContext)) {
        res.status(404).json({ error: `Knowledge document '${docId}' not found.` });
        return;
      }
      if (
        detail.document.category === 'Pricing Policy' &&
        !req.authContext.permissions.viewCostsAndMargins
      ) {
        res.status(403).json({ error: 'Forbidden: Pricing policy documents require cost/margin permission.' });
        return;
      }
      res.json(detail);
    } catch (error) {
      console.error('Failed to load knowledge document detail:', error);
      res.status(500).json({ error: 'Failed to load knowledge document detail.' });
    }
  });

  app.post(
    '/api/knowledge/documents',
    authMiddleware,
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const isCustomerReqUpload =
          (req.body.category === 'Customer RFQ' || req.body.category === 'Customer RFP') &&
          (req.body.resourceGroup === undefined || req.body.resourceGroup === 'customer-requirements');
        const perms = req.authContext.permissions;
        const allowedToUpload = perms.manageUsersAndIntegrations || (isCustomerReqUpload && Boolean(perms.createQuotations));
        if (!allowedToUpload) {
          res.status(403).json({
            error: 'Forbidden: Missing permission to upload this document.',
          });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'id',
          'title',
          'category',
          'resourceGroup',
          'autoClassifyRfpOrRfq',
          'documentScope',
          'applicableCategories',
          'modelNumbers',
          'applicabilityNotes',
          'sourceFilename',
          'sourceUrl',
          'sourceUrlType',
          'mimeType',
          'fileBase64',
          'textContent',
          'manufacturer',
          'productSku',
          'model',
          'linkedProductIds',
          'linkedSkus',
          'productAssociations',
          'linkedCustomerId',
          'linkedIntakeId',
          'linkedOpportunityRef',
          'version',
          'replaceDocumentId',
          'replaceNote',
          'retrievedAt',
          'allowedRoles',
          'allowedBranchIds',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}.`,
          });
          return;
        }

        const {
          id,
          title,
          category,
          resourceGroup,
          documentScope,
          applicableCategories,
          modelNumbers,
          applicabilityNotes,
          sourceFilename,
          sourceUrl,
          sourceUrlType,
          mimeType,
          fileBase64,
          textContent,
          manufacturer,
          productSku,
          model,
          linkedProductIds,
          linkedSkus,
          productAssociations,
          linkedCustomerId,
          linkedIntakeId,
          linkedOpportunityRef,
          version,
          replaceDocumentId,
          replaceNote,
          retrievedAt,
          allowedRoles,
          allowedBranchIds,
        } = req.body;

        if (typeof title !== 'string' || !title.trim()) {
          res.status(400).json({ error: 'title is required.' });
          return;
        }
        if (
          typeof category !== 'string' ||
          !VALID_KNOWLEDGE_CATEGORIES.includes(category as KnowledgeCategory)
        ) {
          res.status(400).json({ error: 'Valid knowledge document category is required.' });
          return;
        }
        if (
          resourceGroup !== undefined &&
          (typeof resourceGroup !== 'string' ||
            !VALID_RESOURCE_GROUPS.includes(resourceGroup as KnowledgeResourceGroup))
        ) {
          res.status(400).json({ error: 'Invalid resourceGroup value.' });
          return;
        }
        if (
          documentScope !== undefined &&
          (typeof documentScope !== 'string' ||
            !VALID_DOCUMENT_SCOPES.includes(documentScope as KnowledgeDocumentScope))
        ) {
          res.status(400).json({ error: 'Invalid documentScope value.' });
          return;
        }
        if (typeof sourceFilename !== 'string' || !sourceFilename.trim()) {
          res.status(400).json({ error: 'sourceFilename is required.' });
          return;
        }
        if (typeof mimeType !== 'string' || !mimeType.trim()) {
          res.status(400).json({ error: 'mimeType is required.' });
          return;
        }
        const parsedLinkedProductIds = parseStringArrayField(linkedProductIds);
        const parsedLinkedSkus = parseStringArrayField(linkedSkus);
        const parsedApplicableCategories = parseStringArrayField(applicableCategories);
        const parsedModelNumbers = parseStringArrayField(modelNumbers);
        const parsedAssociations = parseProductAssociationsField(productAssociations, {
          uid: req.authContext.uid,
          name: req.authContext.displayName || req.authContext.email,
        });
        if (
          parsedLinkedProductIds === null ||
          parsedLinkedSkus === null ||
          parsedApplicableCategories === null ||
          parsedModelNumbers === null
        ) {
          res.status(400).json({
            error: 'linkedProductIds, linkedSkus, applicableCategories, and modelNumbers must be arrays of strings.',
          });
          return;
        }
        if (parsedAssociations === null) {
          res.status(400).json({ error: 'productAssociations must be an array of valid association objects.' });
          return;
        }
        if (
          allowedRoles !== undefined &&
          (!Array.isArray(allowedRoles) ||
            allowedRoles.some((r) => !Object.values(EnterpriseRole).includes(r as EnterpriseRole)))
        ) {
          res.status(400).json({ error: 'allowedRoles must be valid EnterpriseRole values.' });
          return;
        }
        let scopedAllowedBranchIds: string[] | undefined = undefined;
        if (allowedBranchIds !== undefined) {
          if (
            !Array.isArray(allowedBranchIds) ||
            allowedBranchIds.some((b) => typeof b !== 'string' || !b.trim())
          ) {
            res.status(400).json({ error: 'allowedBranchIds must be non-empty strings.' });
            return;
          }
          const normalized = Array.from(
            new Set((allowedBranchIds as string[]).map((b) => normalizeDepartmentId(b))),
          );
          if (
            !req.authContext.allowAllBranches &&
            normalized.some((deptId) => !isBranchAuthorized(req.authContext!, deptId))
          ) {
            res.status(403).json({
              error: 'You can only upload documents to your own department group.',
            });
            return;
          }
          scopedAllowedBranchIds = normalized;
        } else if (!req.authContext.allowAllBranches) {
          scopedAllowedBranchIds = [normalizeDepartmentId(req.authContext.branchId)];
        }

        const buffer = decodeBase64Payload(fileBase64);

        const targetGroup = deriveResourceGroup(
          category as KnowledgeCategory,
          typeof resourceGroup === 'string' ? (resourceGroup as KnowledgeResourceGroup) : undefined,
        );
        const isCustomerReqUploadGroup = targetGroup === 'customer-requirements';
        if (
          isCustomerReqUploadGroup &&
          ((parsedLinkedProductIds && parsedLinkedProductIds.length > 0) ||
            (parsedAssociations && parsedAssociations.length > 0) ||
            (parsedLinkedSkus && parsedLinkedSkus.length > 0))
        ) {
          res.status(400).json({
            error: 'RFP and RFQ documents cannot be linked to product datasheets directly. Match products inside Solution Design instead.',
          });
          return;
        }
        const isProductDocUploadGroup = targetGroup === 'product-docs';

        const svc = await resolveKnowledgeService();
        const result = await svc.ingestDocument({
          id: typeof id === 'string' ? id.trim() : undefined,
          title: title.trim(),
          category: category as KnowledgeCategory,
          resourceGroup: targetGroup,
          documentScope:
            !isCustomerReqUploadGroup && typeof documentScope === 'string'
              ? (documentScope as KnowledgeDocumentScope)
              : undefined,
          applicableCategories: !isCustomerReqUploadGroup ? parsedApplicableCategories : undefined,
          modelNumbers: isProductDocUploadGroup ? parsedModelNumbers : undefined,
          applicabilityNotes: typeof applicabilityNotes === 'string' ? applicabilityNotes.trim() : undefined,
          sourceFilename: sourceFilename.trim(),
          sourceUrl: typeof sourceUrl === 'string' ? sourceUrl.trim() : undefined,
          sourceUrlType:
            sourceUrlType === 'direct-pdf' ||
            sourceUrlType === 'manufacturer-page' ||
            sourceUrlType === 'internal-upload'
              ? sourceUrlType
              : undefined,
          mimeType: mimeType.trim(),
          buffer,
          textContent: typeof textContent === 'string' ? textContent : undefined,
          manufacturer:
            isProductDocUploadGroup && typeof manufacturer === 'string' ? manufacturer.trim() : undefined,
          productSku:
            isProductDocUploadGroup && typeof productSku === 'string' ? productSku.trim() : undefined,
          model: isProductDocUploadGroup && typeof model === 'string' ? model.trim() : undefined,
          linkedProductIds: isProductDocUploadGroup ? parsedLinkedProductIds : undefined,
          linkedSkus: isProductDocUploadGroup ? parsedLinkedSkus : undefined,
          productAssociations: isProductDocUploadGroup ? parsedAssociations : undefined,
          linkedCustomerId:
            isCustomerReqUploadGroup && typeof linkedCustomerId === 'string'
              ? linkedCustomerId.trim()
              : undefined,
          linkedIntakeId:
            isCustomerReqUploadGroup && typeof linkedIntakeId === 'string'
              ? linkedIntakeId.trim()
              : undefined,
          linkedOpportunityRef:
            isCustomerReqUploadGroup && typeof linkedOpportunityRef === 'string'
              ? linkedOpportunityRef.trim()
              : undefined,
          version: typeof version === 'string' ? version.trim() : undefined,
          replaceDocumentId: typeof replaceDocumentId === 'string' ? replaceDocumentId.trim() : undefined,
          replaceNote: typeof replaceNote === 'string' ? replaceNote.trim() : undefined,
          retrievedAt: typeof retrievedAt === 'string' ? retrievedAt.trim() : undefined,
          provenance: 'amu-uploaded',
          uploadedByUid: req.authContext.uid,
          allowedRoles: allowedRoles as EnterpriseRole[] | undefined,
          allowedBranchIds: scopedAllowedBranchIds,
        });

        const shouldAutoClassify = req.body.autoClassifyRfpOrRfq === true;
        let finalResult = result;
        let classification: ReturnType<typeof classifyRfpOrRfq> | undefined;
        if (shouldAutoClassify) {
          classification = classifyRfpOrRfq(
            result.document.contentText,
            result.document.sourceFilename || sourceFilename.trim(),
          );
          if (classification.category !== result.document.category) {
            const reclassifiedDoc = await svc.updateDocumentMetadata(result.document.id, {
              category: classification.category,
              resourceGroup: 'customer-requirements',
            });
            finalResult = { ...result, document: reclassifiedDoc };
          }
        }

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_INGEST',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: finalResult.document.id,
          branchId: req.authContext.branchId,
          detail: `Ingested knowledge document "${finalResult.document.title}" (category=${finalResult.document.category}, scope=${finalResult.document.documentScope}, ${finalResult.chunksCreated} chunks, ${finalResult.vectorsCreated ?? 0} vectors, status=${finalResult.status}, embedding=${finalResult.document.embeddingStatus}).`,
        });

        res.status(201).json(classification ? { ...finalResult, classification } : finalResult);
      } catch (error) {
        if (error instanceof DocumentValidationError) {
          res.status(400).json({ error: error.message });
          return;
        }
        if (error instanceof DocumentExtractionError) {
          if (req.authContext) {
            await recordSecurityAuditEvent({
              actorUid: req.authContext.uid,
              actorEmail: req.authContext.email,
              actorRole: req.authContext.role,
              category: 'SYSTEM',
              action: 'KNOWLEDGE_DOCUMENT_INGEST',
              outcome: 'ERROR',
              path: req.originalUrl || req.path,
              detail: error.message,
            });
          }
          res.status(422).json({ error: error.message });
          return;
        }
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        const rawErrMsg = error instanceof Error ? error.message : 'Unknown error';
        console.error('Knowledge document ingestion error:', error);
        if (/exceeds .* limit/i.test(rawErrMsg)) {
          res.status(413).json({ error: rawErrMsg });
          return;
        }
        if (/column .* does not exist|relation .* does not exist/i.test(rawErrMsg)) {
          res.status(500).json({
            error: 'Database schema is missing knowledge document columns. Run pending PostgreSQL migrations (004_amu_knowledge_doc_management.sql).',
          });
          return;
        }
        res.status(500).json({ error: `Failed to ingest knowledge document: ${rawErrMsg}` });
      }
    },
  );

  app.post(
    '/api/knowledge/documents/:id/reprocess',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId) {
          res.status(400).json({ error: 'Document ID is required.' });
          return;
        }
        if (req.body !== undefined && !isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const body = isPlainObject(req.body) ? req.body : {};
        const unexpected = findUnexpectedFields(body, [
          'version',
          'textContent',
          'fileBase64',
          'manufacturer',
          'productSku',
          'model',
          'resourceGroup',
          'documentScope',
          'applicableCategories',
          'modelNumbers',
          'applicabilityNotes',
          'linkedProductIds',
          'linkedSkus',
          'productAssociations',
          'linkedCustomerId',
          'linkedIntakeId',
          'linkedOpportunityRef',
          'sourceUrl',
          'sourceUrlType',
          'retrievedAt',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const buffer = decodeBase64Payload(body.fileBase64);
        const parsedLinkedProductIds = parseStringArrayField(body.linkedProductIds);
        const parsedLinkedSkus = parseStringArrayField(body.linkedSkus);
        const parsedApplicableCategories = parseStringArrayField(body.applicableCategories);
        const parsedModelNumbers = parseStringArrayField(body.modelNumbers);
        const parsedAssociations = parseProductAssociationsField(body.productAssociations, {
          uid: req.authContext.uid,
          name: req.authContext.displayName || req.authContext.email,
        });
        if (
          parsedLinkedProductIds === null ||
          parsedLinkedSkus === null ||
          parsedApplicableCategories === null ||
          parsedModelNumbers === null ||
          parsedAssociations === null
        ) {
          res.status(400).json({ error: 'Invalid array or association field in request body.' });
          return;
        }

        const svc = await resolveKnowledgeService();
        const result = await svc.reprocessDocument(docId, {
          version: typeof body.version === 'string' ? body.version : undefined,
          textContent: typeof body.textContent === 'string' ? body.textContent : undefined,
          buffer,
          manufacturer: typeof body.manufacturer === 'string' ? body.manufacturer : undefined,
          productSku: typeof body.productSku === 'string' ? body.productSku : undefined,
          model: typeof body.model === 'string' ? body.model : undefined,
          resourceGroup:
            typeof body.resourceGroup === 'string' &&
            VALID_RESOURCE_GROUPS.includes(body.resourceGroup as KnowledgeResourceGroup)
              ? (body.resourceGroup as KnowledgeResourceGroup)
              : undefined,
          documentScope:
            typeof body.documentScope === 'string' &&
            VALID_DOCUMENT_SCOPES.includes(body.documentScope as KnowledgeDocumentScope)
              ? (body.documentScope as KnowledgeDocumentScope)
              : undefined,
          applicableCategories: parsedApplicableCategories,
          modelNumbers: parsedModelNumbers,
          applicabilityNotes: typeof body.applicabilityNotes === 'string' ? body.applicabilityNotes : undefined,
          linkedProductIds: parsedLinkedProductIds,
          linkedSkus: parsedLinkedSkus,
          productAssociations: parsedAssociations,
          linkedCustomerId: typeof body.linkedCustomerId === 'string' ? body.linkedCustomerId : undefined,
          linkedIntakeId: typeof body.linkedIntakeId === 'string' ? body.linkedIntakeId : undefined,
          linkedOpportunityRef: typeof body.linkedOpportunityRef === 'string' ? body.linkedOpportunityRef : undefined,
          sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
          sourceUrlType:
            body.sourceUrlType === 'direct-pdf' ||
            body.sourceUrlType === 'manufacturer-page' ||
            body.sourceUrlType === 'internal-upload'
              ? body.sourceUrlType
              : undefined,
          retrievedAt: typeof body.retrievedAt === 'string' ? body.retrievedAt : undefined,
          uploadedByUid: req.authContext.uid,
        });

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_REPROCESS',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: docId,
          detail: `Reprocessed knowledge document "${result.document.title}" (${result.chunksCreated} chunks, status=${result.status}, embedding=${result.document.embeddingStatus}).`,
        });

        res.json(result);
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        if (error instanceof DocumentValidationError || error instanceof DocumentExtractionError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to reprocess knowledge document:', error);
        res.status(500).json({ error: 'Failed to reprocess knowledge document.' });
      }
    },
  );

  app.post(
    '/api/knowledge/documents/:id/retry-embedding',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId) {
          res.status(400).json({ error: 'Document ID is required.' });
          return;
        }
        const svc = await resolveKnowledgeService();
        const result = await svc.retryDocumentEmbedding(docId);

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_RETRY_EMBEDDING',
          outcome: result.embeddingStatus === 'indexed' ? 'SUCCESS' : 'ERROR',
          path: req.originalUrl || req.path,
          resourceId: docId,
          detail: `Retried embeddings for "${result.document.title}": status=${result.embeddingStatus}, vectors=${result.vectorsCreated}${result.embeddingError ? `, error=${result.embeddingError}` : ''}.`,
        });

        res.json(result);
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to retry document embedding:', error);
        res.status(500).json({ error: 'Failed to retry embedding generation.' });
      }
    },
  );

  app.post(
    '/api/knowledge/documents/:id/archive',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId) {
          res.status(400).json({ error: 'Document ID is required.' });
          return;
        }
        const shouldArchive = !(isPlainObject(req.body) && req.body.archived === false);
        const svc = await resolveKnowledgeService();
        const doc = shouldArchive
          ? await svc.archiveDocument(docId, req.authContext.uid)
          : await svc.restoreDocument(docId);

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: shouldArchive ? 'KNOWLEDGE_DOCUMENT_ARCHIVE' : 'KNOWLEDGE_DOCUMENT_RESTORE',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: docId,
          detail: `${shouldArchive ? 'Archived' : 'Restored'} knowledge document "${doc.title}".`,
        });

        res.json({ document: doc });
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to archive/restore knowledge document:', error);
        res.status(500).json({ error: 'Failed to update document archive state.' });
      }
    },
  );

  app.post(
    '/api/knowledge/documents/:id/suggest-metadata',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId) {
          res.status(400).json({ error: 'Document ID is required.' });
          return;
        }
        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const filtered = filterWorkspaceDataset(dataset, req.authContext);
        const svc = await resolveKnowledgeService();
        const result = await svc.suggestMetadataForDocument(docId, filtered.products);
        res.json(result);
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to generate document metadata suggestions:', error);
        res.status(500).json({ error: 'Failed to generate document metadata suggestions.' });
      }
    },
  );

  app.post(
    '/api/knowledge/reindex',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const svc = await resolveKnowledgeService();
        const summary = await svc.reindexAllDocuments();
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_INDEX_REBUILD',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          detail: `Reindexed ${summary.reindexedDocs} document(s) into ${summary.totalVectors} vectors (${summary.indexConfig.modelId} ${summary.indexConfig.dimensions}d v${summary.indexConfig.indexVersion ?? 1}).`,
        });
        res.json(summary);
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to reindex knowledge documents:', error);
        res.status(500).json({ error: 'Failed to rebuild vector index.' });
      }
    },
  );

  app.delete(
    '/api/knowledge/documents/:id',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId) {
          res.status(400).json({ error: 'Document ID is required.' });
          return;
        }
        const svc = await resolveKnowledgeService();
        const deleted = await svc.deleteDocument(docId);
        if (!deleted) {
          res.status(404).json({ error: `Knowledge document '${docId}' not found.` });
          return;
        }

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_DELETE',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: docId,
          detail: `Deleted knowledge document '${docId}' and removed indexed chunks/vectors.`,
        });

        res.json({ deleted: true, id: docId });
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to delete knowledge document:', error);
        res.status(500).json({ error: 'Failed to delete knowledge document.' });
      }
    },
  );

  // Update document metadata (multi-product links, linked customer/intake/opp, reviewed extracted requirements)
  app.patch(
    '/api/knowledge/documents/:id',
    authMiddleware,
    requireAnyPermission('manageUsersAndIntegrations', 'createQuotations', 'approveQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const docId = String(req.params.id || '').trim();
        if (!docId || !isPlainObject(req.body)) {
          res.status(400).json({ error: 'Document ID and JSON object body are required.' });
          return;
        }
        const svc = await resolveKnowledgeService();
        const existing = await svc.repository.getDocumentById(docId);
        if (!existing || !isDocumentAuthorized(existing, req.authContext)) {
          res.status(404).json({ error: `Knowledge document '${docId}' not found.` });
          return;
        }
        const isAdmin = Boolean(req.authContext.permissions.manageUsersAndIntegrations);
        const existingGroup = deriveResourceGroup(existing.category, existing.resourceGroup);
        const isCustomerReqDoc = existingGroup === 'customer-requirements';
        const isProductDoc = existingGroup === 'product-docs';
        if (!isAdmin && !isCustomerReqDoc) {
          res.status(403).json({
            error: 'Forbidden: Only administrators can modify manufacturer or commercial policy document links.',
          });
          return;
        }

        const requestedCategory =
          typeof req.body.category === 'string' &&
          VALID_KNOWLEDGE_CATEGORIES.includes(req.body.category as KnowledgeCategory)
            ? (req.body.category as KnowledgeCategory)
            : undefined;
        if (requestedCategory && deriveResourceGroup(requestedCategory) !== existingGroup) {
          res.status(400).json({
            error: `Cannot change document type across sections (${existingGroup} to ${deriveResourceGroup(requestedCategory)}).`,
          });
          return;
        }

        const parsedProductIds = parseStringArrayField(req.body.linkedProductIds);
        const parsedSkus = parseStringArrayField(req.body.linkedSkus);
        const parsedApplicableCategories = parseStringArrayField(req.body.applicableCategories);
        const parsedModelNumbers = parseStringArrayField(req.body.modelNumbers);
        const parsedAssociations = parseProductAssociationsField(req.body.productAssociations, {
          uid: req.authContext.uid,
          name: req.authContext.displayName || req.authContext.email,
        });
        if (
          parsedProductIds === null ||
          parsedSkus === null ||
          parsedApplicableCategories === null ||
          parsedModelNumbers === null ||
          parsedAssociations === null
        ) {
          res.status(400).json({ error: 'Invalid array or productAssociations field in request body.' });
          return;
        }
        if (
          !isProductDoc &&
          ((parsedProductIds && parsedProductIds.length > 0) ||
            (parsedSkus && parsedSkus.length > 0) ||
            (parsedAssociations && parsedAssociations.length > 0))
        ) {
          res.status(400).json({
            error: 'Only product datasheets and technical documents can be linked directly to catalog products.',
          });
          return;
        }

        let sanitizedRequirements: ExtractedRequirementItem[] | undefined;
        if (Array.isArray(req.body.extractedRequirements)) {
          const now = new Date().toISOString();
          sanitizedRequirements = req.body.extractedRequirements
            .filter((item): item is Record<string, unknown> => isPlainObject(item))
            .slice(0, 100)
            .map((item, idx) => {
              const reviewStatus =
                item.reviewStatus === 'approved' ||
                item.reviewStatus === 'edited' ||
                item.reviewStatus === 'rejected'
                  ? item.reviewStatus
                  : 'pending-review';
              return {
                id: String(item.id || `req_${docId}_${idx + 1}`),
                requirementCode: String(item.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`),
                title: String(item.title || 'Requirement').slice(0, 140),
                specification: String(item.specification || '').slice(0, 1000),
                category: (
                  ['hardware', 'connectivity', 'power', 'display', 'accessories', 'software', 'warranty', 'quantity', 'general'].includes(
                    String(item.category),
                  )
                    ? String(item.category)
                    : 'general'
                ) as ExtractedRequirementItem['category'],
                mandatory: item.mandatory !== false,
                sourceDocumentId: docId,
                sourceDocumentTitle: existing.title,
                sourcePage: typeof item.sourcePage === 'number' && item.sourcePage > 0 ? Math.floor(item.sourcePage) : 1,
                sourceExcerpt: String(item.sourceExcerpt || item.specification || '').slice(0, 260),
                reviewStatus,
                reviewedByUid:
                  reviewStatus !== 'pending-review' ? req.authContext!.uid : undefined,
                reviewedByName:
                  reviewStatus !== 'pending-review'
                    ? (req.authContext!.displayName || req.authContext!.email)
                    : undefined,
                reviewedAt: reviewStatus !== 'pending-review' ? now : undefined,
                reviewerNotes:
                  typeof item.reviewerNotes === 'string' ? item.reviewerNotes.slice(0, 400) : undefined,
              };
            });
        }

        const updated = await svc.updateDocumentMetadata(docId, {
          title: typeof req.body.title === 'string' ? req.body.title : undefined,
          category: requestedCategory,
          productSku: isProductDoc && typeof req.body.productSku === 'string' ? req.body.productSku : undefined,
          manufacturer:
            isProductDoc && typeof req.body.manufacturer === 'string' ? req.body.manufacturer : undefined,
          model: isProductDoc && typeof req.body.model === 'string' ? req.body.model : undefined,
          resourceGroup: existingGroup,
          documentScope:
            !isCustomerReqDoc &&
            typeof req.body.documentScope === 'string' &&
            VALID_DOCUMENT_SCOPES.includes(req.body.documentScope as KnowledgeDocumentScope)
              ? (req.body.documentScope as KnowledgeDocumentScope)
              : undefined,
          applicableCategories: !isCustomerReqDoc ? parsedApplicableCategories : undefined,
          modelNumbers: isProductDoc ? parsedModelNumbers : undefined,
          applicabilityNotes:
            typeof req.body.applicabilityNotes === 'string' ? req.body.applicabilityNotes : undefined,
          linkedProductIds: isProductDoc ? parsedProductIds : undefined,
          linkedSkus: isProductDoc ? parsedSkus : undefined,
          productAssociations: isProductDoc ? parsedAssociations : undefined,
          linkedCustomerId:
            isCustomerReqDoc && typeof req.body.linkedCustomerId === 'string'
              ? req.body.linkedCustomerId
              : undefined,
          linkedIntakeId:
            isCustomerReqDoc && typeof req.body.linkedIntakeId === 'string'
              ? req.body.linkedIntakeId
              : undefined,
          linkedOpportunityRef:
            isCustomerReqDoc && typeof req.body.linkedOpportunityRef === 'string'
              ? req.body.linkedOpportunityRef
              : undefined,
          extractedRequirements: isCustomerReqDoc ? sanitizedRequirements : undefined,
          aiMetadataSuggestions:
            isProductDoc && isPlainObject(req.body.aiMetadataSuggestions)
              ? (req.body.aiMetadataSuggestions as unknown as KnowledgeDoc['aiMetadataSuggestions'])
              : undefined,
        });

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_METADATA_UPDATE',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: docId,
          detail: `Updated metadata/links/requirements for "${updated.title}" (scope=${updated.documentScope}, ${updated.linkedProductIds?.length ?? 0} verified product IDs, ${updated.extractedRequirements?.length ?? 0} requirements).`,
        });

        res.json({ document: updated });
      } catch (error) {
        if (error instanceof KnowledgeConflictError) {
          res.status(error.statusCode).json({ error: error.message });
          return;
        }
        console.error('Failed to update document metadata:', error);
        res.status(500).json({ error: 'Failed to update document metadata.' });
      }
    },
  );

  // Multi-product compliance evaluation (Levels A, B, C) against authorized catalog & docs
  app.post(
    '/api/solutions/evaluate-compliance',
    authMiddleware,
    requireAnyAgent('product', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
        const items = rawItems
          .filter((i): i is Record<string, unknown> => isPlainObject(i))
          .map((i) => ({
            productId: String(i.productId || '').trim(),
            quantity: Number(i.quantity || 0),
          }))
          .filter((i) => i.productId && Number.isFinite(i.quantity) && i.quantity > 0);

        const rawReqs = Array.isArray(req.body.requirements) ? req.body.requirements : [];
        const requirements = rawReqs
          .filter((r): r is Record<string, unknown> => isPlainObject(r))
          .slice(0, 80)
          .map((r, idx) => ({
            id: String(r.id || `custom_req_${idx + 1}`),
            requirementCode: String(r.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`),
            title: String(r.title || 'Requirement').slice(0, 140),
            specification: String(r.specification || '').slice(0, 1000),
            category: (
              ['hardware', 'connectivity', 'power', 'display', 'accessories', 'software', 'warranty', 'quantity', 'general'].includes(
                String(r.category),
              )
                ? String(r.category)
                : 'general'
            ) as ExtractedRequirementItem['category'],
            mandatory: r.mandatory !== false,
            sourceDocumentId: typeof r.sourceDocumentId === 'string' ? r.sourceDocumentId : undefined,
            sourceDocumentTitle: typeof r.sourceDocumentTitle === 'string' ? r.sourceDocumentTitle : undefined,
            sourcePage: typeof r.sourcePage === 'number' ? r.sourcePage : undefined,
          }))
          .filter((r) => r.specification.trim().length > 0);

        const branchFilter =
          typeof req.body.branchId === 'string' && req.body.branchId.trim()
            ? req.body.branchId.trim()
            : undefined;
        if (branchFilter && branchFilter !== 'ALL' && !isBranchAuthorized(req.authContext, branchFilter)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchFilter);
          res.status(403).json({ error: `Forbidden: Branch '${branchFilter}' is outside your authorized scope.` });
          return;
        }

        const ds = resolveDataSource();
        const rawDataset = await ds.loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(rawDataset, req.authContext, branchFilter);
        const filteredWorkspace = filterWorkspaceDataset(scopedDataset, req.authContext);
        const svc = await resolveKnowledgeService();
        const docs = (await svc.listAuthorizedDocuments(req.authContext, branchFilter)).filter(
          (d) => req.authContext!.permissions.viewCostsAndMargins || d.category !== 'Pricing Policy',
        );

        const assessment = evaluateMultiProductCompliance({
          solutionId: typeof req.body.solutionId === 'string' ? req.body.solutionId : undefined,
          solutionTitle: typeof req.body.solutionTitle === 'string' ? req.body.solutionTitle : undefined,
          customerName: typeof req.body.customerName === 'string' ? req.body.customerName : undefined,
          linkedCustomerId: typeof req.body.linkedCustomerId === 'string' ? req.body.linkedCustomerId : undefined,
          linkedIntakeId: typeof req.body.linkedIntakeId === 'string' ? req.body.linkedIntakeId : undefined,
          linkedOpportunityRef: typeof req.body.linkedOpportunityRef === 'string' ? req.body.linkedOpportunityRef : undefined,
          items,
          catalog: filteredWorkspace.products,
          requirements,
          knowledgeDocs: docs,
          solutionRequirements: isPlainObject(req.body.solutionRequirements)
            ? {
                requireBackupPower: Boolean(req.body.solutionRequirements.requireBackupPower),
                requireRackEnclosure: Boolean(req.body.solutionRequirements.requireRackEnclosure),
                notes:
                  typeof req.body.solutionRequirements.notes === 'string'
                    ? req.body.solutionRequirements.notes
                    : undefined,
              }
            : undefined,
          branchId: branchFilter && branchFilter !== 'ALL' ? branchFilter : req.authContext.branchId,
        });

        res.json({ assessment });
      } catch (error) {
        console.error('Compliance evaluation error:', error);
        res.status(500).json({ error: 'Failed to evaluate multi-product compliance.' });
      }
    },
  );

  app.get(
    '/api/solutions/compliance-assessments',
    authMiddleware,
    requireAnyAgent('product', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const store = getSalesWorkflowPersistence();
        const productId = typeof req.query.productId === 'string' ? req.query.productId.trim() : undefined;
        const solutionId = typeof req.query.solutionId === 'string' ? req.query.solutionId.trim() : undefined;
        const linkedCustomerId =
          typeof req.query.linkedCustomerId === 'string' ? req.query.linkedCustomerId.trim() : undefined;
        const all = await store.complianceAssessments.listAssessments({
          productId: productId || undefined,
          solutionId: solutionId || undefined,
          linkedCustomerId: linkedCustomerId || undefined,
        });
        const scoped = all.filter(
          (a) => !a.branchId || a.branchId === 'ALL' || isBranchAuthorized(req.authContext!, a.branchId),
        );
        res.json({ assessments: scoped });
      } catch (error) {
        console.error('Failed to list compliance assessments:', error);
        res.status(500).json({ error: 'Failed to load compliance assessments.' });
      }
    },
  );

  app.post(
    '/api/solutions/compliance-assessments',
    authMiddleware,
    requireAnyAgent('product', 'sales'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        if (!isPlainObject(req.body) || !isPlainObject(req.body.assessment)) {
          res.status(400).json({ error: 'Request body must contain assessment object.' });
          return;
        }
        const raw = req.body.assessment as unknown as SolutionComplianceAssessment;
        const now = new Date().toISOString();
        const saved: SolutionComplianceAssessment = {
          ...raw,
          id: raw.id || createWorkflowId('cmp'),
          branchId: raw.branchId || req.authContext.branchId,
          // Always reset human sign-off on save; approval happens via the dedicated review route
          reviewStatus: 'pending-review',
          reviewedByUid: undefined,
          reviewedByName: undefined,
          reviewedAt: undefined,
          updatedAt: now,
        };
        const store = getSalesWorkflowPersistence();
        await store.complianceAssessments.saveAssessment(saved);
        res.status(201).json({ assessment: saved });
      } catch (error) {
        console.error('Failed to save compliance assessment:', error);
        res.status(500).json({ error: 'Failed to save compliance assessment.' });
      }
    },
  );

  app.get(
    '/api/admin/retention-policy',
    authMiddleware,
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const store = getSalesWorkflowPersistence();
        const policy = await store.retentionPolicy.getRetentionPolicy();
        res.json({ policy });
      } catch (error) {
        console.error('Failed to read retention policy:', error);
        res.status(500).json({ error: 'Failed to load retention policy.' });
      }
    },
  );

  app.put(
    '/api/admin/retention-policy',
    authMiddleware,
    requireAnyPermission('manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const draftInactivityDays = Number(req.body.draftInactivityDays);
        const archivedDraftRetentionDays = Number(req.body.archivedDraftRetentionDays);
        const defaultAction =
          req.body.defaultAction === 'manual-review' ? 'manual-review' : 'archive';

        if (!Number.isFinite(draftInactivityDays) || draftInactivityDays < 7 || draftInactivityDays > 730) {
          res.status(400).json({ error: 'draftInactivityDays must be between 7 and 730.' });
          return;
        }
        if (
          !Number.isFinite(archivedDraftRetentionDays) ||
          archivedDraftRetentionDays < 30 ||
          archivedDraftRetentionDays > 3650
        ) {
          res.status(400).json({ error: 'archivedDraftRetentionDays must be between 30 and 3650.' });
          return;
        }

        const store = getSalesWorkflowPersistence();
        const saved = await store.retentionPolicy.saveRetentionPolicy({
          draftInactivityDays: Math.round(draftInactivityDays),
          archivedDraftRetentionDays: Math.round(archivedDraftRetentionDays),
          defaultAction,
          preserveApprovedAssessments: true,
          preserveAuditHistory: true,
          preserveOdooLinkedRecords: true,
          updatedAt: new Date().toISOString(),
          updatedByUid: req.authContext.uid,
        });

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          branchId: req.authContext.branchId,
          category: 'ADMIN',
          action: 'retention_policy.updated',
          outcome: 'SUCCESS',
          path: req.path,
          detail: `Updated draft retention policy: inactivity=${saved.draftInactivityDays}d, archivedRetention=${saved.archivedDraftRetentionDays}d, defaultAction=${saved.defaultAction}.`,
        });

        res.json({ policy: saved });
      } catch (error) {
        console.error('Failed to update retention policy:', error);
        res.status(500).json({ error: 'Failed to update retention policy.' });
      }
    },
  );

  app.patch(
    '/api/solutions/compliance-assessments/:id/review',
    authMiddleware,
    requireAnyPermission('approveQuotations', 'manageUsersAndIntegrations', 'createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const id = String(req.params.id || '').trim();
        const store = getSalesWorkflowPersistence();
        const existing = await store.complianceAssessments.getAssessmentById(id);
        if (!existing) {
          res.status(404).json({ error: `Compliance assessment '${id}' not found.` });
          return;
        }
        if (existing.branchId && !isBranchAuthorized(req.authContext, existing.branchId)) {
          res.status(403).json({ error: 'Forbidden: Assessment is outside your branch scope.' });
          return;
        }
        const reviewStatus = req.body?.reviewStatus;
        if (!['approved', 'changes-requested', 'rejected', 'pending-review'].includes(reviewStatus)) {
          res.status(400).json({ error: 'Invalid reviewStatus value.' });
          return;
        }
        const now = new Date().toISOString();
        const updated: SolutionComplianceAssessment = {
          ...existing,
          reviewStatus,
          reviewedByUid: req.authContext.uid,
          reviewedByName: req.authContext.displayName || req.authContext.email,
          reviewedAt: now,
          reviewerNotes:
            typeof req.body?.reviewerNotes === 'string'
              ? req.body.reviewerNotes.slice(0, 800)
              : existing.reviewerNotes,
          updatedAt: now,
        };
        await store.complianceAssessments.saveAssessment(updated);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'COMPLIANCE_REVIEW_SIGN_OFF',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: id,
          branchId: existing.branchId,
          detail: `Technical compliance review set to '${reviewStatus}' for "${existing.solutionTitle}".`,
        });
        res.json({ assessment: updated });
      } catch (error) {
        console.error('Failed to record compliance review:', error);
        res.status(500).json({ error: 'Failed to record compliance review.' });
      }
    },
  );

  // AI-Assisted Solution Preparation (3 workflows: rfp -> edit/approve -> quote, tender -> attach doc only / NO quote, text-request -> edit/approve -> quote)
  app.post(
    '/api/solutions/prepare-with-ai',
    authMiddleware,
    aiLimiterMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const rawSourceType = String(req.body.sourceType || 'text-request').trim();
        if (rawSourceType !== 'rfp' && rawSourceType !== 'tender' && rawSourceType !== 'text-request') {
          res.status(400).json({ error: 'sourceType must be rfp, tender, or text-request.' });
          return;
        }
        const sourceType = rawSourceType as 'rfp' | 'tender' | 'text-request';
        const targetBranch =
          typeof req.body.branchId === 'string' && req.body.branchId.trim() && req.body.branchId.toLowerCase() !== 'all'
            ? req.body.branchId.trim()
            : req.authContext.branchId;
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({ error: `Forbidden: Branch '${targetBranch}' is outside your authorized scope.` });
          return;
        }

        const requestTextParts: string[] = [];
        if (typeof req.body.requestText === 'string' && req.body.requestText.trim()) {
          requestTextParts.push(req.body.requestText.trim().slice(0, 6000));
        }

        const incomingReqs: Array<{ code: string; title: string; specification: string; mandatory: boolean }> = [];
        if (Array.isArray(req.body.requirements)) {
          for (const [idx, r] of req.body.requirements.slice(0, 40).entries()) {
            if (!isPlainObject(r)) continue;
            const spec = String(r.specification || r.title || '').trim().slice(0, 800);
            if (!spec) continue;
            incomingReqs.push({
              code: String(r.code || r.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`).slice(0, 24),
              title: String(r.title || spec).slice(0, 120),
              specification: spec,
              mandatory: r.mandatory !== false,
            });
          }
        }

        // Pull authorized RFP/knowledge doc content when sourceDocumentIds are provided
        if (Array.isArray(req.body.sourceDocumentIds) && req.body.sourceDocumentIds.length > 0) {
          const svc = await resolveKnowledgeService();
          for (const rawDocId of req.body.sourceDocumentIds.slice(0, 5)) {
            const docId = String(rawDocId || '').trim();
            if (!docId) continue;
            const doc = await svc.repository.getDocumentById(docId);
            if (!doc || !isDocumentAuthorized(doc, req.authContext)) continue;
            if (doc.contentText) {
              requestTextParts.push(`Document: ${doc.title}\n${doc.contentText.slice(0, 2500)}`);
            }
            if (incomingReqs.length === 0 && Array.isArray(doc.extractedRequirements)) {
              for (const [idx, er] of doc.extractedRequirements.slice(0, 5).entries()) {
                incomingReqs.push({
                  code: er.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`,
                  title: er.title || 'Requirement',
                  specification: er.specification,
                  mandatory: er.mandatory !== false,
                });
              }
            }
          }
        }

        const combinedRequestText = requestTextParts.join('\n\n').trim();
        if (!combinedRequestText && incomingReqs.length === 0) {
          res.status(400).json({ error: 'Provide requestText, requirements, or sourceDocumentIds.' });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const filtered = filterWorkspaceDataset(dataset, req.authContext);

        const prepared = await prepareSolutionWithAi({
          sourceType,
          title: typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 160) : undefined,
          requestText: combinedRequestText,
          organization: typeof req.body.organization === 'string' ? req.body.organization.trim().slice(0, 160) : undefined,
          reference: typeof req.body.reference === 'string' ? req.body.reference.trim().slice(0, 80) : undefined,
          deadline: typeof req.body.deadline === 'string' ? req.body.deadline.trim().slice(0, 40) : undefined,
          requirements: incomingReqs,
          catalog: filtered.products,
          inventory: filtered.inventory,
          branchId: targetBranch,
          preparedByName: req.authContext.displayName || req.authContext.email,
          isLiveOdooCatalog: dataset.provenance.source === 'odoo-live',
        });

        // For tender workflows with a saved opportunityId, attach and persist the prepared solution in PostgreSQL!
        let updatedOpportunity: SavedOpportunityRecord | null = null;
        if (sourceType === 'tender' && typeof req.body.opportunityId === 'string' && req.body.opportunityId.trim()) {
          const oppId = req.body.opportunityId.trim();
          const oppRepo = getSalesWorkflowPersistence().savedOpportunities;
          const existingOpp = await oppRepo.getOpportunityById(oppId);
          if (existingOpp && isBranchAuthorized(req.authContext, existingOpp.branchId) && prepared.tenderPreparedSolution) {
            const baseAssessment: NonNullable<SavedOpportunityRecord['aiAssessment']> =
              existingOpp.aiAssessment ?? {
                summary: prepared.summary,
                extractedRequirements: prepared.requirements.map((r) => `${r.code}: ${r.specification}`),
                requestedProductsAndServices: prepared.recommendedItems.map((i) => `${i.productName} (${i.sku})`),
                productMatches: prepared.recommendedItems.slice(0, 6).map((i) => ({
                  productId: i.productId,
                  sku: i.sku,
                  productName: i.productName,
                  category: i.category,
                  fitLevel: 'Partial',
                  matchBasis: i.reason,
                  catalogSource: dataset.provenance.source === 'odoo-live' ? 'odoo-live' : 'synthetic-demo',
                })),
                complementarySolutions: [],
                eligibilityRequirements: [],
                requiredDocuments: [],
                statedDeadline: existingOpp.deadline ?? null,
                technicalFitSummary: prepared.compatibilityNotes[0] || prepared.summary,
                missingProductInfo: prepared.missingInfo,
                advisoryRelevance: 'Moderate Relevance',
                advisoryExplanation: prepared.summary,
                evidenceSnippets: [],
                analysisMode: prepared.analysisMode,
                analyzedAt: prepared.preparedAt,
                disclaimer: prepared.disclaimer,
              };
            updatedOpportunity = await oppRepo.saveOpportunity({
              ...existingOpp,
              extractedRequirements:
                existingOpp.extractedRequirements.length > 0
                  ? existingOpp.extractedRequirements
                  : prepared.requirements.map((r) => `${r.code}: ${r.specification}`),
              relevantProductMatches:
                existingOpp.relevantProductMatches.length > 0
                  ? existingOpp.relevantProductMatches
                  : prepared.recommendedItems.slice(0, 6).map((i) => ({
                      productId: i.productId,
                      sku: i.sku,
                      productName: i.productName,
                      category: i.category,
                      fitLevel: 'Partial',
                      matchBasis: i.reason,
                      catalogSource: dataset.provenance.source === 'odoo-live' ? 'odoo-live' : 'synthetic-demo',
                    })),
              aiAssessment: {
                ...baseAssessment,
                attachedSolution: prepared.tenderPreparedSolution,
              },
              internalStatus:
                existingOpp.internalStatus === 'New' || existingOpp.internalStatus === 'Under Evaluation'
                  ? 'Preparing Response'
                  : existingOpp.internalStatus,
              updatedAt: new Date().toISOString(),
            });
          }
        }

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'SYSTEM',
          action: 'SOLUTION_AI_PREPARED',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: updatedOpportunity?.id ?? prepared.id,
          branchId: targetBranch,
          detail: `AI prepared ${sourceType} solution "${prepared.title}" (${prepared.recommendedItems.length} item(s), mode=${prepared.analysisMode}, allowQuotation=${prepared.allowQuotation}).`,
        });

        res.json({
          solution: prepared,
          opportunity: updatedOpportunity,
        });
      } catch (error) {
        console.error('Failed to prepare solution with AI:', error);
        res.status(500).json({ error: 'Failed to prepare solution with AI.' });
      }
    },
  );

  // Step 6: Generate Tender / RFP Submission Documents (Technical Proposal, Compliance Matrix, Architecture, Cover Letter, BOQ)
  app.post(
    '/api/solutions/generate-submission-documents',
    authMiddleware,
    aiLimiterMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const targetBranch =
          typeof req.body.branchId === 'string' && req.body.branchId.trim() && req.body.branchId.toLowerCase() !== 'all'
            ? req.body.branchId.trim()
            : req.authContext.branchId;
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({ error: `Forbidden: Branch '${targetBranch}' is outside your authorized scope.` });
          return;
        }

        const rawSourceType = String(req.body.sourceType || 'tender').trim();
        const sourceType: 'rfp' | 'tender' | 'text-request' =
          rawSourceType === 'rfp' || rawSourceType === 'text-request' ? rawSourceType : 'tender';

        const validDocTypes = [
          'technical-proposal',
          'compliance-matrix',
          'solution-architecture',
          'cover-letter',
          'boq-schedule',
        ] as const;
        type ValidDocType = (typeof validDocTypes)[number];

        const requestedTypes: ValidDocType[] | undefined = Array.isArray(req.body.requestedTypes)
          ? req.body.requestedTypes
              .map((v: unknown) => String(v || '').trim())
              .filter((v: string): v is ValidDocType => (validDocTypes as readonly string[]).includes(v))
          : undefined;

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const filtered = filterWorkspaceDataset(dataset, req.authContext);
        const productById = new Map(filtered.products.map((p) => [p.id, p]));

        const items = Array.isArray(req.body.items)
          ? req.body.items
              .slice(0, 80)
              .filter((it: unknown): it is Record<string, unknown> => isPlainObject(it))
              .map((it) => {
                const pid = String(it.productId || '').trim();
                const cat = productById.get(pid);
                if (!cat) return null;
                const qty = Number(it.quantity);
                return {
                  productId: cat.id,
                  sku: cat.sku,
                  name: cat.name,
                  brand: cat.brand,
                  model: cat.model,
                  category: cat.category,
                  quantity: Number.isFinite(qty) && qty >= 1 ? Math.min(500, Math.floor(qty)) : 1,
                  groupName: typeof it.groupName === 'string' && it.groupName.trim() ? it.groupName.trim().slice(0, 60) : 'Main Equipment',
                  isOptional: it.isOptional === true,
                  warrantyMonths: cat.warrantyMonths,
                  specsSummary: cat.specsSummary,
                  notes: typeof it.notes === 'string' ? it.notes.trim().slice(0, 300) : undefined,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null)
          : [];

        const requirements = Array.isArray(req.body.requirements)
          ? req.body.requirements
              .slice(0, 50)
              .filter((r: unknown): r is Record<string, unknown> => isPlainObject(r))
              .map((r, idx) => ({
                code: String(r.code || r.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`).slice(0, 24),
                title: String(r.title || 'Requirement').slice(0, 120),
                specification: String(r.specification || r.title || '').trim().slice(0, 800),
                mandatory: r.mandatory !== false,
                reviewStatus: typeof r.reviewStatus === 'string' ? r.reviewStatus : undefined,
                sourceDocumentTitle: typeof r.sourceDocumentTitle === 'string' ? r.sourceDocumentTitle.slice(0, 160) : undefined,
              }))
              .filter((r) => r.specification.length > 0)
          : [];

        const supportingDocTitles = Array.isArray(req.body.supportingDocTitles)
          ? req.body.supportingDocTitles.map((v: unknown) => String(v || '').trim()).filter(Boolean).slice(0, 20)
          : [];

        const existingDocs = Array.isArray(req.body.existingDocs)
          ? req.body.existingDocs.filter((d: unknown): d is Record<string, unknown> => isPlainObject(d)).slice(0, 10)
          : undefined;

        const result = await generateSubmissionDocumentsWithAi({
          sourceType,
          title: typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 160) : 'Tender Submission Solution',
          organization: typeof req.body.organization === 'string' ? req.body.organization.trim().slice(0, 160) : '',
          reference: typeof req.body.reference === 'string' ? req.body.reference.trim().slice(0, 80) : undefined,
          deadline: typeof req.body.deadline === 'string' ? req.body.deadline.trim().slice(0, 40) : undefined,
          preparedByName: req.authContext.displayName || req.authContext.email,
          complianceStatus: typeof req.body.complianceStatus === 'string' ? req.body.complianceStatus.slice(0, 80) : undefined,
          compatibilityStatus: typeof req.body.compatibilityStatus === 'string' ? req.body.compatibilityStatus.slice(0, 80) : undefined,
          powerSummary: typeof req.body.powerSummary === 'string' ? req.body.powerSummary.slice(0, 300) : undefined,
          rackSummary: typeof req.body.rackSummary === 'string' ? req.body.rackSummary.slice(0, 300) : undefined,
          items,
          requirements,
          supportingDocTitles,
          notes: typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 1500) : undefined,
          isSynthetic: dataset.provenance.isSynthetic,
          requestedTypes: requestedTypes && requestedTypes.length > 0 ? requestedTypes : undefined,
          existingDocs: existingDocs as unknown as Parameters<typeof generateSubmissionDocumentsWithAi>[0]['existingDocs'],
        });

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'SYSTEM',
          action: 'SUBMISSION_DOCUMENTS_GENERATED',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: typeof req.body.solutionId === 'string' ? req.body.solutionId.slice(0, 80) : undefined,
          branchId: targetBranch,
          detail: `Generated ${result.documents.length} submission document draft(s) (mode=${result.analysisMode}, sourceType=${sourceType}).`,
        });

        res.json(result);
      } catch (error) {
        console.error('Failed to generate submission documents:', error);
        res.status(500).json({ error: 'Failed to generate submission documents.' });
      }
    },
  );

  // Conversational AI editing assistant for a single submission document draft
  app.post(
    '/api/solutions/submission-documents/revise',
    authMiddleware,
    aiLimiterMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const targetBranch =
          typeof req.body.branchId === 'string' && req.body.branchId.trim() && req.body.branchId.toLowerCase() !== 'all'
            ? req.body.branchId.trim()
            : req.authContext.branchId;
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({ error: `Forbidden: Branch '${targetBranch}' is outside your authorized scope.` });
          return;
        }

        const currentContent = typeof req.body.currentContent === 'string' ? req.body.currentContent.trim() : '';
        const instruction = typeof req.body.instruction === 'string' ? req.body.instruction.trim() : '';
        if (!currentContent || !instruction) {
          res.status(400).json({ error: 'Both document content and edit instruction are required.' });
          return;
        }

        const validDocTypes = [
          'technical-proposal',
          'compliance-matrix',
          'solution-architecture',
          'cover-letter',
          'boq-schedule',
        ] as const;
        type ValidDocType = (typeof validDocTypes)[number];
        const rawType = String(req.body.docType || 'technical-proposal').trim();
        const docType: ValidDocType = (validDocTypes as readonly string[]).includes(rawType)
          ? (rawType as ValidDocType)
          : 'technical-proposal';

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const filtered = filterWorkspaceDataset(dataset, req.authContext);
        const productById = new Map(filtered.products.map((p) => [p.id, p]));

        const items = Array.isArray(req.body.items)
          ? req.body.items
              .slice(0, 60)
              .filter((it: unknown): it is Record<string, unknown> => isPlainObject(it))
              .map((it) => {
                const pid = String(it.productId || '').trim();
                const cat = productById.get(pid);
                if (!cat) return null;
                const qty = Number(it.quantity);
                return {
                  productId: cat.id,
                  sku: cat.sku,
                  name: cat.name,
                  brand: cat.brand,
                  model: cat.model,
                  category: cat.category,
                  quantity: Number.isFinite(qty) && qty >= 1 ? Math.min(500, Math.floor(qty)) : 1,
                  groupName: typeof it.groupName === 'string' && it.groupName.trim() ? it.groupName.trim().slice(0, 60) : 'Main Equipment',
                  isOptional: it.isOptional === true,
                  warrantyMonths: cat.warrantyMonths,
                  specsSummary: cat.specsSummary,
                };
              })
              .filter((x): x is NonNullable<typeof x> => x !== null)
          : [];

        const requirements = Array.isArray(req.body.requirements)
          ? req.body.requirements
              .slice(0, 50)
              .filter((r: unknown): r is Record<string, unknown> => isPlainObject(r))
              .map((r, idx) => ({
                code: String(r.code || r.requirementCode || `REQ-${String(idx + 1).padStart(2, '0')}`).slice(0, 24),
                title: String(r.title || 'Requirement').slice(0, 120),
                specification: String(r.specification || r.title || '').trim().slice(0, 800),
                mandatory: r.mandatory !== false,
              }))
              .filter((r) => r.specification.length > 0)
          : [];

        const history = Array.isArray(req.body.history)
          ? req.body.history
              .slice(-6)
              .filter((m: unknown): m is { role: 'user' | 'assistant'; content: string } =>
                isPlainObject(m) && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string',
              )
          : [];

        const rawSourceType = String(req.body.sourceType || 'rfp').trim();
        const sourceType: 'rfp' | 'tender' | 'text-request' =
          rawSourceType === 'tender' || rawSourceType === 'text-request' ? rawSourceType : 'rfp';

        const result = await reviseSubmissionDocumentWithAi({
          docType,
          docTitle: typeof req.body.docTitle === 'string' && req.body.docTitle.trim() ? req.body.docTitle.trim().slice(0, 160) : docType,
          currentContent: currentContent.slice(0, 30000),
          instruction: instruction.slice(0, 1500),
          history,
          sourceType,
          title: typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 160) : 'Submission Document',
          organization: typeof req.body.organization === 'string' ? req.body.organization.trim().slice(0, 160) : '',
          reference: typeof req.body.reference === 'string' ? req.body.reference.trim().slice(0, 80) : undefined,
          items,
          requirements,
        });

        res.json(result);
      } catch (error) {
        console.error('Failed to revise submission document:', error);
        res.status(500).json({ error: 'Failed to revise document.' });
      }
    },
  );

  // External Public Tender & Opportunity Discovery (no separate ALTA tender app required)
  app.get(
    '/api/opportunities/sources',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (_req: AuthRequest, res) => {
      res.json({
        sources: getOpportunitySourcesWithStatus(),
        extensibleBoundaryNote:
          'Public Ethiopian and institutional procurement sources are listed with honest verification status. Restricted portals requiring login/CAPTCHA are never bypassed; upload tender documents manually for full evaluation.',
      });
    },
  );

  app.post(
    '/api/opportunities/sources/check',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (_req: AuthRequest, res) => {
      try {
        const sources = await checkPublicOpportunitySources();
        res.json({ sources, checkedAt: new Date().toISOString() });
      } catch (error) {
        console.error('Opportunity source health check error:', error);
        res.status(500).json({ error: 'Unable to check public tender sources right now.' });
      }
    },
  );

  app.get(
    '/api/opportunities/discover',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const includeDemo = req.query.includeDemo !== 'false';
        const result = await discoverPublicOpportunities({
          q: typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : undefined,
          sourceId: typeof req.query.sourceId === 'string' ? req.query.sourceId : undefined,
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
          organization: typeof req.query.organization === 'string' ? req.query.organization.slice(0, 120) : undefined,
          country: typeof req.query.country === 'string' ? req.query.country.slice(0, 80) : undefined,
          opportunityType: typeof req.query.opportunityType === 'string' ? req.query.opportunityType : undefined,
          publishedAfter: typeof req.query.publishedAfter === 'string' ? req.query.publishedAfter : undefined,
          deadlineBefore: typeof req.query.deadlineBefore === 'string' ? req.query.deadlineBefore : undefined,
          includeDemo,
        });
        res.json(result);
      } catch (error) {
        console.error('Opportunity discovery error:', error);
        res.status(500).json({ error: 'Failed to search external public opportunities.' });
      }
    },
  );

  app.post(
    '/api/opportunities/discover-url',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        if (!isPlainObject(req.body) || typeof req.body.url !== 'string' || !req.body.url.trim()) {
          res.status(400).json({ error: 'Provide a valid public procurement URL or feed link.' });
          return;
        }
        const rawUrl = req.body.url.trim();
        if (!isSafePublicUrl(rawUrl)) {
          res.status(400).json({
            error: 'URL blocked by public-network safety checks. Use a valid public http:// or https:// address.',
          });
          return;
        }
        const allowedSourceTypes: ExternalOpportunitySourceType[] = [
          'public-portal',
          'government-tender',
          'institutional-procurement',
          'corporate-announcement',
          'public-feed',
        ];
        const sourceType = allowedSourceTypes.includes(req.body.sourceType as ExternalOpportunitySourceType)
          ? (req.body.sourceType as ExternalOpportunitySourceType)
          : 'public-portal';

        const discovered = await discoverOpportunitiesFromPublicUrl(rawUrl, sourceType);
        res.status(discovered.blockedByPolicy ? 403 : 200).json(discovered);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unable to reach public URL.';
        res.status(502).json({
          opportunities: [],
          notice: `External source could not be read: ${msg}`,
        });
      }
    },
  );

  app.post(
    '/api/opportunities/analyze',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        if (!isPlainObject(req.body) || !isPlainObject(req.body.opportunity)) {
          res.status(400).json({ error: 'Request body must include an opportunity object.' });
          return;
        }
        const raw = req.body.opportunity as unknown as DiscoveredOpportunityRecord;
        const safeLink = sanitizeExternalLink(raw.originalLink) || sanitizeExternalLink(raw.sourceUrl) || '';
        const opportunity: DiscoveredOpportunityRecord = {
          ...raw,
          title: String(raw.title || '').slice(0, 200),
          description: String(raw.description || '').slice(0, 1200),
          rawSourceText: String(raw.rawSourceText || raw.description || raw.title || '').slice(0, 5000),
          procuringOrganization: String(raw.procuringOrganization || 'External Organization').slice(0, 160),
          originalLink: safeLink,
          sourceUrl: sanitizeExternalLink(raw.sourceUrl) || safeLink,
        };
        if (!opportunity.title) {
          res.status(400).json({ error: 'Opportunity title is required for analysis.' });
          return;
        }

        const ds = resolveDataSource();
        const rawDataset = await ds.loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(rawDataset, req.authContext);
        const filteredWorkspace = filterWorkspaceDataset(scopedDataset, req.authContext);

        const assessment = await analyzeOpportunityIntelligence({
          opportunity,
          catalog: filteredWorkspace.products,
          isLiveOdooCatalog: !scopedDataset.provenance.isSynthetic,
        });

        res.json({
          assessment,
          catalogSource: scopedDataset.provenance.isSynthetic ? 'synthetic-demo' : 'odoo-live',
        });
      } catch (error) {
        console.error('Opportunity AI analysis error:', error);
        res.status(500).json({ error: 'Failed to analyze opportunity intelligence.' });
      }
    },
  );

  // Saved External Opportunities (Internal AMU tracking only — uses existing sales-workflows repository)
  app.get(
    '/api/opportunities/saved',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const branchFilter =
          typeof req.query.branchId === 'string' && req.query.branchId.trim()
            ? req.query.branchId.trim()
            : undefined;
        if (branchFilter && branchFilter !== 'all' && branchFilter !== 'ALL' && !isBranchAuthorized(req.authContext, branchFilter)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchFilter);
          res.status(403).json({ error: `Forbidden: Branch '${branchFilter}' is outside your authorized scope.` });
          return;
        }
        const statusParam = typeof req.query.status === 'string' ? req.query.status : undefined;
        const internalStatus = SAVED_OPPORTUNITY_STATUSES.includes(statusParam as SavedOpportunityStatus)
          ? (statusParam as SavedOpportunityStatus)
          : undefined;
        const all = await getSalesWorkflowPersistence().savedOpportunities.listOpportunities({
          internalStatus,
          branchId: branchFilter && branchFilter !== 'all' && branchFilter !== 'ALL' ? branchFilter : undefined,
        });
        const scoped = all.filter((o) => isBranchAuthorized(req.authContext!, o.branchId));
        res.json({ opportunities: scoped });
      } catch (error) {
        console.error('Failed to list saved opportunities:', error);
        res.status(500).json({ error: 'Failed to load saved opportunities.' });
      }
    },
  );

  app.post(
    '/api/opportunities/saved',
    authMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        if (!isPlainObject(req.body) || !isPlainObject(req.body.opportunity)) {
          res.status(400).json({ error: 'Request body must contain an opportunity object.' });
          return;
        }
        const raw = req.body.opportunity as unknown as DiscoveredOpportunityRecord;
        const targetBranch =
          typeof req.body.branchId === 'string' && req.body.branchId.trim() && req.body.branchId !== 'all'
            ? req.body.branchId.trim()
            : req.authContext.branchId;
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({ error: `Forbidden: Branch '${targetBranch}' is outside your authorized scope.` });
          return;
        }

        const safeOriginalLink = sanitizeExternalLink(raw.originalLink) || sanitizeExternalLink(raw.sourceUrl);
        if (!safeOriginalLink) {
          res.status(400).json({ error: 'A valid http:// or https:// original source link is required to save an opportunity.' });
          return;
        }
        const validPriorities: OpportunityPriority[] = ['High', 'Medium', 'Low'];
        const priority: OpportunityPriority = validPriorities.includes(req.body.priority as OpportunityPriority)
          ? (req.body.priority as OpportunityPriority)
          : 'Medium';
        const internalStatus: SavedOpportunityStatus = SAVED_OPPORTUNITY_STATUSES.includes(req.body.internalStatus as SavedOpportunityStatus)
          ? (req.body.internalStatus as SavedOpportunityStatus)
          : 'New';

        const now = new Date().toISOString();
        const assessment = isPlainObject(req.body.aiAssessment)
          ? (req.body.aiAssessment as unknown as SavedOpportunityRecord['aiAssessment'])
          : undefined;
        const record: SavedOpportunityRecord = {
          id: createWorkflowId('opp'),
          sourceId: String(raw.sourceId || 'manual'),
          sourceName: String(raw.sourceName || 'Public Source').slice(0, 140),
          sourceType: raw.sourceType || 'public-portal',
          discoveryMode: raw.discoveryMode || 'live-public-page',
          isDemoFixture: Boolean(raw.isDemoFixture),
          sourceUrl: sanitizeExternalLink(raw.sourceUrl) || safeOriginalLink,
          originalLink: safeOriginalLink,
          referenceNumber: typeof raw.referenceNumber === 'string' ? raw.referenceNumber.slice(0, 80) : undefined,
          title: String(raw.title || '').slice(0, 200),
          procuringOrganization: String(raw.procuringOrganization || 'External Organization').slice(0, 160),
          country: typeof raw.country === 'string' ? raw.country.slice(0, 80) : undefined,
          region: typeof raw.region === 'string' ? raw.region.slice(0, 80) : undefined,
          category: String(raw.category || 'Public Procurement').slice(0, 80),
          opportunityType: raw.opportunityType || 'Public Tender',
          publicationDate: typeof raw.publicationDate === 'string' && raw.publicationDate ? raw.publicationDate : undefined,
          deadline: typeof raw.deadline === 'string' && raw.deadline ? raw.deadline : undefined,
          description: String(raw.description || '').slice(0, 1200),
          extractedRequirements: assessment?.extractedRequirements ?? [],
          relevantProductMatches: assessment?.productMatches ?? [],
          aiAssessment: assessment,
          assignedOwnerUid: req.authContext.uid,
          assignedOwnerName:
            typeof req.body.assignedOwnerName === 'string' && req.body.assignedOwnerName.trim()
              ? req.body.assignedOwnerName.trim().slice(0, 100)
              : req.authContext.displayName || req.authContext.email,
          priority,
          internalStatus,
          followUpDate: typeof req.body.followUpDate === 'string' && req.body.followUpDate ? req.body.followUpDate : undefined,
          followUpNotes: typeof req.body.followUpNotes === 'string' ? req.body.followUpNotes.slice(0, 1000) : undefined,
          branchId: targetBranch,
          createdByUid: req.authContext.uid,
          createdByEmail: req.authContext.email,
          createdAt: now,
          updatedAt: now,
          isInternalTrackingOnly: true,
        };
        if (!record.title) {
          res.status(400).json({ error: 'Opportunity title is required.' });
          return;
        }

        const saved = await getSalesWorkflowPersistence().savedOpportunities.saveOpportunity(record);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'SYSTEM',
          action: 'OPPORTUNITY_SAVED',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: saved.id,
          branchId: saved.branchId,
          detail: `Saved external opportunity "${saved.title}" (${saved.isDemoFixture ? 'demo' : 'live'}).`,
        });
        res.status(201).json({ opportunity: saved });
      } catch (error) {
        console.error('Failed to save opportunity:', error);
        res.status(500).json({ error: 'Failed to save opportunity.' });
      }
    },
  );

  app.patch(
    '/api/opportunities/saved/:id',
    authMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const id = String(req.params.id || '').trim();
        const repo = getSalesWorkflowPersistence().savedOpportunities;
        const existing = await repo.getOpportunityById(id);
        if (!existing) {
          res.status(404).json({ error: `Saved opportunity '${id}' not found.` });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, existing.branchId);
          res.status(403).json({ error: 'Forbidden: Opportunity is outside your branch scope.' });
          return;
        }
        const validPriorities: OpportunityPriority[] = ['High', 'Medium', 'Low'];
        const updated: SavedOpportunityRecord = {
          ...existing,
          internalStatus: SAVED_OPPORTUNITY_STATUSES.includes(req.body?.internalStatus)
            ? req.body.internalStatus
            : existing.internalStatus,
          priority: validPriorities.includes(req.body?.priority)
            ? req.body.priority
            : existing.priority,
          assignedOwnerName:
            typeof req.body?.assignedOwnerName === 'string'
              ? req.body.assignedOwnerName.trim().slice(0, 100)
              : existing.assignedOwnerName,
          followUpDate:
            typeof req.body?.followUpDate === 'string'
              ? req.body.followUpDate.trim() || undefined
              : existing.followUpDate,
          followUpNotes:
            typeof req.body?.followUpNotes === 'string'
              ? req.body.followUpNotes.slice(0, 1000)
              : existing.followUpNotes,
          aiAssessment: isPlainObject(req.body?.aiAssessment)
            ? (req.body.aiAssessment as unknown as SavedOpportunityRecord['aiAssessment'])
            : existing.aiAssessment,
          extractedRequirements: isPlainObject(req.body?.aiAssessment) && Array.isArray((req.body.aiAssessment as { extractedRequirements?: unknown }).extractedRequirements)
            ? ((req.body.aiAssessment as { extractedRequirements: string[] }).extractedRequirements).map(String).slice(0, 12)
            : existing.extractedRequirements,
          relevantProductMatches: isPlainObject(req.body?.aiAssessment) && Array.isArray((req.body.aiAssessment as { productMatches?: unknown }).productMatches)
            ? (req.body.aiAssessment as { productMatches: SavedOpportunityRecord['relevantProductMatches'] }).productMatches.slice(0, 8)
            : existing.relevantProductMatches,
          updatedAt: new Date().toISOString(),
        };
        const saved = await repo.saveOpportunity(updated);
        res.json({ opportunity: saved });
      } catch (error) {
        console.error('Failed to update saved opportunity:', error);
        res.status(500).json({ error: 'Failed to update saved opportunity.' });
      }
    },
  );

  app.delete(
    '/api/opportunities/saved/:id',
    authMiddleware,
    requireAnyPermission('createQuotations', 'approveQuotations', 'manageUsersAndIntegrations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const id = String(req.params.id || '').trim();
        const repo = getSalesWorkflowPersistence().savedOpportunities;
        const existing = await repo.getOpportunityById(id);
        if (!existing) {
          res.status(404).json({ error: `Saved opportunity '${id}' not found.` });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, existing.branchId);
          res.status(403).json({ error: 'Forbidden: Opportunity is outside your branch scope.' });
          return;
        }
        await repo.deleteOpportunity(id);
        res.json({ deleted: true, id });
      } catch (error) {
        console.error('Failed to delete saved opportunity:', error);
        res.status(500).json({ error: 'Failed to delete saved opportunity.' });
      }
    },
  );

  // Kept only as an unconfigured extensible stub — separate ALTA tender app integration is not required now.
  app.get(
    '/api/tenders/opportunities',
    authMiddleware,
    requireAnyAgent('sales', 'executive', 'product'),
    async (_req: AuthRequest, res) => {
      res.json({
        configured: false,
        mode: 'unconfigured',
        tenders: [],
        missingIntegrationFields: [],
        notice:
          'Direct integration with a separate ALTA tender management application is not required. Use External Opportunity Discovery (/api/opportunities/discover) to find and track public tenders.',
      });
    },
  );

  // Proactive Notifications: low stock, quiet customers, warranty expiry, pending quotes, unreviewed RFPs, saved opportunity alerts
  app.get(
    '/api/notifications',
    authMiddleware,
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) { res.status(401).json({ error: 'Unauthorized.' }); return; }
        const branchFilter =
          typeof req.query.branchFilter === 'string' && req.query.branchFilter.trim()
            ? req.query.branchFilter.trim()
            : undefined;
        if (branchFilter && branchFilter !== 'ALL' && !isBranchAuthorized(req.authContext, branchFilter)) {
          res.status(403).json({ error: `Forbidden: Branch '${branchFilter}' is outside your authorized scope.` });
          return;
        }
        const ds = resolveDataSource();
        const rawDataset = await ds.loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(rawDataset, req.authContext, branchFilter);
        const svc = await resolveKnowledgeService();
        const docs = (await svc.listAuthorizedDocuments(req.authContext, branchFilter)).filter(
          (d) => req.authContext!.permissions.viewCostsAndMargins || d.category !== 'Pricing Policy',
        );
        const allSavedOpps = await getSalesWorkflowPersistence().savedOpportunities.listOpportunities();
        const scopedSavedOpps = allSavedOpps.filter((o) =>
          isBranchAuthorized(req.authContext!, o.branchId),
        );
        const allInteractions = await getSalesWorkflowPersistence().interactions.listInteractions();
        const scopedInteractions = allInteractions.filter((note) =>
          isBranchAuthorized(req.authContext!, note.branchId),
        );

        const notifications = computeWorkspaceNotifications({
          authContext: req.authContext,
          products: scopedDataset.products,
          inventory: scopedDataset.inventory,
          customers: scopedDataset.customers,
          assets: scopedDataset.assets,
          quotations: scopedDataset.quotations,
          branches: scopedDataset.branches,
          knowledgeDocs: docs,
          savedOpportunities: scopedSavedOpps,
          interactions: scopedInteractions,
        });

        res.json({
          notifications,
          generatedAt: new Date().toISOString(),
          isDemoData: scopedDataset.provenance.isSynthetic,
        });
      } catch (error) {
        console.error('Failed to compute notifications:', error);
        res.status(500).json({ error: 'Failed to load workspace notifications.' });
      }
    },
  );

  app.get(
    '/api/analytics/demand-inventory',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    requireAnyPermission(
      'manageInventory',
      'approvePurchaseOrders',
      'createQuotations',
      'approveQuotations',
    ),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const horizonValue = req.query.horizonDays;
        const horizonDays = horizonValue === undefined ? 30 : Number(horizonValue);
        if (![7, 30, 60, 90, 180].includes(horizonDays)) {
          res.status(400).json({ error: 'horizonDays must be one of 7, 30, 60, 90, or 180.' });
          return;
        }
        const rawBranchId = req.query.branchId;
        if (rawBranchId !== undefined && typeof rawBranchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a single string when provided.' });
          return;
        }
        const branchId =
          typeof rawBranchId === 'string' && rawBranchId.trim()
            ? rawBranchId.trim()
            : undefined;
        if (branchId && !isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({
            error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.`,
          });
          return;
        }
        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, branchId);
        const filteredDataset = filterWorkspaceDataset(scopedDataset, req.authContext);
        const intelligence = buildDemandInventoryIntelligence(
          filteredDataset,
          horizonDays as ForecastHorizon,
          new Date().toISOString().slice(0, 10),
          branchId,
        );
        res.json(intelligence);
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeServerOdooError(error),
            code: error.code,
            mode: 'odoo-readonly',
          });
          return;
        }
        console.error('Demand and inventory intelligence failed:', error);
        res.status(500).json({ error: 'Failed to compute authorized demand and inventory intelligence.' });
      }
    },
  );

  app.get(
    '/api/analytics/forecast/combined',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const horizonValue = req.query.horizonDays;
        const horizonDays = horizonValue === undefined ? 30 : Number(horizonValue);
        if (![7, 30, 60, 90, 180].includes(horizonDays)) {
          res.status(400).json({ error: 'horizonDays must be one of 7, 30, 60, 90, or 180.' });
          return;
        }
        const rawBranchId = req.query.branchId;
        if (rawBranchId !== undefined && typeof rawBranchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a single string when provided.' });
          return;
        }
        const branchId =
          typeof rawBranchId === 'string' && rawBranchId.trim()
            ? rawBranchId.trim()
            : undefined;
        if (branchId && !isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({
            error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.`,
          });
          return;
        }
        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, branchId);
        const filteredDataset = filterWorkspaceDataset(scopedDataset, req.authContext);
        const intelligence = buildDemandInventoryIntelligence(
          filteredDataset,
          horizonDays as ForecastHorizon,
          new Date().toISOString().slice(0, 10),
          branchId,
        );
        const workflowStore = getSalesWorkflowPersistence();
        const [allDrafts, allOpportunities] = await Promise.all([
          workflowStore.drafts.listDrafts().catch(() => []),
          workflowStore.savedOpportunities.listOpportunities().catch(() => []),
        ]);
        const scopedDrafts = allDrafts.filter(
          (d) =>
            (!branchId || d.branchId === branchId) &&
            isBranchAuthorized(req.authContext!, d.branchId),
        );
        const scopedOpps = allOpportunities.filter(
          (op) =>
            (!branchId || op.branchId === branchId) &&
            isBranchAuthorized(req.authContext!, op.branchId),
        );
        const externalState = getExternalForecastState(horizonDays as ForecastHorizon);
        const combined = buildCombinedForecast({
          intelligence,
          inventory: filteredDataset.inventory,
          quotations: filteredDataset.quotations,
          drafts: scopedDrafts,
          replenishments: filteredDataset.replenishmentOpportunities,
          savedOpportunities: scopedOpps,
          externalAnalysis: externalState.externalAnalysis,
          customSignals: externalState.customSignals,
          hasAiKey: externalState.hasAiKey,
        });
        res.json(combined);
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        console.error('Combined forecast failed:', error);
        res.status(500).json({ error: 'Failed to compute combined demand forecast.' });
      }
    },
  );

  app.post(
    '/api/analytics/forecast/external/analyze',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const rawHorizon = Number(req.body?.horizonDays ?? 30);
        const horizonDays = ([7, 30, 60, 90, 180].includes(rawHorizon) ? rawHorizon : 30) as ForecastHorizon;
        const region =
          typeof req.body?.region === 'string' && req.body.region.trim()
            ? req.body.region.trim().slice(0, 80)
            : 'Ethiopia / East Africa';
        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const categories = Array.from(new Set(dataset.products.map((p) => p.category)));
        const result = await runLiveExternalMarketAnalysis({
          categories,
          horizonDays,
          region,
        });
        res.json(result);
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'External market analysis failed.';
        const status = /GEMINI_API_KEY/i.test(msg) ? 503 : 502;
        res.status(status).json({ error: msg });
      }
    },
  );

  app.post(
    '/api/analytics/forecast/external/signals',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const title = String(req.body?.title ?? '').trim();
        if (!title) {
          res.status(400).json({ error: 'Signal title is required.' });
          return;
        }
        const impactPct = Number(req.body?.impactPct);
        if (!Number.isFinite(impactPct) || impactPct < -35 || impactPct > 50) {
          res.status(400).json({ error: 'Impact % must be between -35 and 50.' });
          return;
        }
        const allowedCategories: ExternalSignalCategory[] = [
          'Macro & FX',
          'Seasonal',
          'Industry Demand',
          'Supply & Logistics',
          'Public Tenders',
          'Custom',
        ];
        const rawCategory = String(req.body?.signalCategory ?? 'Custom');
        const signalCategory: ExternalSignalCategory = allowedCategories.includes(
          rawCategory as ExternalSignalCategory,
        )
          ? (rawCategory as ExternalSignalCategory)
          : 'Custom';
        const created = addCustomExternalSignal({
          title,
          signalCategory,
          scope: String(req.body?.scope ?? 'ALL').trim() || 'ALL',
          impactPct,
          rationale: String(req.body?.rationale ?? '').trim(),
          sourceNote: typeof req.body?.sourceNote === 'string' ? req.body.sourceNote : undefined,
        });
        res.status(201).json({ signal: created });
      } catch (error) {
        console.error('Failed to add custom external signal:', error);
        res.status(500).json({ error: 'Failed to save external signal.' });
      }
    },
  );

  app.delete(
    '/api/analytics/forecast/external/signals/:id',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const id = String(req.params.id ?? '').trim();
        if (!id) {
          res.status(400).json({ error: 'Signal ID is required.' });
          return;
        }
        const removed = deleteCustomExternalSignal(id);
        if (!removed) {
          res.status(404).json({ error: 'External signal not found.' });
          return;
        }
        res.json({ deleted: true, id });
      } catch (error) {
        console.error('Failed to delete custom external signal:', error);
        res.status(500).json({ error: 'Failed to delete external signal.' });
      }
    },
  );

  app.post(
    '/api/analytics/forecast',
    authMiddleware,
    requireAnyAgent('inventory', 'sales', 'executive'),
    requireAnyPermission(
      'manageInventory',
      'approvePurchaseOrders',
      'createQuotations',
      'approveQuotations',
    ),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'productId',
          'sku',
          'branchId',
          'horizonDays',
          'algorithm',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Forecasts use server-authorized records only.`,
          });
          return;
        }

        const { productId, sku, branchId, horizonDays, algorithm } = req.body;
        if (
          (typeof productId !== 'string' || !productId.trim()) &&
          (typeof sku !== 'string' || !sku.trim())
        ) {
          res.status(400).json({ error: 'Either productId or sku is required.' });
          return;
        }

        let validHorizon: ForecastHorizon = 30;
        if (horizonDays !== undefined) {
          const hNum = Number(horizonDays);
          if (![7, 30, 60, 90, 180].includes(hNum)) {
            res.status(400).json({ error: 'horizonDays must be one of 7, 30, 60, 90, or 180.' });
            return;
          }
          validHorizon = hNum as ForecastHorizon;
        }

        if (algorithm !== undefined) {
          if (
            typeof algorithm !== 'string' ||
            !['SMA'].includes(algorithm)
          ) {
            res.status(400).json({ error: 'Invalid forecast algorithm.' });
            return;
          }
        }

        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string when provided.' });
          return;
        }
        const cleanBranchId = typeof branchId === 'string' && branchId.trim() ? branchId.trim() : undefined;
        if (cleanBranchId && !isBranchAuthorized(req.authContext, cleanBranchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchId);
          res.status(403).json({
            error: `Forbidden: Branch '${cleanBranchId}' is outside your authorized branch scope.`,
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, cleanBranchId);
        const targetProduct = scopedDataset.products.find(
          (p) =>
            (typeof productId === 'string' && p.id === productId.trim()) ||
            (typeof sku === 'string' && p.sku.toLowerCase() === sku.trim().toLowerCase()),
        );
        if (!targetProduct) {
          res.status(404).json({ error: 'Product not found in authorized catalog.' });
          return;
        }

        const scopedInventory = scopedDataset.inventory;

        const demandInventory = buildDemandInventoryIntelligence(
          scopedDataset,
          validHorizon,
          new Date().toISOString().slice(0, 10),
          cleanBranchId,
        );
        const forecast = demandInventory.products.find(
          (analysis) => analysis.productId === targetProduct.id,
        );
        if (!forecast) {
          res.status(404).json({ error: 'Product demand history was not found in authorized scope.' });
          return;
        }

        const branchHealth = scopedInventory
          .filter((i) => i.productId === targetProduct.id)
          .map((item) =>
            filterInventoryHealthForPermissions(
              analyzeInventoryItem(item, targetProduct),
              req.authContext!.permissions,
            ),
          );

        res.json({
          forecast,
          branchHealth,
          provenance: scopedDataset.provenance,
        });
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeServerOdooError(error),
            code: error.code,
          });
          return;
        }
        console.error('Forecast calculation failed:', error);
        res.status(500).json({ error: 'Failed to compute demand forecast.' });
      }
    },
  );

  app.post(
    '/api/sales-copilot/quotation-draft',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'executive'),
    requirePermission('createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'customerId',
          'branchId',
          'items',
          'discountPct',
          'deliveryFee',
          'paymentTerms',
          'notes',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported request field(s): ${unexpected.join(', ')}.` });
          return;
        }

        const customerId = typeof req.body.customerId === 'string' ? req.body.customerId.trim() : '';
        const branchId = typeof req.body.branchId === 'string' ? req.body.branchId.trim() : '';
        if (!customerId) {
          res.status(400).json({ error: 'customerId is required.' });
          return;
        }
        if (!branchId) {
          res.status(400).json({ error: 'branchId is required.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
          return;
        }
        if (!Array.isArray(req.body.items) || req.body.items.length === 0) {
          res.status(400).json({ error: 'items must contain at least one line item.' });
          return;
        }

        const requestedItems: Array<{ productId: string; sku: string; quantity: number; unitPrice?: number }> = [];
        for (const item of req.body.items) {
          if (!isPlainObject(item)) {
            res.status(400).json({ error: 'Each quotation item must be an object.' });
            return;
          }
          const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
          const sku = typeof item.sku === 'string' ? item.sku.trim() : '';
          if (!productId && !sku) {
            res.status(400).json({ error: 'Each quotation item requires productId or sku.' });
            return;
          }
          const quantity = Number(item.quantity);
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
            res.status(400).json({ error: 'Each quotation quantity must be an integer from 1 to 500.' });
            return;
          }
          const unitPrice =
            item.unitPrice === undefined || item.unitPrice === null || item.unitPrice === ''
              ? undefined
              : Number(item.unitPrice);
          if (
            unitPrice !== undefined &&
            (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1_000_000_000)
          ) {
            res.status(400).json({ error: 'Each quotation unitPrice must be a valid ETB amount between 0 and 1,000,000,000.' });
            return;
          }
          requestedItems.push({ productId, sku, quantity, unitPrice });
        }

        const discountPct = req.body.discountPct === undefined ? 0 : Number(req.body.discountPct);
        const deliveryFee = req.body.deliveryFee === undefined ? 0 : Number(req.body.deliveryFee);
        if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 50) {
          res.status(400).json({ error: 'discountPct must be between 0 and 50.' });
          return;
        }
        if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
          res.status(400).json({ error: 'deliveryFee must be a non-negative number.' });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scoped = filterDatasetByBranchScope(dataset, req.authContext, branchId);
        const customer = scoped.customers.find(
          (candidate: (typeof scoped.customers)[number]) =>
            candidate.id === customerId &&
            candidate.branchId === branchId &&
            isBranchAuthorized(req.authContext!, candidate.branchId),
        );
        if (!customer) {
          res.status(400).json({ error: 'customerId is not in the authorized branch scope.' });
          return;
        }

        const normalizedItems = requestedItems.map((item) => {
          const product = scoped.products.find(
            (candidate: (typeof scoped.products)[number]) => candidate.id === item.productId ||
              (!!item.sku && candidate.sku.toLowerCase() === item.sku.toLowerCase()),
          );
          return product ? { productId: product.id, quantity: item.quantity, unitPrice: item.unitPrice } : null;
        });
        if (normalizedItems.some((item) => item === null)) {
          res.status(400).json({ error: 'One or more products are outside the authorized catalog.' });
          return;
        }

        const calculation = calculateQuotationDeterministic(
          normalizedItems as Array<{ productId: string; quantity: number; unitPrice?: number }>,
          scoped.products,
          scoped.inventory,
          branchId,
          discountPct,
          deliveryFee,
        );
        const filtered = filterPricingResultForPermissions(
          calculation,
          req.authContext.permissions,
        );
        res.status(201).json({
          advisoryOnly: true,
          status: 'Draft',
          officialSystemOfRecord: 'Odoo 18',
          provenance: scoped.provenance,
          customerId: customer.id,
          customerName: customer.name,
          branchId,
          paymentTerms:
            typeof req.body.paymentTerms === 'string' && req.body.paymentTerms.trim()
              ? req.body.paymentTerms.trim()
              : 'Review required',
          notes:
            typeof req.body.notes === 'string' && req.body.notes.trim()
              ? req.body.notes.trim()
              : 'Advisory draft only. Create and approve the official quotation in Odoo 18.',
          ...filtered,
          disclaimer: 'Advisory draft only; indicative calculations do not create an official quotation.',
        });
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        console.error('Sales Copilot quotation draft preparation failed:', error);
        res.status(500).json({ error: 'Failed to prepare the authorized advisory quotation draft.' });
      }
    },
  );

  // --- AMU Customer Intake, Duplicate Check, Interactions & Persistent Quotation Drafts ---
  const VALID_SEGMENTS: readonly CustomerSegment[] = [
    'Corporate Enterprise',
    'Banking & Finance',
    'Government & NGO',
    'SME',
    'Education & Healthcare',
  ];
  const VALID_INTERACTION_TYPES: readonly CustomerInteractionType[] = [
    'conversation',
    'meeting-note',
    'requirement',
    'preference',
    'follow-up',
    'ai-summary',
  ];

  function buildServerQuotationDraftLines(
    rawLines: Array<{
      productId?: string;
      sku?: string;
      quantity: number;
      unitPrice?: number;
      discountPct?: number;
      description?: string;
      compatibilityNote?: string;
    }>,
    scopedProducts: DomainDataset['products'],
    scopedInventory: DomainDataset['inventory'],
    branchId: string,
    isSynthetic: boolean,
  ): { lines: AmuQuotationDraftLine[]; subtotal: number | null; unavailablePriceCount: number; totalCost: number; allCostsKnown: boolean } | { error: string } {
    const built: AmuQuotationDraftLine[] = [];
    let runningSubtotal = 0;
    let unavailablePriceCount = 0;
    let totalCost = 0;
    let allCostsKnown = true;

    for (const raw of rawLines) {
      const product = scopedProducts.find(
        (p) =>
          (raw.productId && p.id === raw.productId) ||
          (raw.sku && p.sku.toLowerCase() === raw.sku.toLowerCase()),
      );
      if (!product) {
        return { error: `Product '${raw.sku || raw.productId}' is not available in the authorized catalog.` };
      }

      const inv = scopedInventory.find((i) => i.productId === product.id && i.branchId === branchId);
      const netAvailable = inv ? Math.max(0, inv.availableQty - inv.committedQty) : null;
      const stockStatus =
        netAvailable === null
          ? 'Stock unavailable'
          : netAvailable >= raw.quantity
            ? 'In Stock'
            : netAvailable > 0
              ? 'Partial Stock'
              : 'Out of Stock';

      const lineDiscountPct =
        raw.discountPct !== undefined && Number.isFinite(raw.discountPct)
          ? Math.max(0, Math.min(50, raw.discountPct))
          : 0;
      const catalogHasValidPrice = typeof product.sellingPrice === 'number' && Number.isFinite(product.sellingPrice) && product.sellingPrice > 0;
      const hasCustomOverride =
        typeof raw.unitPrice === 'number' &&
        Number.isFinite(raw.unitPrice) &&
        raw.unitPrice >= 0 &&
        raw.unitPrice <= 1_000_000_000 &&
        (!catalogHasValidPrice || Math.abs(raw.unitPrice - product.sellingPrice) > 0.009);
      const unitPrice = hasCustomOverride
        ? Number(raw.unitPrice!.toFixed(2))
        : catalogHasValidPrice
          ? product.sellingPrice
          : null;
      const hasValidPrice = unitPrice !== null;
      const lineTotal =
        unitPrice !== null
          ? Number((unitPrice * raw.quantity * (1 - lineDiscountPct / 100)).toFixed(2))
          : null;
      const priceProvenance: AmuQuotationDraftLine['priceProvenance'] = hasCustomOverride
        ? 'amu-local'
        : hasValidPrice
          ? product.localBranchId ? 'amu-local' : isSynthetic
            ? 'synthetic-demo'
            : 'official-odoo'
          : 'unavailable';

      if (lineTotal !== null) {
        runningSubtotal += lineTotal;
      } else {
        unavailablePriceCount += 1;
      }

      const hasValidCost = typeof product.costPrice === 'number' && Number.isFinite(product.costPrice) && product.costPrice > 0;
      if (hasValidCost) {
        totalCost += product.costPrice * raw.quantity;
      } else {
        allCostsKnown = false;
      }

      built.push({
        id: createWorkflowId('line'),
        productId: product.id,
        sku: product.sku,
        productName: product.name,
        description: raw.description?.trim().slice(0, 500) || undefined,
        quantity: raw.quantity,
        uomId: product.uomId,
        uomName: product.uomName || 'Unit',
        unitPrice,
        discountPct: lineDiscountPct > 0 ? lineDiscountPct : undefined,
        taxIds: product.taxIds && product.taxIds.length > 0 ? product.taxIds : undefined,
        taxLabel: product.taxIds && product.taxIds.length > 0 ? `${product.taxIds.length} Odoo tax rule(s)` : undefined,
        lineTotal,
        priceProvenance,
        stockStatus,
        netAvailable,
        compatibilityNote: raw.compatibilityNote,
        unitCost: hasValidCost ? product.costPrice : undefined,
      });
    }

    return {
      lines: built,
      subtotal: unavailablePriceCount === built.length && built.length > 0 ? null : Number(runningSubtotal.toFixed(2)),
      unavailablePriceCount,
      totalCost,
      allCostsKnown,
    };
  }

  function recomputeDraftTotals(
    lines: AmuQuotationDraftLine[],
    discountPct: number,
    deliveryFee: number,
    subtotalRaw: number | null,
    totalCost: number,
    allCostsKnown: boolean,
  ) {
    if (subtotalRaw === null) {
      return {
        subtotal: null,
        discountAmount: null,
        estimatedTotal: null,
        estimatedMarginPct: undefined as number | undefined,
        estimatedGrossProfit: undefined as number | undefined,
      };
    }
    const discountAmount = Number((subtotalRaw * (discountPct / 100)).toFixed(2));
    const netGoods = Math.max(0, subtotalRaw - discountAmount);
    const estimatedTotal = Number((netGoods + deliveryFee).toFixed(2));
    const estimatedGrossProfit =
      allCostsKnown && lines.length > 0 && lines.every((l) => l.unitPrice !== null)
        ? Number((netGoods - totalCost).toFixed(2))
        : undefined;
    const estimatedMarginPct =
      estimatedGrossProfit !== undefined && netGoods > 0
        ? Number(((estimatedGrossProfit / netGoods) * 100).toFixed(1))
        : undefined;
    return {
      subtotal: subtotalRaw,
      discountAmount,
      estimatedTotal,
      estimatedMarginPct,
      estimatedGrossProfit,
    };
  }

  app.get(
    '/api/customer-intakes',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'product', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const branchFilter = typeof req.query.branchId === 'string' && req.query.branchId.trim() ? req.query.branchId.trim() : undefined;
        if (branchFilter && !isBranchAuthorized(req.authContext, branchFilter)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchFilter);
          res.status(403).json({ error: `Forbidden: Branch '${branchFilter}' is outside your authorized branch scope.` });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const all = await store.intakes.listIntakes();
        const visible = all
          .filter((r) => isBranchAuthorized(req.authContext!, r.branchId))
          .filter((r) => !branchFilter || r.branchId === branchFilter)
          .map((r) => redactIntakeForPermissions(r, req.authContext!.permissions));
        res.json({ intakes: visible, durable: store.durable, backend: store.backend });
      } catch (error) {
        console.error('Failed to list customer intakes:', error);
        res.status(500).json({ error: 'Failed to load customer intakes.' });
      }
    },
  );

  app.post(
    '/api/customer-intakes/duplicate-check',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'product', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const companyName = typeof req.body.companyName === 'string' ? req.body.companyName.trim() : '';
        if (!companyName || companyName.length > 200) {
          res.status(400).json({ error: 'companyName is required (max 200 characters).' });
          return;
        }
        const contactEmail = typeof req.body.contactEmail === 'string' ? req.body.contactEmail.trim() : undefined;
        const contactPhone = typeof req.body.contactPhone === 'string' ? req.body.contactPhone.trim() : undefined;
        const excludeIntakeId = typeof req.body.excludeIntakeId === 'string' ? req.body.excludeIntakeId.trim() : undefined;

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scoped = filterDatasetByBranchScope(dataset, req.authContext);
        const store = getSalesWorkflowPersistence();
        const existingIntakes = (await store.intakes.listIntakes()).filter((i) =>
          isBranchAuthorized(req.authContext!, i.branchId),
        );
        const matches = findCustomerDuplicates(
          { companyName, contactEmail, contactPhone, excludeIntakeId },
          scoped.customers,
          existingIntakes,
          scoped.provenance.isSynthetic,
        );
        res.json({
          checkedAt: new Date().toISOString(),
          provenance: scoped.provenance,
          matchCount: matches.length,
          highConfidenceCount: matches.filter((m) => m.confidence === 'High').length,
          matches,
        });
      } catch (error) {
        console.error('Customer duplicate check failed:', error);
        res.status(500).json({ error: 'Failed to run duplicate check.' });
      }
    },
  );

  app.post(
    '/api/customer-intakes',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'companyName',
          'segment',
          'branchId',
          'contactName',
          'contactEmail',
          'contactPhone',
          'city',
          'requirementsSummary',
          'notes',
          'status',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const companyName = typeof req.body.companyName === 'string' ? req.body.companyName.trim() : '';
        if (!companyName || companyName.length > 200) {
          res.status(400).json({ error: 'companyName is required (max 200 characters).' });
          return;
        }
        const branchId =
          typeof req.body.branchId === 'string' && req.body.branchId.trim()
            ? req.body.branchId.trim()
            : req.authContext.branchId || 'branch_addis_hq';
        if (!isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
          return;
        }
        const segment = VALID_SEGMENTS.includes(req.body.segment as CustomerSegment)
          ? (req.body.segment as CustomerSegment)
          : 'Corporate Enterprise';
        const requirementsSummary =
          typeof req.body.requirementsSummary === 'string' ? req.body.requirementsSummary.trim().slice(0, 2000) : '';
        const status: CustomerIntakeRecord['status'] =
          req.body.status === 'qualified' ? 'qualified' : 'draft-intake';

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scoped = filterDatasetByBranchScope(dataset, req.authContext);
        const store = getSalesWorkflowPersistence();
        const existingIntakes = (await store.intakes.listIntakes()).filter((i) =>
          isBranchAuthorized(req.authContext!, i.branchId),
        );
        const contactEmail = typeof req.body.contactEmail === 'string' ? req.body.contactEmail.trim().slice(0, 160) : undefined;
        const contactPhone = typeof req.body.contactPhone === 'string' ? req.body.contactPhone.trim().slice(0, 60) : undefined;
        const duplicates = findCustomerDuplicates(
          { companyName, contactEmail, contactPhone },
          scoped.customers,
          existingIntakes,
          scoped.provenance.isSynthetic,
        );

        const now = new Date().toISOString();
        const record: CustomerIntakeRecord = {
          id: createWorkflowId('intake'),
          companyName,
          segment,
          branchId,
          contactName: typeof req.body.contactName === 'string' ? req.body.contactName.trim().slice(0, 140) : undefined,
          contactEmail,
          contactPhone,
          city: typeof req.body.city === 'string' ? req.body.city.trim().slice(0, 100) : undefined,
          requirementsSummary,
          notes: typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : undefined,
          status,
          officialOdooCustomerId: null,
          handoffConfirmed: false,
          duplicateCheckSummary: {
            checkedAt: now,
            matchCount: duplicates.length,
            highConfidenceCount: duplicates.filter((m) => m.confidence === 'High').length,
          },
          ownerUid: req.authContext.uid,
          createdByEmail: req.authContext.email,
          createdAt: now,
          updatedAt: now,
        };
        await store.intakes.saveIntake(record);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'AMU_CUSTOMER_INTAKE_CREATE',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: record.id,
          branchId: record.branchId,
          detail: `Created customer intake "${record.companyName}" (not an official Odoo customer).`,
        });

        res.status(201).json({
          intake: redactIntakeForPermissions(record, req.authContext.permissions),
          duplicates,
          officialOdooRecordCreated: false,
        });
      } catch (error) {
        console.error('Failed to create customer intake:', error);
        res.status(500).json({ error: 'Failed to create customer intake.' });
      }
    },
  );

  app.patch(
    '/api/customer-intakes/:id',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.intakes.getIntakeById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Customer intake not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, existing.branchId);
          res.status(403).json({ error: 'Forbidden: Intake is outside your authorized branch scope.' });
          return;
        }
        const updated: CustomerIntakeRecord = {
          ...existing,
          companyName:
            typeof req.body.companyName === 'string' && req.body.companyName.trim()
              ? req.body.companyName.trim().slice(0, 200)
              : existing.companyName,
          segment: VALID_SEGMENTS.includes(req.body.segment as CustomerSegment)
            ? (req.body.segment as CustomerSegment)
            : existing.segment,
          contactName: typeof req.body.contactName === 'string' ? req.body.contactName.trim().slice(0, 140) : existing.contactName,
          contactEmail: typeof req.body.contactEmail === 'string' ? req.body.contactEmail.trim().slice(0, 160) : existing.contactEmail,
          contactPhone: typeof req.body.contactPhone === 'string' ? req.body.contactPhone.trim().slice(0, 60) : existing.contactPhone,
          city: typeof req.body.city === 'string' ? req.body.city.trim().slice(0, 100) : existing.city,
          requirementsSummary:
            typeof req.body.requirementsSummary === 'string'
              ? req.body.requirementsSummary.trim().slice(0, 2000)
              : existing.requirementsSummary,
          notes: typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : existing.notes,
          status:
            req.body.status === 'draft-intake' ||
            req.body.status === 'qualified' ||
            req.body.status === 'archived'
              ? req.body.status
              : existing.status,
          updatedAt: new Date().toISOString(),
        };
        await store.intakes.saveIntake(updated);
        res.json({ intake: redactIntakeForPermissions(updated, req.authContext.permissions) });
      } catch (error) {
        console.error('Failed to update customer intake:', error);
        res.status(500).json({ error: 'Failed to update customer intake.' });
      }
    },
  );

  app.post(
    '/api/customer-intakes/:id/confirm-odoo-handoff',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body) || req.body.confirmHandoff !== true) {
          res.status(400).json({
            error: 'Explicit human confirmation (confirmHandoff: true) is required before queuing an Odoo 18 customer handoff.',
          });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.intakes.getIntakeById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Customer intake not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, existing.branchId);
          res.status(403).json({ error: 'Forbidden: Intake is outside your authorized branch scope.' });
          return;
        }

        const now = new Date().toISOString();
        const diagnostics = await buildIntegrationDiagnostics(resolveDataSource(), { probe: false });
        const odooConnected =
          diagnostics.mode === 'odoo-readonly' &&
          diagnostics.configPresent &&
          diagnostics.connectionStatus === 'connected';
        const message = odooConnected
          ? 'Saved and queued for your main customer list (Odoo). Automatic sync will be turned on shortly.'
          : 'Saved and waiting to sync with your main customer list (not connected right now).';

        const updated: CustomerIntakeRecord = {
          ...existing,
          status: 'handoff-queued',
          handoffConfirmed: true,
          handoffRequestedAt: now,
          handoffRequestedByUid: req.authContext.uid,
          handoffStatusMessage: message,
          officialOdooCustomerId: null,
          updatedAt: now,
        };
        await store.intakes.saveIntake(updated);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'AMU_CUSTOMER_ODOO_HANDOFF_CONFIRMED',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: updated.id,
          branchId: updated.branchId,
          detail: `Human-confirmed Odoo 18 customer handoff queued for "${updated.companyName}" (odooConnected=${odooConnected}, officialOdooCustomerId=null).`,
        });

        res.json({
          intake: redactIntakeForPermissions(updated, req.authContext.permissions),
          odooConnected,
          officialOdooCustomerId: null,
          message,
        });
      } catch (error) {
        console.error('Customer intake handoff confirmation failed:', error);
        res.status(500).json({ error: 'Failed to confirm customer handoff.' });
      }
    },
  );

  app.get(
    '/api/customer-interactions',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'product', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const customerId = typeof req.query.customerId === 'string' && req.query.customerId.trim() ? req.query.customerId.trim() : undefined;
        const intakeId = typeof req.query.intakeId === 'string' && req.query.intakeId.trim() ? req.query.intakeId.trim() : undefined;
        const store = getSalesWorkflowPersistence();
        const records = await store.interactions.listInteractions({ customerId, intakeId });
        const visible = records
          .filter((r) => isBranchAuthorized(req.authContext!, r.branchId))
          .map((r) => redactInteractionForPermissions(r, req.authContext!.permissions));
        res.json({ interactions: visible, durable: store.durable });
      } catch (error) {
        console.error('Failed to list customer interactions:', error);
        res.status(500).json({ error: 'Failed to load interaction history.' });
      }
    },
  );

  app.post(
    '/api/customer-interactions',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const customerId = typeof req.body.customerId === 'string' && req.body.customerId.trim() ? req.body.customerId.trim() : undefined;
        const intakeId = typeof req.body.intakeId === 'string' && req.body.intakeId.trim() ? req.body.intakeId.trim() : undefined;
        if (!customerId && !intakeId) {
          res.status(400).json({ error: 'Either customerId or intakeId is required.' });
          return;
        }
        const type = VALID_INTERACTION_TYPES.includes(req.body.type as CustomerInteractionType)
          ? (req.body.type as CustomerInteractionType)
          : 'conversation';
        const title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 180) : '';
        const content = typeof req.body.content === 'string' ? req.body.content.trim().slice(0, 4000) : '';
        if (!title || !content) {
          res.status(400).json({ error: 'title and content are required.' });
          return;
        }
        const branchId =
          typeof req.body.branchId === 'string' && req.body.branchId.trim()
            ? req.body.branchId.trim()
            : req.authContext.branchId || 'branch_addis_hq';
        if (!isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
          return;
        }
        const store = getSalesWorkflowPersistence();
        if (intakeId) {
          const intake = await store.intakes.getIntakeById(intakeId);
          if (!intake) {
            res.status(404).json({ error: 'Referenced customer intake not found.' });
            return;
          }
          if (!isBranchAuthorized(req.authContext, intake.branchId)) {
            res.status(403).json({ error: 'Forbidden: Intake is outside your authorized branch scope.' });
            return;
          }
        }
        const now = new Date().toISOString();
        const record: CustomerInteractionRecord = {
          id: createWorkflowId('int'),
          branchId,
          targetType: intakeId && !customerId ? 'intake' : 'customer',
          customerId,
          intakeId,
          type,
          title,
          content,
          followUpDueDate:
            typeof req.body.followUpDueDate === 'string' && req.body.followUpDueDate.trim()
              ? req.body.followUpDueDate.trim().slice(0, 32)
              : undefined,
          followUpCompleted: Boolean(req.body.followUpCompleted),
          tags: Array.isArray(req.body.tags)
            ? req.body.tags.filter((t): t is string => typeof t === 'string').map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 8)
            : undefined,
          source: req.body.source === 'amu-ai-advisory' ? 'amu-ai-advisory' : 'amu-user',
          createdByUid: req.authContext.uid,
          createdByEmail: req.authContext.email,
          createdAt: now,
          updatedAt: now,
        };
        await store.interactions.saveInteraction(record);
        res.status(201).json({
          interaction: redactInteractionForPermissions(record, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to save customer interaction:', error);
        res.status(500).json({ error: 'Failed to save interaction record.' });
      }
    },
  );

  app.patch(
    '/api/customer-interactions/:id',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.interactions.getInteractionById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Interaction record not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          res.status(403).json({ error: 'Forbidden: Interaction is outside your authorized branch scope.' });
          return;
        }
        const updated: CustomerInteractionRecord = {
          ...existing,
          title: typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 180) : existing.title,
          content: typeof req.body.content === 'string' && req.body.content.trim() ? req.body.content.trim().slice(0, 4000) : existing.content,
          followUpDueDate: typeof req.body.followUpDueDate === 'string' ? req.body.followUpDueDate.trim().slice(0, 32) || undefined : existing.followUpDueDate,
          followUpCompleted: typeof req.body.followUpCompleted === 'boolean' ? req.body.followUpCompleted : existing.followUpCompleted,
          updatedAt: new Date().toISOString(),
        };
        await store.interactions.saveInteraction(updated);
        res.json({
          interaction: redactInteractionForPermissions(updated, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to update customer interaction:', error);
        res.status(500).json({ error: 'Failed to update interaction record.' });
      }
    },
  );

  app.get(
    '/api/quotation-drafts',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'customer', 'executive'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const all = await store.drafts.listDrafts();
        const visible = all
          .filter((d) => isBranchAuthorized(req.authContext!, d.branchId))
          .map((d) => redactDraftForPermissions(d, req.authContext!.permissions));
        res.json({ drafts: visible, durable: store.durable, backend: store.backend });
      } catch (error) {
        console.error('Failed to list quotation drafts:', error);
        res.status(500).json({ error: 'Failed to load quotation drafts.' });
      }
    },
  );

  app.post(
    '/api/quotation-drafts',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'executive'),
    requirePermission('createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const branchId =
          typeof req.body.branchId === 'string' && req.body.branchId.trim()
            ? req.body.branchId.trim()
            : req.authContext.branchId || 'branch_addis_hq';
        if (!isBranchAuthorized(req.authContext, branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchId);
          res.status(403).json({ error: `Forbidden: Branch '${branchId}' is outside your authorized branch scope.` });
          return;
        }

        const customerId = typeof req.body.customerId === 'string' && req.body.customerId.trim() ? req.body.customerId.trim() : undefined;
        const intakeId = typeof req.body.intakeId === 'string' && req.body.intakeId.trim() ? req.body.intakeId.trim() : undefined;
        if (!customerId && !intakeId) {
          res.status(400).json({ error: 'Link either an existing customerId or an Sales Intelligence intakeId.' });
          return;
        }

        const rawLinesInput = Array.isArray(req.body.lines) ? req.body.lines : [];
        if (rawLinesInput.length === 0 || rawLinesInput.length > 40) {
          res.status(400).json({ error: 'lines must contain 1 to 40 product line items.' });
          return;
        }
        const parsedLines: Array<{
          productId?: string;
          sku?: string;
          quantity: number;
          unitPrice?: number;
          discountPct?: number;
          description?: string;
          compatibilityNote?: string;
        }> = [];
        for (const item of rawLinesInput) {
          if (!isPlainObject(item)) {
            res.status(400).json({ error: 'Each line must be an object.' });
            return;
          }
          const qty = Number(item.quantity);
          if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
            res.status(400).json({ error: 'Line quantity must be an integer between 1 and 5000.' });
            return;
          }
          const pid = typeof item.productId === 'string' && item.productId.trim() ? item.productId.trim() : undefined;
          const sku = typeof item.sku === 'string' && item.sku.trim() ? item.sku.trim() : undefined;
          if (!pid && !sku) {
            res.status(400).json({ error: 'Each line requires productId or sku.' });
            return;
          }
          const lineUnitPrice =
            item.unitPrice === undefined || item.unitPrice === null || item.unitPrice === ''
              ? undefined
              : Number(item.unitPrice);
          if (
            lineUnitPrice !== undefined &&
            (!Number.isFinite(lineUnitPrice) || lineUnitPrice < 0 || lineUnitPrice > 1_000_000_000)
          ) {
            res.status(400).json({ error: 'Line unitPrice must be a valid ETB amount between 0 and 1,000,000,000.' });
            return;
          }
          const lineDisc = item.discountPct === undefined ? undefined : Number(item.discountPct);
          if (lineDisc !== undefined && (!Number.isFinite(lineDisc) || lineDisc < 0 || lineDisc > 50)) {
            res.status(400).json({ error: 'Line discountPct must be between 0 and 50.' });
            return;
          }
          parsedLines.push({
            productId: pid,
            sku,
            quantity: qty,
            unitPrice: lineUnitPrice,
            discountPct: lineDisc,
            description: typeof item.description === 'string' ? item.description.trim().slice(0, 500) : undefined,
            compatibilityNote: typeof item.compatibilityNote === 'string' ? item.compatibilityNote.trim().slice(0, 300) : undefined,
          });
        }

        const discountPct = req.body.discountPct === undefined ? 0 : Number(req.body.discountPct);
        const deliveryFee = req.body.deliveryFee === undefined ? 0 : Number(req.body.deliveryFee);
        if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 50) {
          res.status(400).json({ error: 'discountPct must be between 0 and 50.' });
          return;
        }
        if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
          res.status(400).json({ error: 'deliveryFee must be a non-negative number.' });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scoped = filterDatasetByBranchScope(dataset, req.authContext, branchId);
        const store = getSalesWorkflowPersistence();

        let customerName = '';
        let customerSource: AmuQuotationDraft['customerSource'] = scoped.provenance.isSynthetic ? 'synthetic-customer' : 'odoo-customer';
        let officialOdooCustomerId: string | null = null;
        let linkedCustomer: DomainDataset['customers'][number] | undefined;
        let requirementsSnapshot = typeof req.body.requirementsSnapshot === 'string' ? req.body.requirementsSnapshot.trim().slice(0, 2500) : '';

        if (customerId) {
          const customer = scoped.customers.find((c) => c.id === customerId);
          if (!customer) {
            res.status(400).json({ error: 'Selected customerId is not found in the authorized branch scope.' });
            return;
          }
          linkedCustomer = customer;
          customerName = customer.name;
          officialOdooCustomerId = scoped.provenance.isSynthetic ? null : customer.id;
        } else if (intakeId) {
          const intake = await store.intakes.getIntakeById(intakeId);
          if (!intake) {
            res.status(404).json({ error: 'Linked customer intake not found.' });
            return;
          }
          if (!isBranchAuthorized(req.authContext, intake.branchId)) {
            res.status(403).json({ error: 'Forbidden: Intake is outside your authorized branch scope.' });
            return;
          }
          customerName = intake.companyName;
          customerSource = 'amu-intake';
          officialOdooCustomerId = intake.officialOdooCustomerId ?? null;
          if (!requirementsSnapshot) {
            requirementsSnapshot = intake.requirementsSummary || '';
          }
        }

        const builtLines = buildServerQuotationDraftLines(
          parsedLines,
          scoped.products,
          scoped.inventory,
          branchId,
          scoped.provenance.isSynthetic,
        );
        if ('error' in builtLines) {
          res.status(400).json({ error: builtLines.error });
          return;
        }

        const totals = recomputeDraftTotals(
          builtLines.lines,
          discountPct,
          deliveryFee,
          builtLines.subtotal,
          builtLines.totalCost,
          builtLines.allCostsKnown,
        );

        let compatibilitySummary =
          typeof req.body.compatibilitySummary === 'string' && req.body.compatibilitySummary.trim()
            ? req.body.compatibilitySummary.trim().slice(0, 800)
            : undefined;
        if (!compatibilitySummary && builtLines.lines.length >= 2) {
          const compat = validateSolutionCompatibility(
            builtLines.lines.map((l) => ({
              productId: l.productId,
              quantity: l.quantity,
            })),
            scoped.products,
            {},
          );
          compatibilitySummary = `${compat.overallStatus}: ${compat.summary}`;
        }

        const now = new Date().toISOString();
        const defaultValidity = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const draftNumber = await generateNextDraftNumber();
        const draftId = createWorkflowId('draft');
        const requestedStatus = req.body.status === 'Pending Review' ? 'Pending Review' : 'AMU Advisory Draft';
        const draft: AmuQuotationDraft = {
          id: draftId,
          draftNumber,
          title:
            typeof req.body.title === 'string' && req.body.title.trim()
              ? req.body.title.trim().slice(0, 180)
              : `Advisory Quote — ${customerName}`,
          branchId,
          customerSource,
          customerId,
          intakeId,
          customerName,
          status: requestedStatus,
          officialOdooQuoteId: null,
          officialOdooQuoteRef: null,
          officialOdooState: null,
          officialOdooSyncedAt: null,
          officialOdooCustomerId,
          invoiceAddressId:
            typeof req.body.invoiceAddressId === 'string' && req.body.invoiceAddressId.trim()
              ? req.body.invoiceAddressId.trim()
              : linkedCustomer?.invoiceAddressId || officialOdooCustomerId || null,
          invoiceAddressName: linkedCustomer?.invoiceAddressName || customerName || null,
          deliveryAddressId:
            typeof req.body.deliveryAddressId === 'string' && req.body.deliveryAddressId.trim()
              ? req.body.deliveryAddressId.trim()
              : linkedCustomer?.deliveryAddressId || officialOdooCustomerId || null,
          deliveryAddressName: linkedCustomer?.deliveryAddressName || customerName || null,
          quotationDate: now.slice(0, 10),
          validityDate:
            typeof req.body.validityDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.validityDate.trim())
              ? req.body.validityDate.trim()
              : defaultValidity,
          pricelistId:
            typeof req.body.pricelistId === 'string' && req.body.pricelistId.trim()
              ? req.body.pricelistId.trim()
              : linkedCustomer?.pricelistId || null,
          pricelistName:
            typeof req.body.pricelistName === 'string' && req.body.pricelistName.trim()
              ? req.body.pricelistName.trim().slice(0, 120)
              : linkedCustomer?.pricelistName || null,
          paymentTermId:
            typeof req.body.paymentTermId === 'string' && req.body.paymentTermId.trim()
              ? req.body.paymentTermId.trim()
              : linkedCustomer?.paymentTermId || null,
          salespersonId: linkedCustomer?.salespersonId || null,
          salespersonName: linkedCustomer?.salespersonName || null,
          clientOrderRef:
            typeof req.body.clientOrderRef === 'string' && req.body.clientOrderRef.trim()
              ? req.body.clientOrderRef.trim().slice(0, 100)
              : draftNumber,
          sourceType: 'direct',
          pickingPolicy: req.body.pickingPolicy === 'one' ? 'one' : 'direct',
          paymentMethodType: req.body.paymentMethodType === 'credit' ? 'credit' : 'cash',
          idempotencyKey: `amu_draft_${draftId}`,
          currency: 'ETB',
          provenanceLabel: scoped.provenance.label,
          isSynthetic: scoped.provenance.isSynthetic,
          paymentTerms:
            typeof req.body.paymentTerms === 'string' && req.body.paymentTerms.trim()
              ? req.body.paymentTerms.trim().slice(0, 120)
              : linkedCustomer?.paymentTermName || 'Review required',
          discountPct,
          deliveryFee,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          estimatedTotal: totals.estimatedTotal,
          pricingComplete: builtLines.unavailablePriceCount === 0,
          unavailablePriceCount: builtLines.unavailablePriceCount,
          taxNote: 'Taxes and final commercial terms are calculated strictly by Odoo 18.',
          estimatedMarginPct: totals.estimatedMarginPct,
          estimatedGrossProfit: totals.estimatedGrossProfit,
          requirementsSnapshot,
          compatibilitySummary,
          notes: typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : undefined,
          lines: builtLines.lines,
          approvedAt: requestedStatus === 'Pending Review' ? now : null,
          approvedByUid: requestedStatus === 'Pending Review' ? req.authContext.uid : null,
          approvalInvalidatedReason: null,
          handoffConfirmed: false,
          handoffLastError: null,
          ownerUid: req.authContext.uid,
          createdByEmail: req.authContext.email,
          createdAt: now,
          updatedAt: now,
        };

        await store.drafts.saveDraft(draft);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'AMU_QUOTATION_DRAFT_CREATE',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: draft.id,
          branchId: draft.branchId,
          detail: `Created advisory quotation draft ${draft.draftNumber} for "${draft.customerName}" (${draft.lines.length} line(s), officialOdooQuoteRef=null).`,
        });

        res.status(201).json({
          draft: redactDraftForPermissions(draft, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to create quotation draft:', error);
        res.status(500).json({ error: 'Failed to create advisory quotation draft.' });
      }
    },
  );

  app.patch(
    '/api/quotation-drafts/:id',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'executive'),
    requirePermission('createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.drafts.getDraftById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Quotation draft not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          res.status(403).json({ error: 'Forbidden: Draft is outside your authorized branch scope.' });
          return;
        }
        if (existing.status === 'Official Odoo Quotation') {
          res.status(409).json({ error: 'Official Odoo quotations must be modified in Odoo 18.' });
          return;
        }

        const discountPct = req.body.discountPct === undefined ? existing.discountPct : Number(req.body.discountPct);
        const deliveryFee = req.body.deliveryFee === undefined ? existing.deliveryFee : Number(req.body.deliveryFee);
        if (!Number.isFinite(discountPct) || discountPct < 0 || discountPct > 50) {
          res.status(400).json({ error: 'discountPct must be between 0 and 50.' });
          return;
        }
        if (!Number.isFinite(deliveryFee) || deliveryFee < 0) {
          res.status(400).json({ error: 'deliveryFee must be a non-negative number.' });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const scoped = filterDatasetByBranchScope(dataset, req.authContext, existing.branchId);

        let lines = existing.lines;
        let pricingComplete = existing.pricingComplete;
        let unavailablePriceCount = existing.unavailablePriceCount;
        let subtotalRaw = existing.subtotal;
        let totalCost = 0;
        let allCostsKnown = true;

        if (Array.isArray(req.body.lines)) {
          if (req.body.lines.length === 0 || req.body.lines.length > 40) {
            res.status(400).json({ error: 'lines must contain 1 to 40 items.' });
            return;
          }
          const parsedLines: Array<{ productId?: string; sku?: string; quantity: number; unitPrice?: number; compatibilityNote?: string }> = [];
          for (const item of req.body.lines) {
            if (!isPlainObject(item)) {
              res.status(400).json({ error: 'Each line must be an object.' });
              return;
            }
            const qty = Number(item.quantity);
            if (!Number.isInteger(qty) || qty < 1 || qty > 5000) {
              res.status(400).json({ error: 'Line quantity must be an integer between 1 and 5000.' });
              return;
            }
            const lineUnitPrice =
              item.unitPrice === undefined || item.unitPrice === null || item.unitPrice === ''
                ? undefined
                : Number(item.unitPrice);
            if (
              lineUnitPrice !== undefined &&
              (!Number.isFinite(lineUnitPrice) || lineUnitPrice < 0 || lineUnitPrice > 1_000_000_000)
            ) {
              res.status(400).json({ error: 'Line unitPrice must be a valid ETB amount between 0 and 1,000,000,000.' });
              return;
            }
            parsedLines.push({
              productId: typeof item.productId === 'string' && item.productId.trim() ? item.productId.trim() : undefined,
              sku: typeof item.sku === 'string' && item.sku.trim() ? item.sku.trim() : undefined,
              quantity: qty,
              unitPrice: lineUnitPrice,
              compatibilityNote: typeof item.compatibilityNote === 'string' ? item.compatibilityNote.trim().slice(0, 300) : undefined,
            });
          }
          const rebuilt = buildServerQuotationDraftLines(
            parsedLines,
            scoped.products,
            scoped.inventory,
            existing.branchId,
            scoped.provenance.isSynthetic,
          );
          if ('error' in rebuilt) {
            res.status(400).json({ error: rebuilt.error });
            return;
          }
          lines = rebuilt.lines;
          subtotalRaw = rebuilt.subtotal;
          unavailablePriceCount = rebuilt.unavailablePriceCount;
          pricingComplete = rebuilt.unavailablePriceCount === 0;
          totalCost = rebuilt.totalCost;
          allCostsKnown = rebuilt.allCostsKnown;
        } else {
          for (const l of lines) {
            if (typeof l.unitCost === 'number' && Number.isFinite(l.unitCost) && l.unitCost > 0) {
              totalCost += l.unitCost * l.quantity;
            } else {
              allCostsKnown = false;
            }
          }
        }

        const totals = recomputeDraftTotals(lines, discountPct, deliveryFee, subtotalRaw, totalCost, allCostsKnown);

        const editedCommercialOrLines =
          Array.isArray(req.body.lines) ||
          req.body.discountPct !== undefined ||
          req.body.deliveryFee !== undefined ||
          req.body.paymentTerms !== undefined ||
          req.body.validityDate !== undefined ||
          req.body.pricelistId !== undefined ||
          req.body.paymentTermId !== undefined;

        const wasReviewedOrQueued =
          existing.status === 'Pending Review' || existing.status === 'Handoff Queued (Odoo Pending)';

        const shouldInvalidateApproval =
          editedCommercialOrLines &&
          wasReviewedOrQueued &&
          req.body.status !== 'Pending Review';

        const nextStatus: AmuQuotationDraft['status'] = shouldInvalidateApproval
          ? 'AMU Advisory Draft'
          : req.body.status === 'AMU Advisory Draft' || req.body.status === 'Pending Review'
            ? req.body.status
            : existing.status;

        const updated: AmuQuotationDraft = {
          ...existing,
          title: typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 180) : existing.title,
          paymentTerms: typeof req.body.paymentTerms === 'string' && req.body.paymentTerms.trim() ? req.body.paymentTerms.trim().slice(0, 120) : existing.paymentTerms,
          validityDate:
            typeof req.body.validityDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.validityDate.trim())
              ? req.body.validityDate.trim()
              : existing.validityDate,
          pricelistId:
            typeof req.body.pricelistId === 'string' && req.body.pricelistId.trim()
              ? req.body.pricelistId.trim()
              : existing.pricelistId,
          paymentTermId:
            typeof req.body.paymentTermId === 'string' && req.body.paymentTermId.trim()
              ? req.body.paymentTermId.trim()
              : existing.paymentTermId,
          requirementsSnapshot: typeof req.body.requirementsSnapshot === 'string' ? req.body.requirementsSnapshot.trim().slice(0, 2500) : existing.requirementsSnapshot,
          notes: typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 2000) : existing.notes,
          discountPct,
          deliveryFee,
          lines,
          pricingComplete,
          unavailablePriceCount,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          estimatedTotal: totals.estimatedTotal,
          estimatedMarginPct: totals.estimatedMarginPct,
          estimatedGrossProfit: totals.estimatedGrossProfit,
          status: nextStatus,
          approvedAt: shouldInvalidateApproval
            ? null
            : nextStatus === 'Pending Review'
              ? existing.approvedAt || new Date().toISOString()
              : existing.approvedAt,
          approvedByUid: shouldInvalidateApproval
            ? null
            : nextStatus === 'Pending Review'
              ? existing.approvedByUid || req.authContext.uid
              : existing.approvedByUid,
          approvalInvalidatedReason: shouldInvalidateApproval
            ? 'Draft edited after review — re-review and re-confirm handoff before sending to Odoo 18.'
            : nextStatus === 'Pending Review'
              ? null
              : existing.approvalInvalidatedReason,
          handoffConfirmed: shouldInvalidateApproval ? false : existing.handoffConfirmed,
          updatedAt: new Date().toISOString(),
        };
        await store.drafts.saveDraft(updated);
        res.json({
          draft: redactDraftForPermissions(updated, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to update quotation draft:', error);
        res.status(500).json({ error: 'Failed to update quotation draft.' });
      }
    },
  );

  app.delete(
    '/api/quotation-drafts/:id',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'executive'),
    requirePermission('createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.drafts.getDraftById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Quotation draft not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          res.status(403).json({ error: 'Forbidden: Draft is outside your authorized branch scope.' });
          return;
        }
        if (existing.status === 'Official Odoo Quotation') {
          res.status(409).json({ error: 'Cannot delete an official Odoo quotation from the workspace.' });
          return;
        }
        await store.drafts.deleteDraft(existing.id);
        res.json({ deleted: true, id: existing.id });
      } catch (error) {
        console.error('Failed to delete quotation draft:', error);
        res.status(500).json({ error: 'Failed to delete quotation draft.' });
      }
    },
  );

  app.post(
    '/api/quotation-drafts/:id/confirm-odoo-handoff',
    authMiddleware,
    requireAnyAgent('sales', 'executive'),
    requirePermission('createQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body) || req.body.confirmHandoff !== true) {
          res.status(400).json({
            error: 'Explicit human confirmation (confirmHandoff: true) is required before requesting Odoo 18 quotation creation.',
          });
          return;
        }
        const store = getSalesWorkflowPersistence();
        const existing = await store.drafts.getDraftById(String(req.params.id || '').trim());
        if (!existing) {
          res.status(404).json({ error: 'Quotation draft not found.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, existing.branchId)) {
          res.status(403).json({ error: 'Forbidden: Draft is outside your authorized branch scope.' });
          return;
        }
        if (existing.customerSource === 'amu-intake' && !existing.officialOdooCustomerId) {
          if (req.body.acknowledgeCustomerHandoffFirst !== true) {
            res.status(409).json({
              error: 'This draft is linked to an Customer Intake, not an official Odoo customer. Create or hand off the official Odoo customer first, or acknowledge the prerequisite.',
              requiresCustomerHandoff: true,
            });
            return;
          }
        }

        const now = new Date().toISOString();
        const diagnostics = await buildIntegrationDiagnostics(resolveDataSource(), { probe: false });
        const odooConnected =
          diagnostics.mode === 'odoo-readonly' &&
          diagnostics.configPresent &&
          diagnostics.connectionStatus === 'connected';

        // If opt-in narrowly scoped draft-quotation handoff writer is enabled, push real draft to Odoo 18
        if (isOdooQuotationHandoffEnabled() && existing.officialOdooCustomerId) {
          if (existing.status === 'AMU Advisory Draft') {
            res.status(409).json({
              error: 'Submit and approve this quotation draft (Pending Review) before creating the official Odoo quotation.',
              requiresApproval: true,
            });
            return;
          }
          if (existing.status === 'Official Odoo Quotation' && existing.officialOdooQuoteRef) {
            res.json({
              draft: redactDraftForPermissions(existing, req.authContext.permissions),
              odooConnected: true,
              officialOdooQuoteRef: existing.officialOdooQuoteRef,
              deduplicated: true,
              message: `Already synced to Odoo 18 as ${existing.officialOdooQuoteRef}.`,
            });
            return;
          }
          try {
            const handoffResult = await handoffDraftToOdooQuotation(existing);
            const message = handoffResult.deduplicated
              ? `Matched existing Odoo 18 quotation ${handoffResult.odooQuoteRef} via idempotency key (no duplicate created).`
              : `Created official Odoo 18 draft quotation ${handoffResult.odooQuoteRef} (${handoffResult.odooState}).`;
            const synced: AmuQuotationDraft = {
              ...existing,
              status: 'Official Odoo Quotation',
              officialOdooQuoteId: handoffResult.odooQuoteId,
              officialOdooQuoteRef: handoffResult.odooQuoteRef,
              officialOdooState: handoffResult.odooState,
              officialOdooSyncedAt: handoffResult.syncedAt,
              officialOdooUntaxedAmount: handoffResult.amountUntaxed,
              officialOdooTaxAmount: handoffResult.amountTax,
              officialOdooTotalAmount: handoffResult.amountTotal,
              subtotal: handoffResult.amountUntaxed,
              estimatedTaxAmount: handoffResult.amountTax,
              estimatedTotal: handoffResult.amountTotal,
              currency: handoffResult.currencyName || existing.currency,
              validityDate: handoffResult.validityDate || existing.validityDate,
              pricelistId: handoffResult.pricelistId ? String(handoffResult.pricelistId) : existing.pricelistId,
              pricelistName: handoffResult.pricelistName || existing.pricelistName,
              paymentTermId: handoffResult.paymentTermId ? String(handoffResult.paymentTermId) : existing.paymentTermId,
              paymentTerms: handoffResult.paymentTermName || existing.paymentTerms,
              invoiceAddressId: handoffResult.invoiceAddressId ? `odoo_cust_${handoffResult.invoiceAddressId}` : existing.invoiceAddressId,
              invoiceAddressName: handoffResult.invoiceAddressName || existing.invoiceAddressName,
              deliveryAddressId: handoffResult.deliveryAddressId ? `odoo_cust_${handoffResult.deliveryAddressId}` : existing.deliveryAddressId,
              deliveryAddressName: handoffResult.deliveryAddressName || existing.deliveryAddressName,
              handoffConfirmed: true,
              handoffRequestedAt: now,
              handoffRequestedByUid: req.authContext.uid,
              handoffStatusMessage: message,
              handoffLastError: null,
              updatedAt: now,
            };
            await store.drafts.saveDraft(synced);
            await recordSecurityAuditEvent({
              actorUid: req.authContext.uid,
              actorEmail: req.authContext.email,
              actorRole: req.authContext.role,
              category: 'ADMIN',
              action: 'AMU_QUOTATION_ODOO_HANDOFF_SYNCED',
              outcome: 'SUCCESS',
              path: req.originalUrl || req.path,
              resourceId: synced.id,
              branchId: synced.branchId,
              detail: `Synced ${synced.draftNumber} -> Odoo sale.order ${handoffResult.odooQuoteRef} (id=${handoffResult.odooQuoteId}, deduplicated=${handoffResult.deduplicated}).`,
            });
            res.json({
              draft: redactDraftForPermissions(synced, req.authContext.permissions),
              odooConnected: true,
              officialOdooQuoteRef: handoffResult.odooQuoteRef,
              officialOdooQuoteId: handoffResult.odooQuoteId,
              deduplicated: handoffResult.deduplicated,
              message,
            });
            return;
          } catch (handoffErr) {
            const errMsg = handoffErr instanceof Error ? handoffErr.message : 'Odoo quotation handoff failed.';
            const failedDraft: AmuQuotationDraft = {
              ...existing,
              handoffLastError: errMsg,
              handoffStatusMessage: `Odoo handoff failed — draft preserved. Reason: ${errMsg}`,
              updatedAt: now,
            };
            await store.drafts.saveDraft(failedDraft);
            res.status(502).json({
              error: errMsg,
              draft: redactDraftForPermissions(failedDraft, req.authContext.permissions),
              odooConnected,
              officialOdooQuoteRef: null,
            });
            return;
          }
        }

        const inSyntheticDemo = (() => {
          try {
            return resolveDataSourceMode() === 'synthetic-demo';
          } catch {
            return false;
          }
        })();
        const message = inSyntheticDemo
          ? 'Saved in synthetic demonstration mode — Odoo handoff is disabled by configuration, and no official Odoo quotation or reference was created.'
          : odooConnected
            ? 'Quotation handoff confirmed and queued for Odoo 18. Official quotation creation requires Odoo write-connector enablement.'
            : 'Quotation handoff confirmed and queued (Odoo Pending). Local Odoo 18 is not reachable from this runtime — no official Odoo quotation or reference was created.';

        const updated: AmuQuotationDraft = {
          ...existing,
          status: 'Handoff Queued (Odoo Pending)',
          officialOdooQuoteRef: null,
          handoffConfirmed: true,
          handoffRequestedAt: now,
          handoffRequestedByUid: req.authContext.uid,
          handoffStatusMessage: message,
          updatedAt: now,
        };
        await store.drafts.saveDraft(updated);
        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'AMU_QUOTATION_ODOO_HANDOFF_CONFIRMED',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: updated.id,
          branchId: updated.branchId,
          detail: `Human-confirmed Odoo 18 quotation handoff queued for ${updated.draftNumber} (odooConnected=${odooConnected}, officialOdooQuoteRef=null).`,
        });

        res.json({
          draft: redactDraftForPermissions(updated, req.authContext.permissions),
          odooConnected,
          officialOdooQuoteRef: null,
          message,
        });
      } catch (error) {
        console.error('Quotation handoff confirmation failed:', error);
        res.status(500).json({ error: 'Failed to confirm quotation handoff.' });
      }
    },
  );

  app.post(
    '/api/pricing/calculate',
    authMiddleware,
    requireAnyAgent('sales', 'product', 'executive'),
    requireAnyPermission('createQuotations', 'approveQuotations'),
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'requestedItems',
          'branchId',
          'discountPct',
          'deliveryFee',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Pricing uses server-side product catalog only.`,
          });
          return;
        }

        const { requestedItems, branchId, discountPct, deliveryFee } = req.body;
        if (!Array.isArray(requestedItems) || requestedItems.length === 0 || requestedItems.length > 25) {
          res.status(400).json({ error: 'requestedItems must be a non-empty array (max 25 lines).' });
          return;
        }

        const safeDiscountPct = discountPct === undefined ? 0 : Number(discountPct);
        if (!Number.isFinite(safeDiscountPct) || safeDiscountPct < 0 || safeDiscountPct > 50) {
          res.status(400).json({ error: 'discountPct must be a number between 0 and 50.' });
          return;
        }

        const safeDeliveryFee = deliveryFee === undefined ? 0 : Number(deliveryFee);
        if (!Number.isFinite(safeDeliveryFee) || safeDeliveryFee < 0) {
          res.status(400).json({ error: 'deliveryFee must be a non-negative number.' });
          return;
        }

        if (branchId !== undefined && typeof branchId !== 'string') {
          res.status(400).json({ error: 'branchId must be a string.' });
          return;
        }

        const requestedBranch = typeof branchId === 'string' && branchId.trim() ? branchId.trim() : undefined;
        if (requestedBranch && !isBranchAuthorized(req.authContext, requestedBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, requestedBranch);
          res.status(403).json({
            error: `Forbidden: Branch '${requestedBranch}' is outside your authorized branch scope.`,
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const targetBranch = requestedBranch || req.authContext.branchId || dataset.branches[0]?.id || 'branch_addis_hq';
        if (!isBranchAuthorized(req.authContext, targetBranch)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, targetBranch);
          res.status(403).json({
            error: `Forbidden: Branch '${targetBranch}' is outside your authorized branch scope.`,
          });
          return;
        }

        const scopedDataset = filterDatasetByBranchScope(dataset, req.authContext, targetBranch);
        const resolvedItems: Array<{ productId: string; quantity: number; unitPrice?: number }> = [];

        for (const rawItem of requestedItems) {
          if (!isPlainObject(rawItem)) {
            res.status(400).json({ error: 'Each requested item must be an object.' });
            return;
          }
          const badItemFields = findUnexpectedFields(rawItem, ['productId', 'sku', 'quantity', 'unitPrice']);
          if (badItemFields.length > 0) {
            res.status(400).json({
              error: `Unsupported line item field(s): ${badItemFields.join(', ')}.`,
            });
            return;
          }
          const qty = Number(rawItem.quantity);
          if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
            res.status(400).json({ error: 'Item quantity must be an integer between 1 and 10000.' });
            return;
          }
          const unitPrice =
            rawItem.unitPrice === undefined || rawItem.unitPrice === null || rawItem.unitPrice === ''
              ? undefined
              : Number(rawItem.unitPrice);
          if (
            unitPrice !== undefined &&
            (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1_000_000_000)
          ) {
            res.status(400).json({ error: 'Item unitPrice must be a valid ETB amount between 0 and 1,000,000,000.' });
            return;
          }

          const prod = scopedDataset.products.find(
            (p) =>
              (typeof rawItem.productId === 'string' && p.id === rawItem.productId.trim()) ||
              (typeof rawItem.sku === 'string' &&
                p.sku.toLowerCase() === rawItem.sku.trim().toLowerCase()),
          );
          if (!prod) {
            res.status(404).json({ error: 'Requested product not found in server catalog.' });
            return;
          }
          resolvedItems.push({ productId: prod.id, quantity: qty, unitPrice });
        }

        const rawCalc = calculateQuotationDeterministic(
          resolvedItems,
          scopedDataset.products,
          scopedDataset.inventory,
          targetBranch,
          safeDiscountPct,
          safeDeliveryFee,
        );
        const filteredCalc = filterPricingResultForPermissions(
          rawCalc,
          req.authContext.permissions,
        );

        res.json({
          ...filteredCalc,
          advisoryOnly: true,
          officialSystemOfRecord: 'Odoo 18',
          disclaimer: scopedDataset.provenance.isSynthetic
            ? 'Advisory quotation calculation from synthetic demo catalog only. Not an official price, tax, approval, or transaction; Odoo 18 remains the system of record.'
            : 'Advisory quotation calculation from read-only Odoo 18 catalog. Official quotation creation and approvals remain in Odoo 18.',
          provenance: scopedDataset.provenance,
        });
      } catch (error) {
        if (error instanceof BranchAccessDeniedError) {
          res.status(403).json({ error: error.message });
          return;
        }
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeServerOdooError(error),
            code: error.code,
          });
          return;
        }
        console.error('Pricing calculation failed:', error);
        res.status(500).json({ error: 'Failed to calculate advisory quotation pricing.' });
      }
    },
  );

  app.post('/api/ai/chat', authMiddleware, aiLimiterMiddleware, async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      const unexpected = findUnexpectedFields(req.body, [
        'agent',
        'prompt',
        'history',
        'branchFilter',
        'activeCustomerId',
        'activeIntakeId',
        'activeDraftId',
      ]);
      if (unexpected.length > 0) {
        res.status(400).json({
          error: `Unsupported request field(s): ${unexpected.join(', ')}. AI assistant uses server-authorized data only.`,
        });
        return;
      }

      const { prompt, history, branchFilter, activeCustomerId, activeIntakeId, activeDraftId } = req.body;
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12000) {
        res.status(400).json({ error: 'prompt must be a non-empty string of at most 12,000 characters.' });
        return;
      }
      if (branchFilter !== undefined && typeof branchFilter !== 'string') {
        res.status(400).json({ error: 'branchFilter must be a string when provided.' });
        return;
      }

      const cleanBranchFilter =
        typeof branchFilter === 'string' && branchFilter.trim() ? branchFilter.trim() : undefined;
      if (cleanBranchFilter && !isBranchAuthorized(req.authContext, cleanBranchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${cleanBranchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const cleanHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      if (history !== undefined) {
        if (!Array.isArray(history) || history.length > 12) {
          res.status(400).json({ error: 'history must be an array of at most 12 messages.' });
          return;
        }
        for (const msg of history) {
          if (
            !isPlainObject(msg) ||
            (msg.role !== 'user' && msg.role !== 'assistant') ||
            typeof msg.content !== 'string' ||
            msg.content.length > 12000
          ) {
            res.status(400).json({ error: 'Invalid history message format or message exceeds 12,000 characters.' });
            return;
          }
          cleanHistory.push({ role: msg.role, content: msg.content });
        }
      }

      const profiles = readProfiles();
      const ctx = req.authContext;
      const requested = req.body.agent;
      if (requested !== undefined && !isAgentKey(requested)) {
        res.status(400).json({error: 'Unknown agent.'});
        return;
      }
      const owner = questionOwner(prompt);
      const key = requested ?? owner ?? profiles.find(p => p.enabled && assigned(ctx, p.key))?.key;
      const specialist = profiles.find(p => p.key === key && p.enabled && assigned(ctx, p.key));
      if (!specialist) {
        res.status(403).json({error: 'This agent is unavailable for your account.'});
        return;
      }
      if (owner && owner !== specialist.key) {
        const target = profiles.find(p => p.key === owner && p.enabled && assigned(ctx, p.key));
        res.json({reply: target
          ? `I can't answer that — ${SPECIALISTS[owner].title.toLowerCase()} is ${target.name}'s specialty! Please switch over to ${target.name} and ask them there.`
          : `I can't answer that because it's outside my role, and the teammate who handles ${SPECIALISTS[owner].title.toLowerCase()} is unavailable for your account.`,
          agent: specialist.key, toolCalls: [], citations: [], pendingProposals: []});
        return;
      }
      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const knowledgeSvc = specialist.key === 'product' ? await resolveKnowledgeService() : undefined;
      if (knowledgeSvc && dataset.knowledgeDocs.length > 0 && !dataset.provenance.isSynthetic) {
        await knowledgeSvc.syncOdooKnowledgeDocs(dataset.knowledgeDocs);
      }

      // Build sanitized, branch-authorized AMU workflow context (no contact PII or costs/margins sent to LLM)
      const canSeeWorkflow = ['customer', 'sales', 'product'].includes(specialist.key);
      let workflowContext: Parameters<typeof runEnterpriseAssistantChat>[0]['workflowContext'];
      if (canSeeWorkflow) {
        const workflowStore = getSalesWorkflowPersistence();
        const branchMatches = (branchId?: string) => {
          if (!branchId) return ctx.allowAllBranches && !cleanBranchFilter;
          return (!cleanBranchFilter || cleanBranchFilter === branchId) && isBranchAuthorized(ctx, branchId);
        };
        const scopedForWf = filterDatasetByBranchScope(dataset, req.authContext, cleanBranchFilter);
        let activeCustomer: NonNullable<typeof workflowContext>['activeCustomer'];
        let recentInteractions: NonNullable<typeof workflowContext>['recentInteractions'];
        let activeDraft: NonNullable<typeof workflowContext>['activeDraft'];

        const cleanCustId = typeof activeCustomerId === 'string' && activeCustomerId.trim() ? activeCustomerId.trim() : undefined;
        const cleanIntakeId = typeof activeIntakeId === 'string' && activeIntakeId.trim() ? activeIntakeId.trim() : undefined;
        const cleanDraftId = typeof activeDraftId === 'string' && activeDraftId.trim() ? activeDraftId.trim() : undefined;

        if (specialist.key === 'customer' && cleanCustId) {
          const found = scopedForWf.customers.find((c) => c.id === cleanCustId);
          if (found) {
            activeCustomer = {
              id: found.id,
              name: found.name,
              source: scopedForWf.provenance.isSynthetic ? 'synthetic-customer' : 'odoo-customer',
              branchId: found.branchId,
            };
            const ints = await workflowStore.interactions.listInteractions({ customerId: found.id });
            recentInteractions = ints
              .filter((r) => branchMatches(r.branchId))
              .slice(0, 6)
              .map((r) => ({
                type: r.type,
                title: r.title,
                content: r.content,
                followUpDueDate: r.followUpDueDate,
                createdAt: r.createdAt,
              }));
          }
        } else if (specialist.key === 'customer' && cleanIntakeId) {
          const intake = await workflowStore.intakes.getIntakeById(cleanIntakeId);
          if (intake && branchMatches(intake.branchId)) {
            activeCustomer = {
              id: intake.id,
              name: intake.companyName,
              source: 'amu-intake',
              branchId: intake.branchId,
              requirementsSummary: intake.requirementsSummary,
            };
            const ints = await workflowStore.interactions.listInteractions({ intakeId: intake.id });
            recentInteractions = ints
              .filter((r) => branchMatches(r.branchId))
              .slice(0, 6)
              .map((r) => ({
                type: r.type,
                title: r.title,
                content: r.content,
                followUpDueDate: r.followUpDueDate,
                createdAt: r.createdAt,
              }));
          }
        }

        if (specialist.key === 'sales' && cleanDraftId) {
          const draft = await workflowStore.drafts.getDraftById(cleanDraftId);
          if (draft && branchMatches(draft.branchId)) {
            activeDraft = {
              id: draft.id,
              draftNumber: draft.draftNumber,
              customerName: draft.customerName,
              status: draft.status,
              lines: draft.lines.map((l) => ({
                sku: l.sku,
                productName: l.productName,
                quantity: l.quantity,
                unitPrice: req.authContext!.permissions.viewCostsAndMargins ? l.unitPrice : null,
                priceProvenance: l.priceProvenance,
              })),
              requirementsSnapshot: draft.requirementsSnapshot,
            };
          }
        }

        const [allOpps, allDrafts, allAssessments, allIntakes] = await Promise.all([
          specialist.key === 'sales' ? workflowStore.savedOpportunities.listOpportunities() : [],
          specialist.key === 'sales' ? workflowStore.drafts.listDrafts() : [],
          specialist.key === 'product' ? workflowStore.complianceAssessments.listAssessments() : [],
          specialist.key === 'customer' ? workflowStore.intakes.listIntakes() : [],
        ]);


        const savedOpportunities = allOpps
          .filter((o) => branchMatches(o.branchId))
          .slice(0, 10)
          .map((o) => ({
            id: o.id,
            title: o.title,
            procuringOrganization: o.procuringOrganization,
            internalStatus: o.internalStatus,
            priority: o.priority,
            followUpDate: o.followUpDate,
            deadline: o.deadline,
            branchId: o.branchId,
            isDemoFixture: o.isDemoFixture,
          }));

        const draftSummaries = allDrafts
          .filter((d) => branchMatches(d.branchId))
          .slice(0, 10)
          .map((d) => ({
            id: d.id,
            draftNumber: d.draftNumber,
            title: d.title,
            customerName: d.customerName,
            customerSource: d.customerSource,
            status: d.status,
            branchId: d.branchId,
            isSynthetic: d.isSynthetic,
            lineSummary: d.lines.map((l) => `${l.quantity}x ${l.sku} (${l.productName})`).join(', '),
          }));

        const complianceSummaries = allAssessments
          .filter((a) => branchMatches(a.branchId))
          .slice(0, 8)
          .map((a) => {
            const openRows = a.matrixRows.filter((r) => r.overallStatus !== 'Compliant');
            return {
              id: a.id,
              solutionTitle: a.solutionTitle,
              customerName: a.customerName,
              overallStatus: a.overallStatus,
              unsatisfiedCount: openRows.length,
              unsatisfiedItems: openRows.map((r) => `${r.requirementCode}: ${r.requirementTitle} (${r.overallStatus})`),
              missingComponents: a.missingComponents,
              branchId: a.branchId,
            };
          });

        const intakeSummaries = allIntakes
          .filter((i) => branchMatches(i.branchId))
          .slice(0, 8)
          .map((i) => ({
            id: i.id,
            companyName: i.companyName,
            status: i.status,
            branchId: i.branchId,
            requirementsSummary: i.requirementsSummary,
          }));

        if (
          activeCustomer ||
          (recentInteractions && recentInteractions.length > 0) ||
          activeDraft ||
          savedOpportunities.length > 0 ||
          draftSummaries.length > 0 ||
          complianceSummaries.length > 0 ||
          intakeSummaries.length > 0
        ) {
          workflowContext = specialist.key === 'sales'
            ? { activeDraft, savedOpportunities, draftSummaries }
            : specialist.key === 'customer' ? { activeCustomer, recentInteractions, intakeSummaries }
            : { complianceSummaries };
        }
      }

      const response = await runEnterpriseAssistantChat({
        specialist,
        prompt,
        history: cleanHistory,
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
        knowledgeRetriever: knowledgeSvc,
        workflowContext,
        teamDirectory: profiles.map((p) => ({ key: p.key, name: p.name, title: SPECIALISTS[p.key].title })),
      });
      res.json({ ...response, agent: specialist.key });
    } catch (error: unknown) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
        });
        return;
      }
      console.error('AI chat gateway error:', error);
      const status = error instanceof AiConfigError ? 503 : 500;
      const message = error instanceof AiConfigError ? error.message : 'AI assistant request failed.';
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/ai/conversations', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    if (!isPostgresConfigured(process.env)) {
      res.status(503).json({ error: 'PostgreSQL conversation store is not configured.' });
      return;
    }
    try {
      const store = new PostgresUserWorkspaceStore(getSharedPostgresPool(process.env));
      const conversations = await store.listConversations(req.authContext.uid);
      res.json({ conversations });
    } catch (err) {
      console.error('Failed to list AI conversations:', err);
      res.status(500).json({ error: 'Failed to load AI conversations.' });
    }
  });

  app.get('/api/ai/conversations/:id/messages', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    if (!isPostgresConfigured(process.env)) {
      res.status(503).json({ error: 'PostgreSQL conversation store is not configured.' });
      return;
    }
    try {
      const store = new PostgresUserWorkspaceStore(getSharedPostgresPool(process.env));
      const messages = await store.listConversationMessages(req.authContext.uid, req.params.id);
      res.json({ messages });
    } catch (err) {
      console.error('Failed to list AI messages:', err);
      res.status(500).json({ error: 'Failed to load AI conversation messages.' });
    }
  });

  app.post('/api/ai/conversations/:id/messages', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    if (!isPostgresConfigured(process.env)) {
      res.status(503).json({ error: 'PostgreSQL conversation store is not configured.' });
      return;
    }
    const body = req.body ?? {};
    if (!isPlainObject(body) || (body.role !== 'user' && body.role !== 'assistant') || typeof body.content !== 'string') {
      res.status(400).json({ error: 'Valid role ("user"|"assistant") and content string are required.' });
      return;
    }
    try {
      const store = new PostgresUserWorkspaceStore(getSharedPostgresPool(process.env));
      const message = await store.appendMessage({
        ownerUid: req.authContext.uid,
        convId: req.params.id.slice(0, 128),
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Assistant Conversation',
        moduleContext: typeof body.moduleContext === 'string' ? body.moduleContext : 'ask-amu',
        messageId: createWorkflowId('msg'),
        message: {
          role: body.role,
          content: body.content,
          toolCalls: Array.isArray(body.toolCalls) ? body.toolCalls.filter((x): x is string => typeof x === 'string') : [],
          citations: Array.isArray(body.citations) ? body.citations.filter((x): x is string => typeof x === 'string') : [],
        },
      });
      res.status(201).json({ message });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save AI message.';
      res.status(msg.startsWith('Forbidden:') ? 403 : 500).json({ error: msg });
    }
  });

  app.get('/api/preferences', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    if (!isPostgresConfigured(process.env)) {
      res.status(503).json({ error: 'PostgreSQL preferences store is not configured.' });
      return;
    }
    try {
      const store = new PostgresUserWorkspaceStore(getSharedPostgresPool(process.env));
      const preferences = await store.getPreferences(req.authContext.uid);
      res.json({ preferences });
    } catch (err) {
      console.error('Failed to load user preferences:', err);
      res.status(500).json({ error: 'Failed to load user preferences.' });
    }
  });

  app.put('/api/preferences', authMiddleware, async (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    if (!isPostgresConfigured(process.env)) {
      res.status(503).json({ error: 'PostgreSQL preferences store is not configured.' });
      return;
    }
    const body = req.body ?? {};
    if (!isPlainObject(body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    if (body.preferredBranchId !== undefined && typeof body.preferredBranchId === 'string' && body.preferredBranchId.trim()) {
      if (!isBranchAuthorized(req.authContext, body.preferredBranchId.trim())) {
        res.status(403).json({ error: 'Forbidden: Preferred branch is outside your authorized scope.' });
        return;
      }
    }
    try {
      const store = new PostgresUserWorkspaceStore(getSharedPostgresPool(process.env));
      const preferences = await store.savePreferences(req.authContext.uid, {
        preferredBranchId: typeof body.preferredBranchId === 'string' ? body.preferredBranchId : undefined,
        theme: body.theme === 'light' || body.theme === 'dark' || body.theme === 'system' ? body.theme : undefined,
        defaultHorizonDays: typeof body.defaultHorizonDays === 'number' ? (body.defaultHorizonDays as 7 | 30 | 60 | 90 | 180) : undefined,
      });
      res.json({ preferences });
    } catch (err) {
      console.error('Failed to save user preferences:', err);
      res.status(500).json({ error: 'Failed to save user preferences.' });
    }
  });

  app.post(
    '/api/ai/briefing',
    authMiddleware,
    requireAnyAgent('executive', 'sales', 'inventory', 'customer', 'assets'),
    aiLimiterMiddleware,
    async (req: AuthRequest, res) => {
    try {
      if (!req.authContext) {
        res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
        return;
      }
      const body = req.body ?? {};
      if (!isPlainObject(body)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      const unexpected = findUnexpectedFields(body, ['branchFilter']);
      if (unexpected.length > 0) {
        res.status(400).json({
          error: `Unsupported request field(s): ${unexpected.join(', ')}. Briefings are generated from server-side data only.`,
        });
        return;
      }
      if (body.branchFilter !== undefined && typeof body.branchFilter !== 'string') {
        res.status(400).json({ error: 'branchFilter must be a string when provided.' });
        return;
      }

      const cleanBranchFilter =
        typeof body.branchFilter === 'string' && body.branchFilter.trim()
          ? body.branchFilter.trim()
          : undefined;
      if (cleanBranchFilter && !isBranchAuthorized(req.authContext, cleanBranchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, cleanBranchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${cleanBranchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const result = await generateExecutiveBriefing({
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
      });
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof BranchAccessDeniedError) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
        res.status(error.statusCode || 503).json({
          error: sanitizeServerOdooError(error),
          code: error.code,
        });
        return;
      }
      console.error('AI briefing error:', error);
      const status = error instanceof AiConfigError ? 503 : 500;
      const message = error instanceof AiConfigError ? error.message : 'Failed to generate AI briefing.';
      res.status(status).json({ error: message });
    }
  });

  app.post(
    '/api/ai/outreach',
    authMiddleware,
    requireAnyAgent('customer', 'sales', 'executive'),
    requirePermission('viewCustomerPii'),
    requireAnyPermission('createQuotations', 'approveOutreach'),
    aiLimiterMiddleware,
    async (req: AuthRequest, res) => {
      try {
        if (!req.authContext) {
          res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
          return;
        }
        if (!isPlainObject(req.body)) {
          res.status(400).json({ error: 'Request body must be a JSON object.' });
          return;
        }
        const unexpected = findUnexpectedFields(req.body, [
          'customerId',
          'consumableSku',
          'productId',
          'recommendedQty',
          'expectedDate',
          'channel',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({
            error: `Unsupported request field(s): ${unexpected.join(', ')}. Outreach drafts validate customer details from server records only.`,
          });
          return;
        }

        const { customerId, consumableSku, productId, recommendedQty, expectedDate, channel } =
          req.body;
        if (typeof customerId !== 'string' || !customerId.trim()) {
          res.status(400).json({ error: 'customerId is required.' });
          return;
        }
        if (
          typeof channel !== 'string' ||
          !['Email', 'SMS', 'WhatsApp', 'CRM Notification'].includes(channel)
        ) {
          res.status(400).json({
            error: 'channel must be one of Email, SMS, WhatsApp, or CRM Notification.',
          });
          return;
        }

        const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
        const customer = dataset.customers.find((c) => c.id === customerId.trim());
        if (!customer) {
          res.status(404).json({ error: 'Customer not found in authorized server records.' });
          return;
        }
        if (!isBranchAuthorized(req.authContext, customer.branchId)) {
          recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, customer.branchId);
          res.status(403).json({
            error: `Forbidden: Customer belongs to branch '${customer.branchId}', outside your authorized branch scope.`,
          });
          return;
        }

        const channelPermitted =
          channel === 'CRM Notification' ||
          (channel === 'Email' && customer.consentEmail) ||
          (channel === 'SMS' && customer.consentSms) ||
          (channel === 'WhatsApp' && customer.consentWhatsapp);
        if (!channelPermitted) {
          res.status(403).json({
            error: `Forbidden: Customer has not consented to ${channel} outreach.`,
          });
          return;
        }

        const customerAsset = dataset.assets.find((a) => a.customerId === customer.id);
        const consumable =
          dataset.products.find(
            (p) =>
              (typeof productId === 'string' && p.id === productId.trim()) ||
              (typeof consumableSku === 'string' &&
                p.sku.toLowerCase() === consumableSku.trim().toLowerCase()),
          ) ??
          dataset.products.find(
            (p) =>
              customerAsset?.compatibleConsumableSkus?.includes(p.sku) ||
              p.category === 'Toner Cartridge' ||
              p.category === 'Ink & Supplies',
          );
        if (!consumable) {
          res.status(404).json({ error: 'Consumable product not found in server catalog.' });
          return;
        }

        const qty =
          recommendedQty === undefined ? 4 : Math.max(1, Math.min(500, Math.round(Number(recommendedQty))));
        if (!Number.isFinite(qty)) {
          res.status(400).json({ error: 'recommendedQty must be a valid positive number.' });
          return;
        }

        const cleanDate =
          typeof expectedDate === 'string' && expectedDate.trim()
            ? expectedDate.trim().slice(0, 32)
            : new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

        const result = await generatePersonalizedOutreach({
          authContext: req.authContext,
          customerId: customer.id,
          customerName: customer.name,
          contactName: customer.contactName,
          installedModel: customerAsset?.model || 'Enterprise Print Fleet',
          consumableName: consumable.name,
          recommendedQty: qty,
          expectedDate: cleanDate,
          channel: channel as 'Email' | 'SMS' | 'WhatsApp' | 'CRM Notification',
          provenance: dataset.provenance,
          aiClientOverride: deps.aiClientOverride,
        });
        res.json(result);
      } catch (error: unknown) {
        if (error instanceof OdooConnectionError || error instanceof OdooConfigError) {
          res.status(error.statusCode || 503).json({
            error: sanitizeServerOdooError(error),
            code: error.code,
          });
          return;
        }
        console.error('AI outreach generation error:', error);
        const status = error instanceof AiConfigError ? 503 : 500;
        const message =
          error instanceof AiConfigError ? error.message : 'Failed to generate outreach draft.';
        res.status(status).json({ error: message });
      }
    },
  );
}

export function resolveServerPort(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.PORT);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
    return parsed;
  }
  return 3000;
}

export function registerApiFallbackHandlers(app: express.Express): void {
  // Never allow unmatched /api/* requests to fall through to Vite SPA or static HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'API_NOT_FOUND',
    });
  });

  // Always return structured JSON errors for /api/* middleware or body-parser failures
  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction,
    ) => {
      if (res.headersSent) {
        next(err);
        return;
      }
      const errRecord = err as { type?: string; status?: number } | null;
      if (err instanceof SyntaxError && (errRecord?.type === 'entity.parse.failed' || errRecord?.status === 400)) {
        res.status(400).json({
          error: 'Malformed JSON request body.',
          code: 'BAD_JSON',
        });
        return;
      }
      console.error('Unhandled /api route error:', err);
      res.status(500).json({
        error: 'Internal server error.',
        code: 'INTERNAL_ERROR',
      });
    },
  );
}

async function startServer() {
  const app = express();
  const PORT = resolveServerPort();
  const httpServer = http.createServer(app);

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );

  app.use(express.json({ limit: '150mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded. Please retry shortly.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'AI gateway rate limit exceeded. Please wait before sending more prompts.' },
  });

  app.use('/api', apiLimiter);

  app.get('/api/health', async (_req, res) => {
    const dataSourceMode = (process.env.AMU_DATA_SOURCE_MODE || 'synthetic-demo').trim().toLowerCase();
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
    );
    const authPersistenceStatus = getAuthPersistenceStatus();
    const workflowBackend = getSalesWorkflowPersistence().backend;
    const knowledgeBackend = getKnowledgeBackendKind(process.env);
    const dbHealth = await checkPostgresHealth(process.env);
    const dbDegraded = dbHealth.configured && !dbHealth.connected;
    const odooEnabled = dataSourceMode === 'odoo-readonly' || isOdooQuotationHandoffEnabled(process.env);
    const dataBackend = shouldUsePostgresCatalog(process.env) ? 'postgres' : dataSourceMode === 'odoo-readonly' ? 'odoo-readonly' : 'synthetic-memory';
    const conversationBackend = dbHealth.connected ? 'postgres' : 'firestore';

    res.status(dbDegraded ? 503 : 200).json({
      status: dbDegraded ? 'degraded' : 'ok',
      service: 'amu-sales-intelligence',
      port: PORT,
      dataSourceMode,
      dataBackend,
      odooEnabled,
      odooHandoffEnabled: isOdooQuotationHandoffEnabled(process.env),
      databaseConfigured: dbHealth.configured,
      databaseConnected: dbHealth.connected,
      databaseSslEnabled: dbHealth.sslEnabled,
      migrationUrlConfigured: Boolean((process.env.DATABASE_MIGRATION_URL || '').trim()),
      ...(dbHealth.database ? { databaseName: dbHealth.database } : {}),
      ...(dbHealth.serverVersion ? { databaseServerVersion: dbHealth.serverVersion } : {}),
      ...(dbHealth.latencyMs !== undefined ? { databaseLatencyMs: dbHealth.latencyMs } : {}),
      ...(dbHealth.error ? { databaseError: dbHealth.error } : {}),
      aiConfigured: geminiConfigured,
      aiModel: geminiConfigured ? resolvePrimaryModelId() : 'not-configured',
      embeddingConfigured: geminiConfigured,
      ragMode: geminiConfigured ? 'hybrid-ready' : 'lexical-only',
      authBackend: authPersistenceStatus.backend,
      authDurable: authPersistenceStatus.durable,
      workflowBackend,
      knowledgeBackend,
      conversationBackend,
      ...(authPersistenceStatus.readinessError ? { authReadinessError: authPersistenceStatus.readinessError } : {}),
      nodeEnv: process.env.NODE_ENV || 'development',
      serverTime: new Date().toISOString(),
    });
  });

  registerAuthAndWorkspaceRoutes(app);
  registerSecuredApiRoutes(app, { aiLimiter });
  registerApiFallbackHandlers(app);

  // Idempotently seed interconnected synthetic demo workflow records & sample RAG docs
  // ONLY when running in synthetic-demo mode (never overwrites existing user data).
  try {
    const mode = resolveDataSourceMode();
    if (mode === 'synthetic-demo' && (process.env.AMU_DISABLE_DEMO_SEED || '').trim() !== '1') {
      const workflowStore = getSalesWorkflowPersistence();
      if (workflowStore.backend === 'postgres') {
        const branchCheck = await getSharedPostgresPool(process.env).query<{ cnt: string }>(
          'SELECT COUNT(*)::text AS cnt FROM branches',
        );
        if (Number(branchCheck.rows[0]?.cnt ?? 0) === 0) {
          console.log(
            '[Sales Intelligence Demo Seed] PostgreSQL branches table is empty. Run `npm run db:seed` to import the full synthetic dataset.',
          );
        }
      } else {
        const seedResult = await seedSyntheticWorkflowStateIfEmpty(workflowStore);
        if (seedResult.seeded) {
          console.log(
            `[Sales Intelligence Demo Seed] Seeded synthetic workflow records (${JSON.stringify(seedResult.counts)}).`,
          );
        }
        const knowledgeSvc = await getServerKnowledgeService();
        await knowledgeSvc.ensureSeededDocuments(SYNTHETIC_DEMO_KNOWLEDGE_DOCS);
      }
    }
  } catch (seedErr) {
    console.warn('[AMU Demo Seed] Skipped synthetic demo seeding:', seedErr instanceof Error ? seedErr.message : seedErr);
  }

  if (process.env.NODE_ENV !== 'production') {
    process.env.AMU_VITE_MIDDLEWARE = '1';
    const vite = await createViteServer({
      server: {
        middlewareMode: { server: httpServer },
        ws: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        proxy: undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Sales Intelligence server failed to start: port ${PORT} is already in use. Stop the existing process or set PORT=<free_port> in .env.`,
      );
      process.exit(1);
    }
    console.error('Sales Intelligence server failed to listen:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sales Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.AMU_SKIP_SERVER_LISTEN !== '1') {
  startServer();
}

