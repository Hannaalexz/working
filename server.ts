import dotenv from 'dotenv';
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
  type KnowledgeCategory,
  type KnowledgeDoc,
} from './src/types/enterprise.ts';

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

dotenv.config();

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
      const unexpected = findUnexpectedFields(req.body, ['prompt', 'history', 'branchFilter']);
      if (unexpected.length > 0) {
        res.status(400).json({
          error: `Unsupported request field(s): ${unexpected.join(', ')}. AI assistant uses server-authorized data only.`,
        });
        return;
      }

      const { prompt, history, branchFilter } = req.body;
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
      const response = await runEnterpriseAssistantChat({
        prompt,
        history: cleanHistory,
        authContext: req.authContext,
        dataset,
        branchFilter: cleanBranchFilter,
        aiClientOverride: deps.aiClientOverride,
        knowledgeRetriever: knowledgeSvc,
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
      aiModel: geminiConfigured ? (process.env.AI_PRIMARY_MODEL || 'gemini-2.0-flash') : 'not-configured',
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

