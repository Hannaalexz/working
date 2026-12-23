import type {
  Asset,
  AuthContext,
  Branch,
  Customer,
  DataProvenance,
  DomainReadinessEntry,
  GoodsReceiptRecord,
  IntegrationDiagnosticsResponse,
  InventoryItem,
  KnowledgeDoc,
  Product,
  PurchaseOrder,
  Quotation,
  ReplenishmentOpportunity,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import {
  PLATFORM_KNOWLEDGE_DOCS,
  type DomainDataSource,
  type DomainDataset,
} from './domainDataSource.ts';
import {
  OdooConnectionError,
  OdooJsonRpcClient,
  type OdooHealthCheckResult,
  type OdooReadOnlyClient,
} from './odooClient.ts';
import {
  extractSanitizationHintsFromEnv,
  inspectOdooConfig,
  loadValidatedOdooConfig,
  OdooConfigError,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
  type OdooCustomModelOverrides,
  type OdooRuntimeConfig,
} from './odooConfig.ts';
import {
  aggregateOdooQuantsToInventory,
  buildLiveOdooIntegrationRecord,
  evaluateMappingRegistryStatus,
  extractMany2OneId,
  extractMany2OneName,
  getOdooMappingRegistry,
  mapOdooCustomReplenishment,
  mapOdooCustomQuotationToDto,
  mapOdooEquipmentToAsset,
  mapOdooIctTicketToServiceAndAsset,
  mapOdooKnowledgeDoc,
  mapOdooPartnerToCustomer,
  mapOdooPickingToGoodsReceipt,
  mapOdooPurchaseOrderLineToDto,
  mapOdooSaleOrderLineToSalesOrder,
  mapOdooSaleOrderToQuotation,
  mapOdooServiceToRecord,
  mapOdooVariantToProduct,
  mapOdooWarehouseToBranch,
  type InternalLocationInfo,
  type PartnerOrderStats,
  type SupplierInfoMatch,
} from './odooMapping.ts';

const LIVE_ODOO_BASE_PROVENANCE: DataProvenance = {
  source: 'odoo-live',
  mode: 'odoo-readonly',
  isSynthetic: false,
  authoritativeForBusinessOps: true,
  label: 'AMU Live Odoo 18 (Read-Only)',
  note: 'Retrieved read-only from AMU Odoo 18 via server-side adapter. Write-back to Odoo 18 remains disabled.',
};

function isMissingModelRpcError(err: unknown): boolean {
  return err instanceof OdooConnectionError && err.code === 'MODEL_NOT_FOUND';
}

function asPositiveInt(val: unknown): number | null {
  const n = Number(val);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const DISCOVERY_CANDIDATE_MODELS = [
  'product.product',
  'product.template',
  'product.supplierinfo',
  'product.category',
  'res.partner',
  'res.company',
  'sale.order',
  'sale.order.line',
  'purchase.order',
  'purchase.order.line',
  'stock.quant',
  'stock.location',
  'stock.warehouse',
  'stock.picking',
  'stock.move',
  'stock.warehouse.orderpoint',
  'stock.picking.type',
  'account.move',
  'maintenance.equipment',
  'maintenance.request',
  'stock.lot',
  'helpdesk.ticket',
  'repair.order',
] as const;

export interface StagingModelDiscoveryEntry {
  model: string;
  status: 'available' | 'missing-model' | 'access-denied' | 'error';
  totalFields: number;
  standardFields: string[];
  customFields: string[];
  errorSummary?: string;
}

export class Odoo18DomainDataSource implements DomainDataSource {
  readonly sourceId = 'amu-odoo18-readonly-v1';
  readonly provenance: DataProvenance = LIVE_ODOO_BASE_PROVENANCE;

  private readonly env: NodeJS.ProcessEnv;
  private readonly clientFactory: () => OdooReadOnlyClient;
  private readonly customModels: OdooCustomModelOverrides;
  private readonly pageSize: number;
  private readonly maxRecordsPerModel: number;
  private sanitizationHints: Partial<Pick<OdooRuntimeConfig, 'secret' | 'baseUrl' | 'username' | 'db'>>;

  private lastHealthCheck: OdooHealthCheckResult | null = null;
  private lastSuccessfulHealthCheckAt: string | null = null;
  private lastRetrievalAt: string | null = null;
  private lastErrorCode: string | null = null;
  private lastErrorSummary: string | null = null;
  private lastPartialDataset = false;
  private lastTruncatedDomains: string[] = [];
  private lastMappingWarnings: string[] = [];
  private lastDataReadiness: DomainReadinessEntry[] = [];
  private discoveredFieldsByModel: Record<string, Set<string> | null> = {};

  constructor(options: {
    env?: NodeJS.ProcessEnv;
    clientOverride?: OdooReadOnlyClient;
    fetchImpl?: typeof fetch;
  } = {}) {
    this.env = options.env ?? process.env;
    const inspection = inspectOdooConfig(this.env);
    this.customModels = inspection.customModels;
    this.pageSize = inspection.pageSize;
    this.maxRecordsPerModel = inspection.maxRecordsPerModel;
    this.sanitizationHints = extractSanitizationHintsFromEnv(this.env);

    if (options.clientOverride) {
      const override = options.clientOverride;
      this.clientFactory = () => override;
    } else {
      let cachedClient: OdooReadOnlyClient | null = null;
      this.clientFactory = () => {
        if (!cachedClient) {
          const cfg = loadValidatedOdooConfig(this.env);
          this.sanitizationHints = cfg;
          cachedClient = new OdooJsonRpcClient(cfg, options.fetchImpl ?? fetch, {
            env: this.env,
          });
        }
        return cachedClient;
      };
    }
  }

  private sanitize(msg: string): string {
    return sanitizeOdooErrorText(msg, this.sanitizationHints);
  }

  private async probeFieldsSafely(
    client: OdooReadOnlyClient,
    model: string,
    warnings: Set<string>,
  ): Promise<Set<string> | null> {
    if (model === 'UNCONFIRMED_CUSTOM_MODEL' || model === 'app_native_or_knowledge.article') {
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(this.discoveredFieldsByModel, model)) {
      const cached = this.discoveredFieldsByModel[model];
      if (cached === null) {
        warnings.add(`Odoo model '${model}' does not exist in target Odoo 18 instance.`);
      }
      return cached;
    }
    try {
      const fieldMeta = await client.fieldsGet(model, ['type', 'string', 'required', 'relation']);
      const fieldSet = new Set(Object.keys(fieldMeta));
      this.discoveredFieldsByModel[model] = fieldSet;
      return fieldSet;
    } catch (err) {
      if (isMissingModelRpcError(err)) {
        this.discoveredFieldsByModel[model] = null;
        warnings.add(`Odoo model '${model}' does not exist in target Odoo 18 instance.`);
        return null;
      }
      throw err;
    }
  }

  private async resolveModelFields(
    client: OdooReadOnlyClient,
    model: string,
    requiredStandardFields: string[],
    optionalFields: string[],
    warnings: Set<string>,
    isOptionalModel: boolean,
  ): Promise<{ available: boolean; fieldsToRead: string[]; discovered: Set<string> | null }> {
    let discovered: Set<string> | null = null;
    try {
      discovered = await this.probeFieldsSafely(client, model, warnings);
    } catch (err) {
      if (isOptionalModel && isMissingModelRpcError(err)) {
        return { available: false, fieldsToRead: [], discovered: null };
      }
      throw err;
    }

    if (discovered === null) {
      return { available: false, fieldsToRead: [], discovered: null };
    }

    if (discovered.size === 0) {
      return { available: true, fieldsToRead: [...requiredStandardFields], discovered };
    }

    const presentStandard = requiredStandardFields.filter((f) => discovered!.has(f));
    const missingStandard = requiredStandardFields.filter((f) => !discovered!.has(f));
    if (missingStandard.length > 0) {
      warnings.add(
        `Odoo model '${model}' is missing expected field(s): ${missingStandard.join(', ')}.`,
      );
    }

    const presentOptional = optionalFields.filter((f) => discovered!.has(f));
    const fieldsToRead = Array.from(new Set([...presentStandard, ...presentOptional]));
    return { available: true, fieldsToRead, discovered };
  }

  private async fetchAllPaginated(
    client: OdooReadOnlyClient,
    model: string,
    domain: unknown[],
    fields: string[],
    options: {
      domainLabel: string;
      order?: string;
      pageSize?: number;
      maxRecords?: number;
      truncatedDomains: Set<string>;
      warnings: Set<string>;
    },
  ): Promise<Array<Record<string, unknown>>> {
    if (fields.length === 0) return [];
    const pageSize = Math.max(1, Math.min(500, options.pageSize ?? this.pageSize));
    const maxRecords = Math.max(pageSize, options.maxRecords ?? this.maxRecordsPerModel);
    const order = options.order || 'id asc';

    const collected: Array<Record<string, unknown>> = [];
    const seenIds = new Set<string>();
    let offset = 0;
    const maxPages = Math.ceil(maxRecords / pageSize) + 1;

    for (let page = 0; page < maxPages; page += 1) {
      const remaining = maxRecords - collected.length;
      if (remaining <= 0) break;
      const limit = Math.min(pageSize, remaining);

      const rows = await client.searchRead<Record<string, unknown>>(model, domain, fields, {
        limit,
        offset,
        order,
      });

      if (rows.length === 0) break;

      let addedThisPage = 0;
      for (const row of rows) {
        const idKey = row.id !== undefined ? String(row.id) : `${offset}_${addedThisPage}`;
        if (!seenIds.has(idKey)) {
          seenIds.add(idKey);
          collected.push(row);
          addedThisPage += 1;
        }
      }

      if (addedThisPage === 0) {
        break;
      }

      if (rows.length < limit) {
        break;
      }

      offset += rows.length;

      if (collected.length >= maxRecords) {
        // Check whether additional records remain beyond maxRecords
        let hasMore = true;
        if (typeof client.searchCount === 'function') {
          try {
            const totalCount = await client.searchCount(model, domain);
            hasMore = totalCount > collected.length;
          } catch {
            hasMore = true;
          }
        }
        if (hasMore) {
          options.truncatedDomains.add(options.domainLabel);
          options.warnings.add(
            `Dataset '${options.domainLabel}' (${model}) reached pagination cap (${maxRecords} records); dataset is partial.`,
          );
        }
        break;
      }
    }

    return collected;
  }

  private async fetchByIdBatches(
    client: OdooReadOnlyClient,
    model: string,
    idField: string,
    ids: number[],
    fields: string[],
    options: {
      domainLabel: string;
      order?: string;
      truncatedDomains: Set<string>;
      warnings: Set<string>;
    },
  ): Promise<Array<Record<string, unknown>>> {
    if (ids.length === 0 || fields.length === 0) return [];
    const uniqueIds = Array.from(new Set(ids));
    const chunkSize = Math.min(200, this.pageSize);
    const allRows: Array<Record<string, unknown>> = [];

    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const slice = uniqueIds.slice(i, i + chunkSize);
      const rows = await this.fetchAllPaginated(
        client,
        model,
        [[idField, 'in', slice]],
        fields,
        {
          domainLabel: options.domainLabel,
          order: options.order ?? 'id asc',
          maxRecords: Math.max(this.maxRecordsPerModel, slice.length * 25),
          truncatedDomains: options.truncatedDomains,
          warnings: options.warnings,
        },
      );
      allRows.push(...rows);
    }

    return allRows;
  }

  async checkDiagnostics(runLiveProbe = true): Promise<IntegrationDiagnosticsResponse> {
    const inspection = inspectOdooConfig(this.env);
    const registry = getOdooMappingRegistry(this.customModels);

    if (!inspection.configPresent) {
      const statusEval = evaluateMappingRegistryStatus(registry, this.discoveredFieldsByModel);
      return {
        mode: 'odoo-readonly',
        configPresent: false,
        missingEnvVars: inspection.missingEnvVars,
        authMethod: inspection.authMethod,
        connectionStatus: 'not-configured',
        authenticationStatus: 'not-attempted',
        lastSuccessfulHealthCheckAt: this.lastSuccessfulHealthCheckAt,
        lastRetrievalAt: this.lastRetrievalAt,
        latencyMs: null,
        serverVersion: null,
        errorCode: 'CONFIG_MISSING',
        errorSummary:
          inspection.validationErrors[0] ||
          `Missing Odoo configuration: ${inspection.missingEnvVars.join(', ')}`,
        partialDataset: this.lastPartialDataset,
        truncatedDomains: this.lastTruncatedDomains.length > 0 ? [...this.lastTruncatedDomains] : undefined,
        warnings:
          inspection.warnings.length > 0 || this.lastMappingWarnings.length > 0
            ? Array.from(new Set([...inspection.warnings, ...this.lastMappingWarnings]))
            : undefined,
        readOnlyEnforced: true,
        dataSourceLabel: 'Odoo 18 Read-Only (Not Configured)',
        ...(this.lastDataReadiness.length > 0 ? { dataReadiness: this.lastDataReadiness } : {}),
        ...statusEval,
      };
    }

    const probeWarnings = new Set<string>(inspection.warnings);
    let probeAccessDeniedError: string | null = null;

    if (runLiveProbe) {
      // Clear cached field discovery on explicit live probe so schema changes are detected
      this.discoveredFieldsByModel = {};
      try {
        const client = this.clientFactory();
        const health = await client.checkHealth();
        this.lastHealthCheck = health;
        this.lastErrorCode = health.errorCode;
        this.lastErrorSummary = health.errorSummary;
        if (health.ok) {
          this.lastSuccessfulHealthCheckAt = health.checkedAt;
          for (const spec of registry) {
            try {
              await this.probeFieldsSafely(client, spec.odooModel, probeWarnings);
            } catch (probeErr) {
              if (probeErr instanceof OdooConnectionError && probeErr.code === 'ACCESS_DENIED') {
                probeAccessDeniedError = this.sanitize(probeErr.message);
                probeWarnings.add(
                  `Access denied probing '${spec.odooModel}': ${probeAccessDeniedError}`,
                );
                this.lastErrorCode = 'ACCESS_DENIED';
                this.lastErrorSummary = probeAccessDeniedError;
              } else {
                throw probeErr;
              }
            }
          }
        }
      } catch (err) {
        const errCode =
          err instanceof OdooConnectionError
            ? err.code
            : err instanceof OdooConfigError
              ? 'CONFIG_MISSING'
              : 'UNAVAILABLE';
        this.lastErrorCode = errCode;
        this.lastErrorSummary = this.sanitize(
          err instanceof Error ? err.message : 'Odoo diagnostic check failed.',
        );
        this.lastHealthCheck = {
          ok: false,
          latencyMs: null,
          authenticated: false,
          serverVersion: null,
          authMethod:
            inspection.authMethod === 'jsonrpc-password' ? 'jsonrpc-password' : 'jsonrpc-apikey',
          errorCode: errCode,
          errorSummary: this.lastErrorSummary,
          checkedAt: new Date().toISOString(),
        };
      }
    }

    const statusEval = evaluateMappingRegistryStatus(registry, this.discoveredFieldsByModel);
    const h = this.lastHealthCheck;
    const effectiveErrorCode = this.lastErrorCode ?? h?.errorCode ?? null;
    let connectionStatus: IntegrationDiagnosticsResponse['connectionStatus'] = 'configured-unprobed';
    if (h) {
      if (effectiveErrorCode === 'ACCESS_DENIED') {
        connectionStatus = 'access-denied';
      } else if (h.ok) {
        connectionStatus = 'connected';
      } else if (effectiveErrorCode === 'AUTH_FAILED') {
        connectionStatus = 'auth-failed';
      } else if (effectiveErrorCode === 'TIMEOUT') {
        connectionStatus = 'timeout';
      } else if (effectiveErrorCode === 'NETWORK_ERROR') {
        connectionStatus = 'network-error';
      } else {
        connectionStatus = 'unavailable';
      }
    } else if (effectiveErrorCode === 'ACCESS_DENIED') {
      connectionStatus = 'access-denied';
    } else if (effectiveErrorCode === 'TIMEOUT') {
      connectionStatus = 'timeout';
    } else if (effectiveErrorCode === 'NETWORK_ERROR') {
      connectionStatus = 'network-error';
    }

    const combinedWarnings = Array.from(new Set([...probeWarnings, ...this.lastMappingWarnings]));
    const availableModels = Object.entries(this.discoveredFieldsByModel)
      .filter(([, fields]) => fields instanceof Set)
      .map(([model]) => model)
      .sort();

    return {
      mode: 'odoo-readonly',
      configPresent: true,
      missingEnvVars: [],
      authMethod: inspection.authMethod,
      connectionStatus,
      authenticationStatus: h ? (h.authenticated ? 'authenticated' : 'failed') : 'not-attempted',
      lastSuccessfulHealthCheckAt: this.lastSuccessfulHealthCheckAt,
      lastRetrievalAt: this.lastRetrievalAt,
      latencyMs: h?.latencyMs ?? null,
      serverVersion: h?.serverVersion ?? null,
      availableModels,
      errorCode: effectiveErrorCode,
      errorSummary:
        probeAccessDeniedError ??
        (h?.ok && !effectiveErrorCode ? null : (this.lastErrorSummary ?? h?.errorSummary ?? null)),
      partialDataset: this.lastPartialDataset,
      truncatedDomains: this.lastTruncatedDomains.length > 0 ? [...this.lastTruncatedDomains] : undefined,
      warnings: combinedWarnings.length > 0 ? combinedWarnings : undefined,
      readOnlyEnforced: true,
      dataSourceLabel: LIVE_ODOO_BASE_PROVENANCE.label,
      ...(this.lastDataReadiness.length > 0 ? { dataReadiness: this.lastDataReadiness } : {}),
      ...statusEval,
    };
  }

  /**
   * Read-only metadata discovery (`fields_get` only; zero row queries) for Odoo 18 staging validation.
   */
  async discoverStagingSchema(
    extraModels: string[] = [],
  ): Promise<{ serverVersion: string | null; models: StagingModelDiscoveryEntry[] }> {
    const client = this.clientFactory();
    const health = await client.checkHealth();
    if (!health.ok) {
      throw new OdooConnectionError(
        health.errorCode ?? 'UNAVAILABLE',
        health.errorSummary || 'Staging authentication/health check failed before schema discovery.',
        false,
        health.errorCode === 'AUTH_FAILED' ? 502 : 503,
      );
    }

    const candidates = Array.from(
      new Set([
        ...DISCOVERY_CANDIDATE_MODELS,
        ...(this.customModels.assetModel ? [this.customModels.assetModel] : []),
        ...(this.customModels.serviceModel ? [this.customModels.serviceModel] : []),
        ...(this.customModels.replenishmentModel ? [this.customModels.replenishmentModel] : []),
        ...(this.customModels.knowledgeModel ? [this.customModels.knowledgeModel] : []),
        ...extraModels.filter(Boolean),
      ]),
    );

    const models: StagingModelDiscoveryEntry[] = [];
    for (const model of candidates) {
      try {
        const meta = await client.fieldsGet(model, ['type', 'string', 'required', 'relation']);
        const allFields = Object.keys(meta).sort();
        models.push({
          model,
          status: 'available',
          totalFields: allFields.length,
          standardFields: allFields.filter((f) => !f.startsWith('x_')),
          customFields: allFields.filter((f) => f.startsWith('x_')),
        });
      } catch (err) {
        if (err instanceof OdooConnectionError && err.code === 'MODEL_NOT_FOUND') {
          models.push({
            model,
            status: 'missing-model',
            totalFields: 0,
            standardFields: [],
            customFields: [],
          });
        } else if (err instanceof OdooConnectionError && err.code === 'ACCESS_DENIED') {
          models.push({
            model,
            status: 'access-denied',
            totalFields: 0,
            standardFields: [],
            customFields: [],
            errorSummary: this.sanitize(err.message),
          });
        } else {
          models.push({
            model,
            status: 'error',
            totalFields: 0,
            standardFields: [],
            customFields: [],
            errorSummary: this.sanitize(err instanceof Error ? err.message : String(err)),
          });
        }
      }
    }

    return { serverVersion: health.serverVersion, models };
  }

  async loadDomainDataset(_authContext: AuthContext): Promise<DomainDataset> {
    const startMs = Date.now();
    const warnings = new Set<string>();
    const truncatedDomains = new Set<string>();

    let client: OdooReadOnlyClient;
    try {
      client = this.clientFactory();
    } catch (err) {
      const msg = this.sanitize(
        err instanceof Error ? err.message : 'Odoo 18 configuration invalid.',
      );
      this.lastErrorCode = 'CONFIG_MISSING';
      this.lastErrorSummary = msg;
      throw err;
    }

    try {
      const health = await client.checkHealth();
      this.lastHealthCheck = health;
      if (!health.ok) {
        this.lastErrorCode = health.errorCode;
        this.lastErrorSummary = health.errorSummary;
        throw new OdooConnectionError(
          health.errorCode ?? 'UNAVAILABLE',
          health.errorSummary || 'Live Odoo 18 connection check failed.',
          false,
          health.errorCode === 'AUTH_FAILED' ? 502 : 503,
        );
      }
      this.lastSuccessfulHealthCheckAt = health.checkedAt;

      // Stage 1: Verify core model schemas & fetch independent core datasets concurrently
      const [whSchema, tmplSchema, prodSchema, locSchema, soSchema] = await Promise.all([
        this.resolveModelFields(
          client,
          'stock.warehouse',
          ['id', 'name', 'code', 'partner_id', 'lot_stock_id'],
          ['company_id', 'x_city', 'x_manager_name'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'product.template',
          ['id', 'default_code', 'name', 'categ_id', 'list_price', 'standard_price', 'description_sale', 'active'],
          ['uom_id', 'taxes_id', 'specification', 'x_web_specs', 'x_brand', 'x_model', 'x_max_discount_pct', 'x_warranty_months', 'x_yield_pages', 'x_monthly_duty_cycle', 'x_compatible_skus'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'product.product',
          ['id', 'product_tmpl_id', 'default_code', 'name', 'display_name', 'categ_id', 'lst_price', 'standard_price', 'active'],
          ['uom_id', 'taxes_id', 'incoming_qty', 'specification', 'x_web_specs', 'x_brand', 'x_model', 'x_max_discount_pct', 'x_warranty_months', 'x_yield_pages', 'x_monthly_duty_cycle', 'x_compatible_skus'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'stock.location',
          ['id', 'name', 'complete_name', 'usage', 'warehouse_id'],
          [],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'sale.order',
          ['id', 'name', 'partner_id', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'date_order', 'warehouse_id', 'payment_term_id', 'user_id', 'note'],
          ['partner_invoice_id', 'partner_shipping_id', 'validity_date', 'pricelist_id', 'team_id', 'company_id', 'currency_id', 'client_order_ref', 'source_type', 'picking_policy', 'payment_method_type', 'price_approval_state', 'has_underpriced_lines', 'x_quote_version', 'x_discount_pct', 'x_lost_reason', 'x_approved_by'],
          warnings,
          false,
        ),
      ]);

      const [rawWarehouses, rawTemplates, rawVariants, rawLocations, rawOrders] = await Promise.all([
        this.fetchAllPaginated(client, 'stock.warehouse', [], whSchema.fieldsToRead, {
          domainLabel: 'branches',
          order: 'id asc',
          truncatedDomains,
          warnings,
        }),
        this.fetchAllPaginated(
          client,
          'product.template',
          [['active', '=', true]],
          tmplSchema.fieldsToRead,
          { domainLabel: 'productTemplates', order: 'id asc', truncatedDomains, warnings },
        ),
        this.fetchAllPaginated(
          client,
          'product.product',
          [['active', '=', true]],
          prodSchema.fieldsToRead,
          { domainLabel: 'products', order: 'id asc', truncatedDomains, warnings },
        ),
        this.fetchAllPaginated(
          client,
          'stock.location',
          [['usage', '=', 'internal']],
          locSchema.fieldsToRead,
          { domainLabel: 'stockLocations', order: 'id asc', truncatedDomains, warnings },
        ),
        this.fetchAllPaginated(client, 'sale.order', [], soSchema.fieldsToRead, {
          domainLabel: 'saleOrders',
          order: 'date_order desc, id desc',
          truncatedDomains,
          warnings,
        }),
      ]);

      const whByCompanyCandidates = new Map<string, Set<string>>();
      for (const wh of rawWarehouses) {
        const compId = extractMany2OneId(wh.company_id);
        const whId = extractMany2OneId(wh.id);
        if (compId && whId) {
          const set = whByCompanyCandidates.get(compId) ?? new Set<string>();
          set.add(whId);
          whByCompanyCandidates.set(compId, set);
        }
      }
      const warehouseIdByCompanyId = new Map<string, string>();
      for (const [compId, whIds] of whByCompanyCandidates.entries()) {
        if (whIds.size === 1) {
          warehouseIdByCompanyId.set(compId, Array.from(whIds)[0]);
        }
      }

      // Build warehouse partner city lookup (read warehouse partners if any)
      const warehousePartnerIds = Array.from(
        new Set(
          rawWarehouses
            .map((w) => asPositiveInt(extractMany2OneId(w.partner_id)))
            .filter((n): n is number => n !== null),
        ),
      );
      const partnerCityByOdooId = new Map<string, string>();
      if (warehousePartnerIds.length > 0) {
        const whPartners = await this.fetchByIdBatches(
          client,
          'res.partner',
          'id',
          warehousePartnerIds,
          ['id', 'city'],
          { domainLabel: 'warehousePartners', truncatedDomains, warnings },
        );
        for (const p of whPartners) {
          if (typeof p.city === 'string' && p.city.trim()) {
            partnerCityByOdooId.set(String(p.id), p.city.trim());
          }
        }
      }
      const branches: Branch[] = rawWarehouses.map((w) =>
        mapOdooWarehouseToBranch(w, partnerCityByOdooId),
      );

      // Build internal locations map
      const internalLocationsById = new Map<string, InternalLocationInfo>();
      const internalLocationIds: number[] = [];
      for (const loc of rawLocations) {
        if (loc.usage && String(loc.usage) !== 'internal') continue;
        const idNum = asPositiveInt(loc.id);
        if (!idNum) continue;
        internalLocationIds.push(idNum);
        const whId = extractMany2OneId(loc.warehouse_id) || null;
        internalLocationsById.set(String(idNum), {
          id: String(idNum),
          warehouseId: whId,
          completeName: String(loc.complete_name || loc.name || idNum),
        });
      }

      // Build template & supplierinfo maps, then canonical variant-based Products
      const templatesById = new Map<string, Record<string, unknown>>();
      for (const tmpl of rawTemplates) {
        if (tmpl.id !== undefined) templatesById.set(String(tmpl.id), tmpl);
      }

      const supplierSchema = await this.resolveModelFields(
        client,
        'product.supplierinfo',
        ['id', 'partner_id', 'product_tmpl_id', 'delay', 'sequence'],
        ['product_id'],
        warnings,
        true,
      );
      const supplierByVariantId = new Map<string, SupplierInfoMatch>();
      const supplierByTemplateId = new Map<string, SupplierInfoMatch>();
      if (supplierSchema.available) {
        const rawSuppliers = await this.fetchAllPaginated(
          client,
          'product.supplierinfo',
          [],
          supplierSchema.fieldsToRead,
          { domainLabel: 'supplierInfo', order: 'sequence asc, id asc', truncatedDomains, warnings },
        );
        for (const sup of rawSuppliers) {
          const match: SupplierInfoMatch = {
            supplierName: extractMany2OneName(sup.partner_id, 'Odoo Vendor'),
            delayDays:
              typeof sup.delay === 'number' && sup.delay > 0 ? Math.round(sup.delay) : undefined,
          };
          const vId = extractMany2OneId(sup.product_id);
          const tId = extractMany2OneId(sup.product_tmpl_id);
          if (vId && !supplierByVariantId.has(vId)) {
            supplierByVariantId.set(vId, match);
          }
          if (tId && !supplierByTemplateId.has(tId)) {
            supplierByTemplateId.set(tId, match);
          }
        }
      }

      const products: Product[] = [];
      const productsByVariantId = new Map<string, Product>();
      const leadTimeByVariantId = new Map<string, number>();

      for (const variant of rawVariants) {
        const variantId = String(variant.id ?? '');
        if (!variantId) continue;
        const tmplId = extractMany2OneId(variant.product_tmpl_id);
        const template = tmplId ? templatesById.get(tmplId) : undefined;
        const supplier =
          supplierByVariantId.get(variantId) ??
          (tmplId ? supplierByTemplateId.get(tmplId) : undefined);

        const productDto = mapOdooVariantToProduct(variant, template, supplier, warnings);
        products.push(productDto);
        productsByVariantId.set(variantId, productDto);
        if (supplier?.delayDays) {
          leadTimeByVariantId.set(variantId, supplier.delayDays);
        }
      }

      // Stage 2: Sale order lines, Partners (+ child contacts), Quants, Orderpoints, Purchase orders
      const orderIds = rawOrders
        .map((o) => asPositiveInt(o.id))
        .filter((n): n is number => n !== null);
      const orderPartnerIds = Array.from(
        new Set(
          rawOrders
            .map((o) => asPositiveInt(extractMany2OneId(o.partner_id)))
            .filter((n): n is number => n !== null),
        ),
      );

      const [solSchema, partnerSchema, quantSchema, orderpointSchema, poSchema] = await Promise.all([
        this.resolveModelFields(
          client,
          'sale.order.line',
          ['id', 'order_id', 'product_id', 'name', 'product_uom_qty', 'price_unit', 'discount', 'price_subtotal'],
          ['display_type', 'product_uom', 'tax_id', 'price_tax', 'price_total', 'is_underpriced'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'res.partner',
          ['id', 'name', 'is_company', 'parent_id', 'type', 'city', 'email', 'phone', 'user_id', 'category_id', 'customer_rank'],
          ['user_ids', 'supplier_rank', 'mobile', 'total_invoiced', 'property_product_pricelist', 'property_payment_term_id', 'x_segment', 'x_branch_id', 'x_contact_name', 'x_consent_email', 'x_consent_sms', 'x_consent_whatsapp', 'x_retention_tier', 'x_purchase_frequency_days', 'x_last_purchase_date'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'stock.quant',
          ['id', 'product_id', 'location_id', 'warehouse_id', 'quantity', 'reserved_quantity'],
          ['x_lead_time_days', 'x_avg_daily_demand', 'x_safety_stock', 'x_eoq'],
          warnings,
          false,
        ),
        this.resolveModelFields(
          client,
          'stock.warehouse.orderpoint',
          ['id', 'product_id', 'warehouse_id', 'location_id', 'product_min_qty', 'product_max_qty'],
          [],
          warnings,
          true,
        ),
        this.resolveModelFields(
          client,
          'purchase.order',
          ['id', 'name', 'partner_id', 'state', 'date_order', 'date_planned', 'amount_total', 'order_line', 'user_id', 'picking_type_id'],
          ['warehouse_id', 'x_rationale'],
          warnings,
          true,
        ),
      ]);

      const warehousePartnerIdSet = new Set(warehousePartnerIds);
      const partnerDomain: unknown[] = partnerSchema.discovered?.has('user_ids')
        ? orderPartnerIds.length > 0
          ? ['|', ['customer_rank', '>', 0], '|', ['id', 'in', orderPartnerIds], '&', ['active', '=', true], ['user_ids', '=', false]]
          : ['|', ['customer_rank', '>', 0], '&', ['active', '=', true], ['user_ids', '=', false]]
        : orderPartnerIds.length > 0
          ? ['|', ['customer_rank', '>', 0], ['id', 'in', orderPartnerIds]]
          : [['customer_rank', '>', 0]];

      const [rawOrderLines, queriedPartners, rawQuants, rawOrderpoints, rawPos] = await Promise.all([
        orderIds.length > 0
          ? this.fetchByIdBatches(client, 'sale.order.line', 'order_id', orderIds, solSchema.fieldsToRead, {
              domainLabel: 'saleOrderLines',
              truncatedDomains,
              warnings,
            })
          : Promise.resolve([]),
        this.fetchAllPaginated(client, 'res.partner', partnerDomain, partnerSchema.fieldsToRead, {
          domainLabel: 'customers',
          order: 'id asc',
          truncatedDomains,
          warnings,
        }),
        internalLocationIds.length > 0
          ? this.fetchAllPaginated(
              client,
              'stock.quant',
              [['location_id', 'in', internalLocationIds]],
              quantSchema.fieldsToRead,
              { domainLabel: 'inventory', order: 'id asc', truncatedDomains, warnings },
            )
          : Promise.resolve([]),
        orderpointSchema.available
          ? this.fetchAllPaginated(
              client,
              'stock.warehouse.orderpoint',
              [],
              orderpointSchema.fieldsToRead,
              { domainLabel: 'orderpoints', order: 'id asc', truncatedDomains, warnings },
            )
          : Promise.resolve([]),
        poSchema.available
          ? this.fetchAllPaginated(client, 'purchase.order', [], poSchema.fieldsToRead, {
              domainLabel: 'purchaseOrders',
              order: 'date_order desc, id desc',
              truncatedDomains,
              warnings,
            })
          : Promise.resolve([]),
      ]);

      // Group sale.order.line by order_id and compute per-partner confirmed order stats
      const linesByOrderId = new Map<string, Array<Record<string, unknown>>>();
      for (const line of rawOrderLines) {
        const orderId = extractMany2OneId(line.order_id);
        if (!orderId) continue;
        const list = linesByOrderId.get(orderId) ?? [];
        list.push(line);
        linesByOrderId.set(orderId, list);
      }

      const partnerStatsById = new Map<string, PartnerOrderStats>();
      const quotations: Quotation[] = [];
      const salesOrders: SalesOrder[] = [];

      for (const order of rawOrders) {
        const state = String(order.state ?? 'draft');
        const orderId = String(order.id ?? '');
        const lines = linesByOrderId.get(orderId) ?? [];

        if (state === 'sale') {
          const partnerId = extractMany2OneId(order.partner_id);
          if (partnerId) {
            const stats = partnerStatsById.get(partnerId) ?? { orderCount: 0, confirmedTotal: 0 };
            stats.orderCount += 1;
            stats.confirmedTotal += Number(order.amount_total ?? 0) || 0;
            const d = typeof order.date_order === 'string' ? order.date_order.slice(0, 10) : '';
            if (d && (!stats.lastOrderDate || d > stats.lastOrderDate)) {
              stats.lastOrderDate = d;
            }
            partnerStatsById.set(partnerId, stats);
          }

          for (const line of lines) {
            const mappedSo = mapOdooSaleOrderLineToSalesOrder({
              order,
              line,
              productsByVariantId,
              warnings,
            });
            if (mappedSo) salesOrders.push(mappedSo);
          }
        } else if (['draft', 'sent', 'cancel'].includes(state)) {
          quotations.push(
            mapOdooSaleOrderToQuotation({
              order,
              lines,
              productsByVariantId,
              warnings,
            }),
          );
        }
      }

      // Exclude own Odoo company / warehouse depot records unless explicitly referenced on a sales order/quotation
      const ownCompanyPartnerNames = new Set(
        rawWarehouses
          .map((w) => extractMany2OneName(w.company_id, '').toLowerCase())
          .concat(['my company'])
          .filter(Boolean),
      );
      const orderPartnerIdSet = new Set(orderPartnerIds);
      const rawPartners = queriedPartners.filter((p) => {
        const pidNum = asPositiveInt(p.id);
        if (!pidNum) return false;
        if (orderPartnerIdSet.has(pidNum)) return true;
        if (warehousePartnerIdSet.has(pidNum)) return false;
        const pname = String(p.name ?? '').trim().toLowerCase();
        if (ownCompanyPartnerNames.has(pname)) return false;
        return true;
      });

      // Custom sales quotation fallback when standard quotations are absent
      let customQuoteAvailable = false;
      const customQuotePartnerIds: number[] = [];
      if (quotations.length === 0) {
        const cqSchema = await this.resolveModelFields(
          client,
          'custom.sales.quotation',
          ['id', 'name', 'partner_id', 'state'],
          ['amount_untaxed', 'amount_tax', 'amount_total', 'warehouse_id', 'company_id', 'user_id', 'note'],
          warnings,
          true,
        );
        customQuoteAvailable = cqSchema.available && (cqSchema.discovered?.size ?? 0) > 0;
        if (customQuoteAvailable) {
          const rawCustomQuotes = await this.fetchAllPaginated(
            client,
            'custom.sales.quotation',
            [],
            cqSchema.fieldsToRead,
            { domainLabel: 'customQuotations', order: 'id desc', truncatedDomains, warnings },
          );
          if (rawCustomQuotes.length > 0) {
            for (const cq of rawCustomQuotes) {
              const pNum = asPositiveInt(extractMany2OneId(cq.partner_id));
              if (pNum) customQuotePartnerIds.push(pNum);
            }
            const cqlSchema = await this.resolveModelFields(
              client,
              'custom.sales.quotation.line',
              ['id', 'product_id'],
              ['quotation_id', 'order_id', 'name', 'quantity', 'product_uom_qty', 'price_unit', 'discount', 'price_subtotal'],
              warnings,
              true,
            );
            const rawCqLines = cqlSchema.available
              ? await this.fetchAllPaginated(
                  client,
                  'custom.sales.quotation.line',
                  [],
                  cqlSchema.fieldsToRead,
                  { domainLabel: 'customQuotationLines', order: 'id asc', truncatedDomains, warnings },
                )
              : [];
            const linesByCqId = new Map<string, Array<Record<string, unknown>>>();
            for (const line of rawCqLines) {
              const parentId = extractMany2OneId(line.quotation_id ?? line.order_id);
              if (!parentId) continue;
              const arr = linesByCqId.get(parentId) ?? [];
              arr.push(line);
              linesByCqId.set(parentId, arr);
            }
            for (const cq of rawCustomQuotes) {
              const qId = String(cq.id ?? '');
              quotations.push(
                mapOdooCustomQuotationToDto({
                  quotation: cq,
                  lines: linesByCqId.get(qId) ?? [],
                  productsByVariantId,
                  warehouseIdByCompanyId,
                  warnings,
                }),
              );
            }
          }
        }
      }

      // Include any partners referenced by custom quotations if not already fetched
      const fetchedPartnerIdSet = new Set(rawPartners.map((p) => String(p.id)));
      const missingQuotePartnerIds = Array.from(new Set(customQuotePartnerIds)).filter(
        (idNum) => !fetchedPartnerIdSet.has(String(idNum)),
      );
      if (missingQuotePartnerIds.length > 0) {
        const extraPartners = await this.fetchByIdBatches(
          client,
          'res.partner',
          'id',
          missingQuotePartnerIds,
          partnerSchema.fieldsToRead,
          { domainLabel: 'customQuotationPartners', truncatedDomains, warnings },
        );
        for (const ep of extraPartners) {
          if (ep.id !== undefined && !fetchedPartnerIdSet.has(String(ep.id))) {
            rawPartners.push(ep);
            fetchedPartnerIdSet.add(String(ep.id));
          }
        }
      }

      // Resolve parent/child contacts for company partners
      const companyPartnerIds = rawPartners
        .filter((p) => p.is_company === true)
        .map((p) => asPositiveInt(p.id))
        .filter((n): n is number => n !== null);
      const primaryContactByParentId = new Map<string, string>();
      if (companyPartnerIds.length > 0) {
        const childContacts = await this.fetchByIdBatches(
          client,
          'res.partner',
          'parent_id',
          companyPartnerIds,
          ['id', 'name', 'parent_id', 'type'],
          { domainLabel: 'partnerContacts', truncatedDomains, warnings },
        );
        for (const c of childContacts) {
          const parentId = extractMany2OneId(c.parent_id);
          if (
            parentId &&
            !primaryContactByParentId.has(parentId) &&
            typeof c.name === 'string' &&
            c.name.trim()
          ) {
            primaryContactByParentId.set(parentId, c.name.trim());
          }
        }
      }

      const customers: Customer[] = rawPartners.map((partner) => {
        const pid = String(partner.id ?? '');
        return mapOdooPartnerToCustomer({
          raw: partner,
          primaryContactName: primaryContactByParentId.get(pid),
          orderStats: partnerStatsById.get(pid),
          warnings,
        });
      });

      // Hydrate purchase.order.line + stock.picking.type for warehouse ownership and incoming qty + goods receipts
      const purchaseOrders: PurchaseOrder[] = [];
      const goodsReceipts: GoodsReceiptRecord[] = [];
      const incomingByVariantWarehouse = new Map<string, number>();

      const ptSchemaGlobal = await this.resolveModelFields(
        client,
        'stock.picking.type',
        ['id', 'name', 'warehouse_id'],
        ['code', 'company_id'],
        warnings,
        true,
      );
      const warehouseIdByPickingTypeId = new Map<string, string>();
      const incomingPickingTypeIds: number[] = [];
      let hasPickingTypeCode = false;
      if (ptSchemaGlobal.available && (ptSchemaGlobal.discovered?.size ?? 0) > 0) {
        hasPickingTypeCode = Boolean(ptSchemaGlobal.discovered?.has('code'));
        const allPts = await this.fetchAllPaginated(
          client,
          'stock.picking.type',
          [],
          ptSchemaGlobal.fieldsToRead,
          { domainLabel: 'pickingTypes', order: 'id asc', truncatedDomains, warnings },
        );
        for (const pt of allPts) {
          const whId = extractMany2OneId(pt.warehouse_id);
          if (pt.id !== undefined && whId) {
            warehouseIdByPickingTypeId.set(String(pt.id), whId);
          }
          if (hasPickingTypeCode && String(pt.code ?? '') === 'incoming') {
            const ptIdNum = asPositiveInt(pt.id);
            if (ptIdNum) incomingPickingTypeIds.push(ptIdNum);
          }
        }
      }

      const pickingSchema = await this.resolveModelFields(
        client,
        'stock.picking',
        ['id', 'name', 'picking_type_id', 'state', 'location_id', 'location_dest_id'],
        ['origin', 'scheduled_date', 'date_done', 'company_id'],
        warnings,
        true,
      );
      if (pickingSchema.available && (pickingSchema.discovered?.size ?? 0) > 0) {
        let shouldQueryPickings = true;
        let pickingDomain: unknown[] = [];
        if (hasPickingTypeCode) {
          if (incomingPickingTypeIds.length > 0) {
            pickingDomain = [['picking_type_id', 'in', incomingPickingTypeIds]];
          } else {
            shouldQueryPickings = false;
            warnings.add(
              'No incoming stock.picking.type records (code = incoming) found in Odoo; goodsReceipts list is empty.',
            );
          }
        } else {
          warnings.add(
            'stock.picking.type.code is unavailable; stock.picking results may include non-receipt transfers.',
          );
        }

        const rawPickings = shouldQueryPickings
          ? await this.fetchAllPaginated(
              client,
              'stock.picking',
              pickingDomain,
              pickingSchema.fieldsToRead,
              { domainLabel: 'goodsReceipts', order: 'id desc', truncatedDomains, warnings },
            )
          : [];

        const movesByPickingId = new Map<string, Array<Record<string, unknown>>>();
        if (rawPickings.length > 0) {
          const pickingIds = rawPickings
            .map((p) => asPositiveInt(p.id))
            .filter((n): n is number => n !== null);
          if (pickingIds.length > 0) {
            try {
              const moveSchema = await this.resolveModelFields(
                client,
                'stock.move',
                ['id', 'picking_id', 'product_id', 'name', 'product_uom_qty', 'state'],
                ['quantity', 'quantity_done'],
                warnings,
                true,
              );
              if (moveSchema.available && (moveSchema.discovered?.size ?? 0) > 0) {
                const rawMoves = await this.fetchByIdBatches(
                  client,
                  'stock.move',
                  'picking_id',
                  pickingIds,
                  moveSchema.fieldsToRead,
                  { domainLabel: 'goodsReceiptMoves', order: 'id asc', truncatedDomains, warnings },
                );
                for (const mv of rawMoves) {
                  const pId = extractMany2OneId(mv.picking_id);
                  if (!pId) continue;
                  const bucket = movesByPickingId.get(pId) ?? [];
                  bucket.push(mv);
                  movesByPickingId.set(pId, bucket);
                }
              }
            } catch (moveErr) {
              if (moveErr instanceof OdooConnectionError && moveErr.code === 'ACCESS_DENIED') {
                warnings.add(
                  'Access denied reading stock.move lines; goods receipts mapped at header level without SKU/quantity detail.',
                );
              } else {
                throw moveErr;
              }
            }
          }
        }

        for (const picking of rawPickings) {
          const pickId = String(picking.id ?? '');
          goodsReceipts.push(
            mapOdooPickingToGoodsReceipt({
              picking,
              warehouseIdByPickingTypeId,
              warehouseIdByCompanyId,
              moves: movesByPickingId.get(pickId) ?? [],
              productsByVariantId,
            }),
          );
        }
      }

      if (poSchema.available && rawPos.length > 0) {
        const poIds = rawPos
          .map((po) => asPositiveInt(po.id))
          .filter((n): n is number => n !== null);

        const polSchema = await this.resolveModelFields(
          client,
          'purchase.order.line',
          ['id', 'order_id', 'product_id', 'name', 'product_qty', 'price_unit', 'price_subtotal', 'date_planned'],
          ['display_type', 'qty_received'],
          warnings,
          true,
        );

        const rawPoLines =
          polSchema.available && poIds.length > 0
            ? await this.fetchByIdBatches(
                client,
                'purchase.order.line',
                'order_id',
                poIds,
                polSchema.fieldsToRead,
                { domainLabel: 'purchaseOrderLines', truncatedDomains, warnings },
              )
            : [];

        const poById = new Map<string, Record<string, unknown>>();
        for (const po of rawPos) {
          if (po.id !== undefined) poById.set(String(po.id), po);
        }

        for (const line of rawPoLines) {
          const poId = extractMany2OneId(line.order_id);
          const po = poById.get(poId);
          if (!po) continue;
          const mappedPo = mapOdooPurchaseOrderLineToDto({
            po,
            line,
            warehouseIdByPickingTypeId,
            productsByVariantId,
            warnings,
          });
          if (mappedPo) {
            purchaseOrders.push(mappedPo);
            if (String(po.state ?? '') === 'purchase') {
              const variantId = extractMany2OneId(line.product_id);
              const pickingTypeId = extractMany2OneId(po.picking_type_id);
              const whId =
                (pickingTypeId ? warehouseIdByPickingTypeId.get(pickingTypeId) : undefined) ||
                extractMany2OneId(po.warehouse_id);
              if (variantId && whId) {
                const received = Number(line.qty_received ?? 0) || 0;
                const openQty = Math.max(0, Math.round(mappedPo.quantity - received));
                const k = `${variantId}::${whId}`;
                incomingByVariantWarehouse.set(
                  k,
                  (incomingByVariantWarehouse.get(k) ?? 0) + openQty,
                );
              }
            }
          }
        }
      }

      // Build orderpoint map (product_min_qty per variant + warehouse)
      const orderpointsByVariantWarehouse = new Map<string, number>();
      const maxStockByVariantWarehouse = new Map<string, number>();
      for (const op of rawOrderpoints) {
        const variantId = extractMany2OneId(op.product_id);
        const locId = extractMany2OneId(op.location_id);
        const whId =
          extractMany2OneId(op.warehouse_id) ||
          (locId ? internalLocationsById.get(locId)?.warehouseId || '' : '');
        if (variantId && whId && op.product_min_qty !== undefined) {
          const key = `${variantId}::${whId}`;
          const minQty = Number(op.product_min_qty) || 0;
          orderpointsByVariantWarehouse.set(
            key,
            Math.max(orderpointsByVariantWarehouse.get(key) ?? 0, minQty),
          );
          const maxQty = Number(op.product_max_qty);
          if (Number.isFinite(maxQty) && maxQty >= 0) {
            maxStockByVariantWarehouse.set(
              key,
              Math.max(maxStockByVariantWarehouse.get(key) ?? 0, maxQty),
            );
          }
        }
      }

      const inventory: InventoryItem[] = aggregateOdooQuantsToInventory({
        quants: rawQuants,
        internalLocationsById,
        productsByVariantId,
        orderpointsByVariantWarehouse,
        maxStockByVariantWarehouse,
        incomingByVariantWarehouse,
        leadTimeByVariantId,
        warnings,
      });

      // Stage 3: Optional / custom-module domains (Assets, Service Records, Replenishment, Knowledge)
      const assetModel = this.customModels.assetModel || 'maintenance.equipment';
      const isCustomAssetModel = Boolean(this.customModels.assetModel);
      const assetSchema = await this.resolveModelFields(
        client,
        assetModel,
        ['id', 'name', 'serial_no', 'assign_date', 'warranty_date', 'technician_user_id', 'location'],
        [
          'partner_id',
          'product_id',
          'x_customer_id',
          'x_branch_id',
          'x_asset_tag',
          'x_sku',
          'x_brand',
          'x_status',
          'x_monthly_page_volume',
          'x_compatible_consumable_skus',
        ],
        warnings,
        true,
      );

      let assets: Asset[] = [];
      const assetsById = new Map<string, Asset>();
      if (assetSchema.available) {
        const rawAssets = await this.fetchAllPaginated(
          client,
          assetModel,
          [],
          assetSchema.fieldsToRead,
          { domainLabel: 'assets', order: 'id asc', truncatedDomains, warnings },
        );
        assets = rawAssets.map((a) =>
          mapOdooEquipmentToAsset({
            raw: a,
            isCustomAssetModel,
            discoveredFields: assetSchema.discovered,
            productsByVariantId,
            warnings,
          }),
        );
        for (const a of assets) assetsById.set(a.id, a);
      }

      const serviceModel = this.customModels.serviceModel || 'maintenance.request';
      const isCustomServiceModel = Boolean(this.customModels.serviceModel);
      // NEVER request partner_id on standard maintenance.request; only probe/request if custom model or confirmed via fields_get
      const serviceSchema = await this.resolveModelFields(
        client,
        serviceModel,
        ['id', 'name', 'equipment_id', 'request_date', 'schedule_date', 'stage_id', 'user_id', 'description'],
        [
          ...(isCustomServiceModel ? ['partner_id'] : []),
          'x_customer_id',
          'x_serial_no',
          'x_parts_replaced',
          'x_labor_cost',
          'x_service_cost',
          'x_warranty_claim_status',
        ],
        warnings,
        true,
      );

      let serviceRecords: ServiceRecord[] = [];
      if (serviceSchema.available) {
        const rawServices = await this.fetchAllPaginated(
          client,
          serviceModel,
          [],
          serviceSchema.fieldsToRead,
          { domainLabel: 'serviceRecords', order: 'request_date desc, id desc', truncatedDomains, warnings },
        );
        serviceRecords = rawServices.map((s) =>
          mapOdooServiceToRecord({
            raw: s,
            assetsById,
            discoveredFields: serviceSchema.discovered,
            warnings,
          }),
        );
      }

      let ictAvailable = false;
      if (!serviceSchema.available && !this.customModels.serviceModel) {
        const ictSchema = await this.resolveModelFields(
          client,
          'ict.helpdesk.ticket',
          ['id', 'name', 'state'],
          [
            'ticket_no',
            'serial_number',
            'product_model',
            'product_type',
            'product_version',
            'product_description',
            'service_type',
            'vendor',
            'issue_summary',
            'problem',
            'escalation_state',
            'priority',
            'ict_priority',
            'customer_name',
            'end_user',
            'customer_company_name',
            'company_name',
            'customer_account',
            'contract_id',
            'contract_number',
            'csi_number',
            'contract_start_date',
            'contract_end_date',
            'employee_id',
            'assigned_resource',
            'created_date',
            'create_date',
            'updated_date',
            'closed_date',
            'description',
            'company_id',
          ],
          warnings,
          true,
        );
        ictAvailable = ictSchema.available && (ictSchema.discovered?.size ?? 0) > 0;
        if (ictAvailable) {
          const rawTickets = await this.fetchAllPaginated(
            client,
            'ict.helpdesk.ticket',
            [],
            ictSchema.fieldsToRead,
            { domainLabel: 'ictHelpdeskTickets', order: 'id desc', truncatedDomains, warnings },
          );
          for (const ticket of rawTickets) {
            const mapped = mapOdooIctTicketToServiceAndAsset({
              raw: ticket,
              warehouseIdByCompanyId,
            });
            serviceRecords.push(mapped.serviceRecord);
            if (mapped.asset && !assetsById.has(mapped.asset.id)) {
              assets.push(mapped.asset);
              assetsById.set(mapped.asset.id, mapped.asset);
            }
          }
        }
      }

      let replenishmentOpportunities: ReplenishmentOpportunity[] = [];
      if (this.customModels.replenishmentModel) {
        const repSchema = await this.resolveModelFields(
          client,
          this.customModels.replenishmentModel,
          ['id'],
          [
            'customer_id',
            'partner_id',
            'customerId',
            'consumable_sku',
            'consumableSku',
            'sku',
            'consumable_name',
            'consumableName',
            'installed_model',
            'installedModel',
            'expected_date',
            'expectedDate',
            'recommended_qty',
            'recommendedQty',
            'confidence_pct',
            'confidencePct',
            'estimated_value',
            'estimatedValue',
            'status',
            'state',
            'user_id',
          ],
          warnings,
          true,
        );
        if (repSchema.available) {
          const rawReps = await this.fetchAllPaginated(
            client,
            this.customModels.replenishmentModel,
            [],
            repSchema.fieldsToRead,
            { domainLabel: 'replenishmentOpportunities', order: 'id asc', truncatedDomains, warnings },
          );
          replenishmentOpportunities = rawReps
            .map((r) => mapOdooCustomReplenishment(r, warnings))
            .filter((r): r is ReplenishmentOpportunity => r !== null);
        }
      } else {
        warnings.add('Replenishment opportunities custom Odoo model is not configured; returning empty Odoo list.');
      }

      let knowledgeDocs: KnowledgeDoc[] = PLATFORM_KNOWLEDGE_DOCS.map((k) => ({ ...k }));
      if (this.customModels.knowledgeModel) {
        const kbSchema = await this.resolveModelFields(
          client,
          this.customModels.knowledgeModel,
          ['id', 'name'],
          ['body', 'content_text', 'description', 'category', 'x_category'],
          warnings,
          true,
        );
        if (kbSchema.available) {
          const rawKb = await this.fetchAllPaginated(
            client,
            this.customModels.knowledgeModel,
            [],
            kbSchema.fieldsToRead,
            { domainLabel: 'knowledgeDocs', order: 'id asc', truncatedDomains, warnings },
          );
          if (rawKb.length > 0) {
            knowledgeDocs = rawKb.map(mapOdooKnowledgeDoc);
          }
        }
      }

      const classifyReadiness = (
        domain: string,
        model: string,
        count: number,
        available: boolean,
        sparseThreshold = 3,
      ): DomainReadinessEntry => {
        if (!available) {
          return {
            domain,
            model,
            status: 'missing-model',
            recordCount: 0,
            detail: `${model} is not installed or accessible for the Odoo integration account.`,
          };
        }
        if (count === 0) {
          return {
            domain,
            model,
            status: 'empty',
            recordCount: 0,
            detail: `No ${model} records are currently visible in Odoo.`,
          };
        }
        if (count < sparseThreshold) {
          return {
            domain,
            model,
            status: 'sparse',
            recordCount: count,
            detail: `Only ${count} ${model} record(s) found; historical trends may be limited.`,
          };
        }
        return {
          domain,
          model,
          status: 'ready',
          recordCount: count,
          detail: `${count} ${model} record(s) retrieved read-only.`,
        };
      };

      const dataReadiness: DomainReadinessEntry[] = [
        classifyReadiness('products', 'product.product', products.length, prodSchema.available, 5),
        classifyReadiness('customers', 'res.partner', customers.length, partnerSchema.available, 3),
        classifyReadiness('salesOrders', 'sale.order', salesOrders.length, soSchema.available, 2),
        classifyReadiness(
          'quotations',
          customQuoteAvailable ? 'custom.sales.quotation + sale.order' : 'sale.order',
          quotations.length,
          soSchema.available || customQuoteAvailable,
          1,
        ),
        classifyReadiness('inventory', 'stock.quant', inventory.length, quantSchema.available, 5),
        classifyReadiness('purchaseOrders', 'purchase.order', purchaseOrders.length, poSchema.available, 1),
        classifyReadiness('goodsReceipts', 'stock.picking', goodsReceipts.length, pickingSchema.available, 1),
        classifyReadiness('assets', assetModel, assets.length, assetSchema.available, 1),
        classifyReadiness(
          'serviceRecords',
          ictAvailable ? 'ict.helpdesk.ticket' : serviceModel,
          serviceRecords.length,
          serviceSchema.available || ictAvailable,
          1,
        ),
      ];

      const retrievedAt = new Date().toISOString();
      this.lastRetrievalAt = retrievedAt;
      this.lastErrorCode = null;
      this.lastErrorSummary = null;
      this.lastHealthCheck = {
        ...health,
        latencyMs: Date.now() - startMs,
      };

      const liveIntg = buildLiveOdooIntegrationRecord(true, retrievedAt);
      liveIntg.recordsSynced =
        products.length +
        inventory.length +
        customers.length +
        quotations.length +
        salesOrders.length +
        purchaseOrders.length +
        goodsReceipts.length +
        assets.length +
        serviceRecords.length +
        replenishmentOpportunities.length;

      const truncatedList = Array.from(truncatedDomains);
      const partialDataset = truncatedList.length > 0;
      const warningsList = Array.from(warnings);
      this.lastPartialDataset = partialDataset;
      this.lastTruncatedDomains = truncatedList;
      this.lastMappingWarnings = warningsList;
      this.lastDataReadiness = dataReadiness;

      return {
        provenance: {
          ...LIVE_ODOO_BASE_PROVENANCE,
          retrievedAt,
          mappingWarnings: warningsList,
          dataReadiness,
          ...(partialDataset ? { partialDataset: true, truncatedDomains: truncatedList } : {}),
        },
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
        goodsReceipts,
        knowledgeDocs,
        integrations: [liveIntg],
      };
    } catch (err) {
      this.lastErrorCode =
        err instanceof OdooConnectionError
          ? err.code
          : err instanceof OdooConfigError
            ? 'CONFIG_MISSING'
            : 'UNAVAILABLE';
      this.lastErrorSummary = this.sanitize(
        err instanceof Error ? err.message : 'Odoo 18 retrieval failed.',
      );
      if (err instanceof OdooConnectionError || err instanceof OdooConfigError) {
        throw err;
      }
      throw new OdooConnectionError('UNAVAILABLE', this.lastErrorSummary, false, 503);
    }
  }
}

const sharedOdooDataSources = new Map<string, Odoo18DomainDataSource>();

function buildEnvCacheKey(env: NodeJS.ProcessEnv): string {
  return JSON.stringify([
    env.NODE_ENV || '',
    env.AMU_DATA_SOURCE_MODE || '',
    env.ODOO_BASE_URL || '',
    env.ODOO_DB || '',
    env.ODOO_USERNAME || '',
    env.ODOO_API_KEY || '',
    env.ODOO_PASSWORD || '',
    env.ODOO_AUTH_METHOD || '',
    env.ODOO_TIMEOUT_MS || '',
    env.ODOO_MAX_RETRIES || '',
    env.ODOO_PAGE_SIZE || '',
    env.ODOO_MAX_RECORDS_PER_MODEL || '',
    env.ODOO_ALLOW_INSECURE_HTTP || '',
    env.ODOO_ALLOWED_HOSTS || '',
    env.ODOO_MODEL_ASSET || '',
    env.ODOO_MODEL_SERVICE || '',
    env.ODOO_MODEL_REPLENISHMENT || '',
    env.ODOO_MODEL_KNOWLEDGE || '',
  ]);
}

export function resetSharedOdooDataSourcesForTests(): void {
  sharedOdooDataSources.clear();
}

export function createConfiguredDomainDataSource(
  syntheticSource: DomainDataSource,
  env: NodeJS.ProcessEnv = process.env,
): DomainDataSource {
  const mode = resolveDataSourceMode(env);
  if (mode === 'odoo-readonly') {
    const key = buildEnvCacheKey(env);
    let existing = sharedOdooDataSources.get(key);
    if (!existing) {
      existing = new Odoo18DomainDataSource({ env });
      sharedOdooDataSources.set(key, existing);
    }
    return existing;
  }
  return syntheticSource;
}

export async function buildIntegrationDiagnostics(
  dataSource: DomainDataSource,
  options: { probe?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<IntegrationDiagnosticsResponse> {
  if (dataSource instanceof Odoo18DomainDataSource) {
    return dataSource.checkDiagnostics(Boolean(options.probe));
  }

  const env = options.env ?? process.env;
  const inspection = inspectOdooConfig(env);
  const registry = getOdooMappingRegistry(inspection.customModels);
  const statusEval = evaluateMappingRegistryStatus(registry, {});

  return {
    mode: inspection.mode,
    configPresent: inspection.configPresent,
    missingEnvVars: inspection.missingEnvVars,
    authMethod: inspection.authMethod,
    connectionStatus: inspection.mode === 'synthetic-demo' ? 'standby-synthetic' : 'not-configured',
    authenticationStatus: 'not-attempted',
    lastSuccessfulHealthCheckAt: null,
    lastRetrievalAt: null,
    latencyMs: null,
    serverVersion: null,
    errorCode: null,
    errorSummary:
      inspection.validationErrors.length > 0 ? inspection.validationErrors.join(' ') : null,
    warnings: inspection.warnings.length > 0 ? inspection.warnings : undefined,
    readOnlyEnforced: true,
    dataSourceLabel:
      inspection.mode === 'synthetic-demo'
        ? 'Synthetic Demonstration Data (Non-Live)'
        : 'Odoo 18 Read-Only (Not Configured)',
    ...statusEval,
  };
}
