import type {
  Asset,
  AuthContext,
  Branch,
  Customer,
  DataProvenance,
  IntegrationDiagnosticsResponse,
  InventoryItem,
  Product,
  PurchaseOrder,
  Quotation,
  SalesOrder,
  ServiceRecord,
} from '../types/enterprise.ts';
import type { DomainDataSource, DomainDataset } from './domainDataSource.ts';
import {
  OdooConnectionError,
  OdooJsonRpcClient,
  type OdooHealthCheckResult,
  type OdooReadOnlyClient,
} from './odooClient.ts';
import {
  inspectOdooConfig,
  loadValidatedOdooConfig,
  OdooConfigError,
  resolveDataSourceMode,
  sanitizeOdooErrorText,
  type OdooCustomModelOverrides,
} from './odooConfig.ts';
import {
  buildLiveOdooIntegrationRecord,
  evaluateMappingRegistryStatus,
  getOdooMappingRegistry,
  mapOdooEquipmentToAsset,
  mapOdooPartnerToCustomer,
  mapOdooProductToDto,
  mapOdooPurchaseOrderToDto,
  mapOdooQuantToInventory,
  mapOdooSaleOrderToQuotation,
  mapOdooSaleOrderToSalesOrder,
  mapOdooServiceToRecord,
  mapOdooWarehouseToBranch,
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
  if (!(err instanceof OdooConnectionError) || err.code !== 'RPC_ERROR') return false;
  return /model .* does not exist|unknown model|object .* doesn't exist|keyerror|access error|not allowed to access/i.test(
    err.message,
  );
}

export class Odoo18DomainDataSource implements DomainDataSource {
  readonly sourceId = 'amu-odoo18-readonly-v1';
  readonly provenance: DataProvenance = LIVE_ODOO_BASE_PROVENANCE;

  private readonly env: NodeJS.ProcessEnv;
  private readonly clientFactory: () => OdooReadOnlyClient;
  private readonly customModels: OdooCustomModelOverrides;

  private lastHealthCheck: OdooHealthCheckResult | null = null;
  private lastRetrievalAt: string | null = null;
  private lastErrorSummary: string | null = null;
  private discoveredFieldsByModel: Record<string, Set<string> | null> = {};

  constructor(options: {
    env?: NodeJS.ProcessEnv;
    clientOverride?: OdooReadOnlyClient;
    fetchImpl?: typeof fetch;
  } = {}) {
    this.env = options.env ?? process.env;
    const inspection = inspectOdooConfig(this.env);
    this.customModels = inspection.customModels;

    if (options.clientOverride) {
      const override = options.clientOverride;
      this.clientFactory = () => override;
    } else {
      let cachedClient: OdooReadOnlyClient | null = null;
      this.clientFactory = () => {
        if (!cachedClient) {
          const cfg = loadValidatedOdooConfig(this.env);
          cachedClient = new OdooJsonRpcClient(cfg, options.fetchImpl ?? fetch);
        }
        return cachedClient;
      };
    }
  }

  private async probeFieldsSafely(
    client: OdooReadOnlyClient,
    model: string,
    warnings: Set<string>,
  ): Promise<boolean> {
    if (model === 'UNCONFIRMED_CUSTOM_MODEL' || model === 'app_native_or_knowledge.article') {
      return false;
    }
    try {
      const fieldMeta = await client.fieldsGet(model, ['type', 'string', 'required']);
      this.discoveredFieldsByModel[model] = new Set(Object.keys(fieldMeta));
      return true;
    } catch (err) {
      if (isMissingModelRpcError(err)) {
        this.discoveredFieldsByModel[model] = null;
        warnings.add(`Odoo model '${model}' is unavailable or inaccessible to integration user.`);
        return false;
      }
      throw err;
    }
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
        lastSuccessfulHealthCheckAt: this.lastHealthCheck?.ok ? this.lastHealthCheck.checkedAt : null,
        lastRetrievalAt: this.lastRetrievalAt,
        latencyMs: null,
        serverVersion: null,
        errorSummary:
          inspection.validationErrors[0] ||
          `Missing Odoo configuration: ${inspection.missingEnvVars.join(', ')}`,
        readOnlyEnforced: true,
        ...statusEval,
      };
    }

    if (runLiveProbe) {
      try {
        const client = this.clientFactory();
        const health = await client.checkHealth();
        this.lastHealthCheck = health;
        this.lastErrorSummary = health.errorSummary;

        if (health.ok) {
          const probeWarnings = new Set<string>();
          for (const spec of registry) {
            await this.probeFieldsSafely(client, spec.odooModel, probeWarnings);
          }
        }
      } catch (err) {
        this.lastErrorSummary = sanitizeOdooErrorText(
          err instanceof Error ? err.message : 'Odoo diagnostic check failed.',
        );
        this.lastHealthCheck = {
          ok: false,
          latencyMs: null,
          authenticated: false,
          serverVersion: null,
          authMethod:
            inspection.authMethod === 'jsonrpc-password' ? 'jsonrpc-password' : 'jsonrpc-apikey',
          errorCode: err instanceof OdooConnectionError ? err.code : 'UNAVAILABLE',
          errorSummary: this.lastErrorSummary,
          checkedAt: new Date().toISOString(),
        };
      }
    }

    const statusEval = evaluateMappingRegistryStatus(registry, this.discoveredFieldsByModel);
    const h = this.lastHealthCheck;
    let connectionStatus: IntegrationDiagnosticsResponse['connectionStatus'] = 'unavailable';
    if (!h) {
      connectionStatus = 'not-configured';
    } else if (h.ok) {
      connectionStatus = 'connected';
    } else if (h.errorCode === 'AUTH_FAILED') {
      connectionStatus = 'auth-failed';
    } else {
      connectionStatus = 'unavailable';
    }

    return {
      mode: 'odoo-readonly',
      configPresent: true,
      missingEnvVars: [],
      authMethod: inspection.authMethod,
      connectionStatus,
      authenticationStatus: h ? (h.authenticated ? 'authenticated' : 'failed') : 'not-attempted',
      lastSuccessfulHealthCheckAt: h?.ok ? h.checkedAt : null,
      lastRetrievalAt: this.lastRetrievalAt,
      latencyMs: h?.latencyMs ?? null,
      serverVersion: h?.serverVersion ?? null,
      errorSummary: h?.ok ? null : (h?.errorSummary ?? this.lastErrorSummary),
      readOnlyEnforced: true,
      ...statusEval,
    };
  }

  async loadDomainDataset(_authContext: AuthContext): Promise<DomainDataset> {
    const startMs = Date.now();
    const warnings = new Set<string>();

    let client: OdooReadOnlyClient;
    try {
      client = this.clientFactory();
    } catch (err) {
      const msg = sanitizeOdooErrorText(
        err instanceof Error ? err.message : 'Odoo 18 configuration invalid.',
      );
      this.lastErrorSummary = msg;
      throw err;
    }

    try {
      // 1. Verify connectivity & authentication explicitly; never fall back to synthetic data
      const health = await client.checkHealth();
      this.lastHealthCheck = health;
      if (!health.ok) {
        this.lastErrorSummary = health.errorSummary;
        throw new OdooConnectionError(
          health.errorCode ?? 'UNAVAILABLE',
          health.errorSummary || 'Live Odoo 18 connection check failed.',
          false,
          health.errorCode === 'AUTH_FAILED' ? 502 : 503,
        );
      }

      // 2. Read core models (branches, products, inventory, customers, quotations/orders)
      const rawWarehouses = await client.searchRead<Record<string, unknown>>(
        'stock.warehouse',
        [],
        ['id', 'name', 'code', 'partner_id'],
        { limit: 100 },
      );
      const branches: Branch[] = rawWarehouses.map(mapOdooWarehouseToBranch);
      const defaultBranchId = branches[0]?.id || 'odoo_wh_default';

      const rawProducts = await client.searchRead<Record<string, unknown>>(
        'product.template',
        [['active', '=', true]],
        ['id', 'default_code', 'name', 'categ_id', 'list_price', 'standard_price', 'description_sale', 'active'],
        { limit: 300 },
      );
      const products: Product[] = rawProducts.map((p) => mapOdooProductToDto(p, warnings));
      const productsByOdooId = new Map(products.map((p) => [p.id, p]));

      const rawQuants = await client.searchRead<Record<string, unknown>>(
        'stock.quant',
        [],
        ['id', 'product_id', 'location_id', 'warehouse_id', 'quantity', 'reserved_quantity'],
        { limit: 400 },
      );
      const inventory: InventoryItem[] = rawQuants.map((q) =>
        mapOdooQuantToInventory(q, productsByOdooId, defaultBranchId),
      );

      const rawPartners = await client.searchRead<Record<string, unknown>>(
        'res.partner',
        [['customer_rank', '>', 0]],
        ['id', 'name', 'city', 'email', 'phone', 'user_id', 'category_id'],
        { limit: 300 },
      );
      const customers: Customer[] = rawPartners.map((c) =>
        mapOdooPartnerToCustomer(c, defaultBranchId, warnings),
      );

      const rawOrders = await client.searchRead<Record<string, unknown>>(
        'sale.order',
        [],
        ['id', 'name', 'partner_id', 'state', 'amount_untaxed', 'amount_tax', 'amount_total', 'date_order', 'warehouse_id', 'payment_term_id', 'user_id', 'note'],
        { limit: 300 },
      );
      const quotations: Quotation[] = rawOrders
        .filter((o) => ['draft', 'sent', 'cancel'].includes(String(o.state ?? 'draft')))
        .map((o) => mapOdooSaleOrderToQuotation(o, defaultBranchId));
      const salesOrders: SalesOrder[] = rawOrders
        .filter((o) => ['sale', 'done'].includes(String(o.state ?? '')))
        .map((o) => mapOdooSaleOrderToSalesOrder(o, defaultBranchId));

      // 3. Optional / custom-module domains: surface explicit warnings if missing
      let purchaseOrders: PurchaseOrder[] = [];
      try {
        const rawPos = await client.searchRead<Record<string, unknown>>(
          'purchase.order',
          [],
          ['id', 'name', 'partner_id', 'state', 'date_planned', 'amount_total', 'user_id'],
          { limit: 200 },
        );
        purchaseOrders = rawPos.map((po) => mapOdooPurchaseOrderToDto(po, defaultBranchId));
      } catch (err) {
        if (isMissingModelRpcError(err)) {
          this.discoveredFieldsByModel['purchase.order'] = null;
          warnings.add("Optional model 'purchase.order' not available in Odoo 18.");
        } else {
          throw err;
        }
      }

      const assetModel = this.customModels.assetModel || 'maintenance.equipment';
      let assets: Asset[] = [];
      try {
        const rawAssets = await client.searchRead<Record<string, unknown>>(
          assetModel,
          [],
          ['id', 'name', 'serial_no', 'partner_id', 'assign_date', 'warranty_date', 'technician_user_id', 'location'],
          { limit: 200 },
        );
        assets = rawAssets.map((a) => mapOdooEquipmentToAsset(a, defaultBranchId));
      } catch (err) {
        if (isMissingModelRpcError(err)) {
          this.discoveredFieldsByModel[assetModel] = null;
          warnings.add(`Asset model '${assetModel}' is missing or unconfirmed in AMU Odoo 18.`);
        } else {
          throw err;
        }
      }

      const serviceModel = this.customModels.serviceModel || 'maintenance.request';
      let serviceRecords: ServiceRecord[] = [];
      try {
        const rawServices = await client.searchRead<Record<string, unknown>>(
          serviceModel,
          [],
          ['id', 'name', 'equipment_id', 'partner_id', 'request_date', 'schedule_date', 'stage_id', 'user_id', 'description'],
          { limit: 200 },
        );
        serviceRecords = rawServices.map(mapOdooServiceToRecord);
      } catch (err) {
        if (isMissingModelRpcError(err)) {
          this.discoveredFieldsByModel[serviceModel] = null;
          warnings.add(`Service model '${serviceModel}' is missing or unconfirmed in AMU Odoo 18.`);
        } else {
          throw err;
        }
      }

      if (!this.customModels.replenishmentModel) {
        warnings.add('Replenishment opportunities custom Odoo model is not configured; returning empty Odoo list.');
      }

      const retrievedAt = new Date().toISOString();
      this.lastRetrievalAt = retrievedAt;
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
        assets.length +
        serviceRecords.length;

      return {
        provenance: {
          ...LIVE_ODOO_BASE_PROVENANCE,
          retrievedAt,
          mappingWarnings: Array.from(warnings),
        },
        branches,
        products,
        inventory,
        purchaseOrders,
        customers,
        quotations,
        salesOrders,
        replenishmentOpportunities: [],
        assets,
        serviceRecords,
        knowledgeDocs: [],
        integrations: [liveIntg],
      };
    } catch (err) {
      this.lastErrorSummary = sanitizeOdooErrorText(
        err instanceof Error ? err.message : 'Odoo 18 retrieval failed.',
      );
      if (err instanceof OdooConnectionError || err instanceof OdooConfigError) {
        throw err;
      }
      throw new OdooConnectionError('UNAVAILABLE', this.lastErrorSummary, false, 503);
    }
  }
}

export function createConfiguredDomainDataSource(
  syntheticSource: DomainDataSource,
  env: NodeJS.ProcessEnv = process.env,
): DomainDataSource {
  const mode = resolveDataSourceMode(env);
  if (mode === 'odoo-readonly') {
    return new Odoo18DomainDataSource({ env });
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
    errorSummary:
      inspection.validationErrors.length > 0 ? inspection.validationErrors.join(' ') : null,
    readOnlyEnforced: true,
    ...statusEval,
  };
}
