import 'dotenv/config';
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
  buildInstalledBaseIntelligence,
  calculateQuotationDeterministic,
} from './src/engines/pricingAndAssets.ts';
import {
  AiConfigError,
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
  sanitizeOdooErrorText,
} from './src/server/odooConfig.ts';
import {
  buildIntegrationDiagnostics,
  createConfiguredDomainDataSource,
} from './src/server/odooDataSource.ts';
import {
  AuthActionError,
  AuthPersistenceUnavailableError,
  bootstrapSystemAdminWithSecret,
  getAuthPersistenceStatus,
  isBranchAuthorized,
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
  saveServerAmuGroupAsync,
  setServerUserAssignmentAsync,
  type AuthRequest,
} from './src/server/authMiddleware.ts';
import {
  DocumentExtractionError,
  DocumentValidationError,
} from './src/rag/ingestion.ts';
import {
  isDocumentAuthorized,
  KnowledgeConflictError,
  type KnowledgeService,
} from './src/rag/knowledgeService.ts';
import { getServerKnowledgeService } from './src/rag/runtimeKnowledgeStore.ts';
import {
  EnterpriseRole,
  type AmuQuotationDraft,
  type AmuQuotationDraftLine,
  type CustomerIntakeRecord,
  type CustomerInteractionRecord,
  type CustomerInteractionType,
  type CustomerSegment,
  type KnowledgeCategory,
  type KnowledgeDoc,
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
import { validateSolutionCompatibility } from './src/engines/productIntelligence.ts';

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
];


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
  const resolveDataSource = (): DomainDataSource =>
    deps.dataSource ?? createConfiguredDomainDataSource(defaultDomainDataSource);
  const bootstrapLimiter =
    deps.bootstrapLimiter ??
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many administrator bootstrap attempts. Please wait before retrying.' },
    });

  app.get('/api/auth/me', authMiddleware, (req: AuthRequest, res) => {
    if (!req.authContext) {
      res.status(401).json({ error: 'Unauthorized: Verified server auth context missing.' });
      return;
    }
    res.json({ authContext: req.authContext });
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
      return { status: 400, body: { error: 'branchId query parameter must be a string.' } };
    }
    const requestedBranchId = typeof rawBranch === 'string' && rawBranch.trim() ? rawBranch.trim() : undefined;
    if (requestedBranchId && !isBranchAuthorized(req.authContext, requestedBranchId)) {
      recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, requestedBranchId);
      return {
        status: 403,
        body: {
          error: `Forbidden: Branch '${requestedBranchId}' is outside your authorized branch scope.`,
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
          res.status(400).json({ error: 'At least one AMU groupId must be selected.' });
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

        const assignment = await provisionServerUserByEmailAsync({
          email,
          displayName: typeof displayName === 'string' ? displayName : undefined,
          groupIds: groupIds as string[],
          branchId: typeof branchId === 'string' ? branchId : undefined,
          allowedBranchIds: allowedBranchIds as string[] | undefined,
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
        console.error('Failed to provision AMU user:', error);
        res.status(500).json({ error: 'Failed to provision AMU user.' });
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
        console.error('Failed to list AMU groups:', error);
        res.status(500).json({ error: 'Failed to list AMU groups.' });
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
        console.error('Failed to create AMU group:', error);
        res.status(500).json({ error: 'Failed to create AMU group.' });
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
        console.error('Failed to update AMU group:', error);
        res.status(500).json({ error: 'Failed to update AMU group.' });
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

        const updated = await setServerUserAssignmentAsync({
          uid: targetUid,
          email,
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: typeof role === 'string' ? (role as EnterpriseRole) : undefined,
          groupIds: hasGroupIds ? (groupIds as string[]) : undefined,
          branchId: typeof branchId === 'string' ? branchId : undefined,
          allowedBranchIds: allowedBranchIds as string[] | undefined,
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
  const resolveDataSource = (): DomainDataSource =>
    deps.dataSource ?? createConfiguredDomainDataSource(defaultDomainDataSource);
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
      const parsedManufacturer = parseOptionalQueryString(req.query.manufacturer, 'manufacturer');
      const parsedBranchFilter = parseOptionalQueryString(req.query.branchFilter, 'branchFilter');
      if (!parsedQ.ok) { res.status(400).json({ error: parsedQ.error }); return; }
      if (!parsedCategory.ok) { res.status(400).json({ error: parsedCategory.error }); return; }
      if (!parsedSku.ok) { res.status(400).json({ error: parsedSku.error }); return; }
      if (!parsedManufacturer.ok) { res.status(400).json({ error: parsedManufacturer.error }); return; }
      if (!parsedBranchFilter.ok) { res.status(400).json({ error: parsedBranchFilter.error }); return; }
      const q = parsedQ.value ?? '';
      const category = parsedCategory.value as KnowledgeCategory | undefined;
      const productSku = parsedSku.value;
      const manufacturer = parsedManufacturer.value;
      const branchFilter = parsedBranchFilter.value;

      if (branchFilter && branchFilter !== 'ALL' && !isBranchAuthorized(req.authContext, branchFilter)) {
        recordBranchDenialAudit(req.authContext, req.originalUrl || req.path, branchFilter);
        res.status(403).json({
          error: `Forbidden: Branch '${branchFilter}' is outside your authorized branch scope.`,
        });
        return;
      }

      const svc = await resolveKnowledgeService();
      const authorizedDocs = await svc.listAuthorizedDocuments(req.authContext, branchFilter);
      const filteredDocs = authorizedDocs
        .filter((d) => (!category || d.category === category))
        .filter((d) => (!productSku || (d.productSku || '').toLowerCase() === productSku.toLowerCase()))
        .filter((d) => (!manufacturer || (d.manufacturer || '').toLowerCase() === manufacturer.toLowerCase()))
        .filter((d) => isDocumentAuthorized(d, req.authContext, branchFilter));

      const retrieval = q
        ? await svc.retrieve({
            query: q,
            authContext: req.authContext,
            branchFilter,
            category,
            productSku,
            manufacturer,
            topK: 8,
          })
        : null;

      const indexConfig = await svc.vectorIndex.getConfig();
      const vectorCount = await svc.vectorIndex.count();

      res.json({
        documents: filteredDocs,
        retrieval,
        indexStatus: {
          embeddingConfigured: Boolean(svc.embeddingProvider?.isAvailable()),
          embeddingModel: indexConfig?.modelId ?? svc.embeddingProvider?.config.modelId ?? null,
          embeddingDimensions: indexConfig?.dimensions ?? svc.embeddingProvider?.config.dimensions ?? null,
          embeddingIndexVersion: indexConfig?.indexVersion ?? svc.embeddingProvider?.config.indexVersion ?? 1,
          vectorCount,
        },
        canManageKnowledge: Boolean(req.authContext.permissions.manageUsersAndIntegrations),
      });
    } catch (error) {
      console.error('Failed to load or search knowledge documents:', error);
      res.status(500).json({ error: 'Failed to retrieve authorized knowledge documents.' });
    }
  });

  app.post(
    '/api/knowledge/documents',
    authMiddleware,
    requirePermission('manageUsersAndIntegrations'),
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
          'id',
          'title',
          'category',
          'sourceFilename',
          'sourceUrl',
          'sourceUrlType',
          'mimeType',
          'fileBase64',
          'textContent',
          'manufacturer',
          'productSku',
          'model',
          'version',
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
          sourceFilename,
          sourceUrl,
          sourceUrlType,
          mimeType,
          fileBase64,
          textContent,
          manufacturer,
          productSku,
          model,
          version,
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
        if (typeof sourceFilename !== 'string' || !sourceFilename.trim()) {
          res.status(400).json({ error: 'sourceFilename is required.' });
          return;
        }
        if (typeof mimeType !== 'string' || !mimeType.trim()) {
          res.status(400).json({ error: 'mimeType is required.' });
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
        if (
          allowedBranchIds !== undefined &&
          (!Array.isArray(allowedBranchIds) ||
            allowedBranchIds.some((b) => typeof b !== 'string' || !b.trim()))
        ) {
          res.status(400).json({ error: 'allowedBranchIds must be non-empty strings.' });
          return;
        }

        const buffer = decodeBase64Payload(fileBase64);

        const svc = await resolveKnowledgeService();
        const result = await svc.ingestDocument({
          id: typeof id === 'string' ? id.trim() : undefined,
          title: title.trim(),
          category: category as KnowledgeCategory,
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
          manufacturer: typeof manufacturer === 'string' ? manufacturer.trim() : undefined,
          productSku: typeof productSku === 'string' ? productSku.trim() : undefined,
          model: typeof model === 'string' ? model.trim() : undefined,
          version: typeof version === 'string' ? version.trim() : undefined,
          retrievedAt: typeof retrievedAt === 'string' ? retrievedAt.trim() : undefined,
          provenance: 'amu-uploaded',
          uploadedByUid: req.authContext.uid,
          allowedRoles: allowedRoles as EnterpriseRole[] | undefined,
          allowedBranchIds: allowedBranchIds as string[] | undefined,
        });

        await recordSecurityAuditEvent({
          actorUid: req.authContext.uid,
          actorEmail: req.authContext.email,
          actorRole: req.authContext.role,
          category: 'ADMIN',
          action: 'KNOWLEDGE_DOCUMENT_INGEST',
          outcome: 'SUCCESS',
          path: req.originalUrl || req.path,
          resourceId: result.document.id,
          branchId: req.authContext.branchId,
          detail: `Ingested knowledge document "${result.document.title}" (${result.chunksCreated} chunks, status=${result.status}).`,
        });

        res.status(201).json(result);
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
        console.error('Knowledge document ingestion error:', error);
        res.status(500).json({ error: 'Failed to ingest knowledge document.' });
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
          'sourceUrl',
          'sourceUrlType',
          'retrievedAt',
        ]);
        if (unexpected.length > 0) {
          res.status(400).json({ error: `Unsupported field(s): ${unexpected.join(', ')}.` });
          return;
        }
        const buffer = decodeBase64Payload(body.fileBase64);

        const svc = await resolveKnowledgeService();
        const result = await svc.reprocessDocument(docId, {
          version: typeof body.version === 'string' ? body.version : undefined,
          textContent: typeof body.textContent === 'string' ? body.textContent : undefined,
          buffer,
          manufacturer: typeof body.manufacturer === 'string' ? body.manufacturer : undefined,
          productSku: typeof body.productSku === 'string' ? body.productSku : undefined,
          model: typeof body.model === 'string' ? body.model : undefined,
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
          detail: `Reprocessed knowledge document "${result.document.title}" (${result.chunksCreated} chunks, status=${result.status}).`,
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

        const requestedItems: Array<{ productId: string; sku: string; quantity: number }> = [];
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
          requestedItems.push({ productId, sku, quantity });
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
          return product ? { productId: product.id, quantity: item.quantity } : null;
        });
        if (normalizedItems.some((item) => item === null)) {
          res.status(400).json({ error: 'One or more products are outside the authorized catalog.' });
          return;
        }

        const calculation = calculateQuotationDeterministic(
          normalizedItems as Array<{ productId: string; quantity: number }>,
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
    rawLines: Array<{ productId?: string; sku?: string; quantity: number; compatibilityNote?: string }>,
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

      const hasValidPrice = typeof product.sellingPrice === 'number' && Number.isFinite(product.sellingPrice) && product.sellingPrice > 0;
      const unitPrice = hasValidPrice ? product.sellingPrice : null;
      const lineTotal = unitPrice !== null ? Number((unitPrice * raw.quantity).toFixed(2)) : null;
      const priceProvenance: AmuQuotationDraftLine['priceProvenance'] = hasValidPrice
        ? isSynthetic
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
        quantity: raw.quantity,
        unitPrice,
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
        res.status(500).json({ error: 'Failed to load AMU customer intakes.' });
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
          detail: `Created AMU customer intake "${record.companyName}" (not an official Odoo customer).`,
        });

        res.status(201).json({
          intake: redactIntakeForPermissions(record, req.authContext.permissions),
          duplicates,
          officialOdooRecordCreated: false,
        });
      } catch (error) {
        console.error('Failed to create customer intake:', error);
        res.status(500).json({ error: 'Failed to create AMU customer intake.' });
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
        res.status(500).json({ error: 'Failed to update AMU customer intake.' });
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
          ? 'Handoff confirmed in AMU and queued for Odoo 18 customer creation. Write endpoint is pending connector enablement.'
          : 'Handoff confirmed in AMU and queued (Odoo Pending). Local Odoo 18 connector is not reachable from this runtime — no official Odoo customer was created.';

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
        res.status(500).json({ error: 'Failed to load AMU interaction history.' });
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
            res.status(404).json({ error: 'Referenced AMU customer intake not found.' });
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
        res.status(500).json({ error: 'Failed to load AMU quotation drafts.' });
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
          res.status(400).json({ error: 'Link either an existing customerId or an AMU intakeId.' });
          return;
        }

        const rawLinesInput = Array.isArray(req.body.lines) ? req.body.lines : [];
        if (rawLinesInput.length === 0 || rawLinesInput.length > 40) {
          res.status(400).json({ error: 'lines must contain 1 to 40 product line items.' });
          return;
        }
        const parsedLines: Array<{ productId?: string; sku?: string; quantity: number; compatibilityNote?: string }> = [];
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
          parsedLines.push({
            productId: pid,
            sku,
            quantity: qty,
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
        let requirementsSnapshot = typeof req.body.requirementsSnapshot === 'string' ? req.body.requirementsSnapshot.trim().slice(0, 2500) : '';

        if (customerId) {
          const customer = scoped.customers.find((c) => c.id === customerId);
          if (!customer) {
            res.status(400).json({ error: 'Selected customerId is not found in the authorized branch scope.' });
            return;
          }
          customerName = customer.name;
          officialOdooCustomerId = scoped.provenance.isSynthetic ? null : customer.id;
        } else if (intakeId) {
          const intake = await store.intakes.getIntakeById(intakeId);
          if (!intake) {
            res.status(404).json({ error: 'Linked AMU customer intake not found.' });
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
        const draftNumber = await generateNextDraftNumber();
        const draft: AmuQuotationDraft = {
          id: createWorkflowId('draft'),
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
          status: req.body.status === 'Pending Review' ? 'Pending Review' : 'AMU Advisory Draft',
          officialOdooQuoteRef: null,
          officialOdooCustomerId,
          currency: scoped.provenance.isSynthetic ? 'USD (Demo)' : 'ETB',
          provenanceLabel: scoped.provenance.label,
          isSynthetic: scoped.provenance.isSynthetic,
          paymentTerms:
            typeof req.body.paymentTerms === 'string' && req.body.paymentTerms.trim()
              ? req.body.paymentTerms.trim().slice(0, 120)
              : 'Review required',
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
          handoffConfirmed: false,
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
          detail: `Created AMU advisory quotation draft ${draft.draftNumber} for "${draft.customerName}" (${draft.lines.length} line(s), officialOdooQuoteRef=null).`,
        });

        res.status(201).json({
          draft: redactDraftForPermissions(draft, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to create quotation draft:', error);
        res.status(500).json({ error: 'Failed to create AMU advisory quotation draft.' });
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
          const parsedLines: Array<{ productId?: string; sku?: string; quantity: number; compatibilityNote?: string }> = [];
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
            parsedLines.push({
              productId: typeof item.productId === 'string' && item.productId.trim() ? item.productId.trim() : undefined,
              sku: typeof item.sku === 'string' && item.sku.trim() ? item.sku.trim() : undefined,
              quantity: qty,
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

        const nextStatus: AmuQuotationDraft['status'] =
          req.body.status === 'AMU Advisory Draft' || req.body.status === 'Pending Review'
            ? req.body.status
            : existing.status;

        const updated: AmuQuotationDraft = {
          ...existing,
          title: typeof req.body.title === 'string' && req.body.title.trim() ? req.body.title.trim().slice(0, 180) : existing.title,
          paymentTerms: typeof req.body.paymentTerms === 'string' && req.body.paymentTerms.trim() ? req.body.paymentTerms.trim().slice(0, 120) : existing.paymentTerms,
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
          updatedAt: new Date().toISOString(),
        };
        await store.drafts.saveDraft(updated);
        res.json({
          draft: redactDraftForPermissions(updated, req.authContext.permissions),
        });
      } catch (error) {
        console.error('Failed to update quotation draft:', error);
        res.status(500).json({ error: 'Failed to update AMU quotation draft.' });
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
          res.status(409).json({ error: 'Cannot delete an official Odoo quotation from AMU.' });
          return;
        }
        await store.drafts.deleteDraft(existing.id);
        res.json({ deleted: true, id: existing.id });
      } catch (error) {
        console.error('Failed to delete quotation draft:', error);
        res.status(500).json({ error: 'Failed to delete AMU quotation draft.' });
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
              error: 'This draft is linked to an AMU Customer Intake, not an official Odoo customer. Create or hand off the official Odoo customer first, or acknowledge the prerequisite.',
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
        const message = odooConnected
          ? 'Quotation handoff confirmed and queued for Odoo 18. Official quotation creation requires Odoo write-connector enablement.'
          : 'Quotation handoff confirmed in AMU and queued (Odoo Pending). Local Odoo 18 is not reachable from this runtime — no official Odoo quotation or reference was created.';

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
        const resolvedItems: Array<{ productId: string; quantity: number }> = [];

        for (const rawItem of requestedItems) {
          if (!isPlainObject(rawItem)) {
            res.status(400).json({ error: 'Each requested item must be an object.' });
            return;
          }
          const badItemFields = findUnexpectedFields(rawItem, ['productId', 'sku', 'quantity']);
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
          resolvedItems.push({ productId: prod.id, quantity: qty });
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
            ? 'Advisory quotation calculation from synthetic demo catalog only. Not an official AMU price, tax, approval, or transaction; Odoo 18 remains the system of record.'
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

      const dataset = await resolveDataSource().loadDomainDataset(req.authContext);
      const knowledgeSvc = await resolveKnowledgeService();
      if (dataset.knowledgeDocs.length > 0 && !dataset.provenance.isSynthetic) {
        await knowledgeSvc.syncOdooKnowledgeDocs(dataset.knowledgeDocs);
      }

      // Build sanitized, branch-authorized AMU workflow context (no contact PII or costs/margins sent to LLM)
      const workflowStore = getSalesWorkflowPersistence();
      const canSeeWorkflow =
        !Array.isArray(req.authContext.allowedAgents) ||
        req.authContext.allowedAgents.some((a) => ['customer', 'sales', 'product', 'executive'].includes(a));
      let workflowContext: Parameters<typeof runEnterpriseAssistantChat>[0]['workflowContext'];
      if (canSeeWorkflow && (activeCustomerId || activeIntakeId || activeDraftId)) {
        const scopedForWf = filterDatasetByBranchScope(dataset, req.authContext, cleanBranchFilter);
        let activeCustomer: NonNullable<typeof workflowContext>['activeCustomer'];
        let recentInteractions: NonNullable<typeof workflowContext>['recentInteractions'];
        let activeDraft: NonNullable<typeof workflowContext>['activeDraft'];

        const cleanCustId = typeof activeCustomerId === 'string' && activeCustomerId.trim() ? activeCustomerId.trim() : undefined;
        const cleanIntakeId = typeof activeIntakeId === 'string' && activeIntakeId.trim() ? activeIntakeId.trim() : undefined;
        const cleanDraftId = typeof activeDraftId === 'string' && activeDraftId.trim() ? activeDraftId.trim() : undefined;

        if (cleanCustId) {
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
              .filter((r) => isBranchAuthorized(req.authContext!, r.branchId))
              .slice(0, 6)
              .map((r) => ({
                type: r.type,
                title: r.title,
                content: r.content,
                followUpDueDate: r.followUpDueDate,
                createdAt: r.createdAt,
              }));
          }
        } else if (cleanIntakeId) {
          const intake = await workflowStore.intakes.getIntakeById(cleanIntakeId);
          if (intake && isBranchAuthorized(req.authContext, intake.branchId)) {
            activeCustomer = {
              id: intake.id,
              name: intake.companyName,
              source: 'amu-intake',
              branchId: intake.branchId,
              requirementsSummary: intake.requirementsSummary,
            };
            const ints = await workflowStore.interactions.listInteractions({ intakeId: intake.id });
            recentInteractions = ints
              .filter((r) => isBranchAuthorized(req.authContext!, r.branchId))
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

        if (cleanDraftId) {
          const draft = await workflowStore.drafts.getDraftById(cleanDraftId);
          if (draft && isBranchAuthorized(req.authContext, draft.branchId)) {
            activeDraft = {
              id: draft.id,
              draftNumber: draft.draftNumber,
              customerName: draft.customerName,
              status: draft.status,
              lines: draft.lines.map((l) => ({
                sku: l.sku,
                productName: l.productName,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                priceProvenance: l.priceProvenance,
              })),
              requirementsSnapshot: draft.requirementsSnapshot,
            };
          }
        }

        if (activeCustomer || (recentInteractions && recentInteractions.length > 0) || activeDraft) {
          workflowContext = { activeCustomer, recentInteractions, activeDraft };
        }
      }

      const response = await runEnterpriseAssistantChat({
        prompt,
        history: cleanHistory,
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
        knowledgeRetriever: knowledgeSvc,
        workflowContext,
      });
      res.json(response);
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

  app.use(express.json({ limit: '15mb' }));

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

  app.get('/api/health', (_req, res) => {
    const dataSourceMode = (process.env.AMU_DATA_SOURCE_MODE || 'synthetic-demo').trim().toLowerCase();
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
    );
    const authPersistenceStatus = getAuthPersistenceStatus();
    res.json({
      status: 'ok',
      service: 'amu-sales-intelligence',
      port: PORT,
      dataSourceMode,
      aiConfigured: geminiConfigured,
      aiModel: geminiConfigured ? resolvePrimaryModelId() : 'not-configured',
      embeddingConfigured: geminiConfigured,
      ragMode: geminiConfigured ? 'hybrid-ready' : 'lexical-only',
      authBackend: authPersistenceStatus.backend,
      authDurable: authPersistenceStatus.durable,
      ...(authPersistenceStatus.readinessError ? { authReadinessError: authPersistenceStatus.readinessError } : {}),
      nodeEnv: process.env.NODE_ENV || 'development',
      serverTime: new Date().toISOString(),
    });
  });

  registerAuthAndWorkspaceRoutes(app);
  registerSecuredApiRoutes(app, { aiLimiter });
  registerApiFallbackHandlers(app);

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
        `AMU Sales Intelligence server failed to start: port ${PORT} is already in use. Stop the existing process or set PORT=<free_port> in .env.`,
      );
      process.exit(1);
    }
    console.error('AMU Sales Intelligence server failed to listen:', err);
    process.exit(1);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AMU Sales Intelligence server running on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.AMU_SKIP_SERVER_LISTEN !== '1') {
  startServer();
}

