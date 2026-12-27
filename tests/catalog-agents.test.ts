import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ALL_AGENT_KEYS, EnterpriseRole, ROLE_PERMISSIONS, type AuthContext } from '../src/types/enterprise.ts';
import { SPECIALISTS, defaultProfiles } from '../src/lib/agents.ts';
import type { AuthRequest } from '../src/server/authMiddleware.ts';
import { defaultDomainDataSource } from '../src/server/domainDataSource.ts';
import type { AiInteractionClient } from '../src/server/aiGateway.ts';

process.env.AMU_SKIP_SERVER_LISTEN = '1';
process.env.AMU_WORKSPACE_DIR = mkdtempSync(join(tmpdir(), 'amu-tests-'));
process.env.AMU_SERVER_DATA_DIR = process.env.AMU_WORKSPACE_DIR;
const { registerAuthAndWorkspaceRoutes, registerSecuredApiRoutes } = await import('../server.ts');

test('Branch catalogue, inventory and named specialists', async t => {
  const ctx: AuthContext = {uid:'test',email:'user@example.test',displayName:'Test',emailVerified:true,
    role:EnterpriseRole.SYSTEM_ADMIN,active:true,allowAllBranches:true,branchId:'branch_addis_hq',
    allowedBranchIds:[],allowedAgents:[...ALL_AGENT_KEYS],permissions:{...ROLE_PERMISSIONS[EnterpriseRole.SYSTEM_ADMIN]}};
  const app = express();
  app.use(express.json());
  const authMiddleware: express.RequestHandler = (req: AuthRequest, _res, next) => {req.authContext = ctx; next();};
  const calls: Record<string, unknown>[] = [];
  const aiClientOverride: AiInteractionClient = {interactions: {async create(input) {
    calls.push(input);
    if (typeof input.input === 'string' && input.input.includes('blocked tool')) {
      return { steps: [{type:'function_call',name:'propose_quotation_draft',id:'bad',arguments:{}}] };
    }
    return {output_text:'OK'};
  }}};
  const options = {authMiddleware, dataSource:defaultDomainDataSource, aiClientOverride};
  registerAuthAndWorkspaceRoutes(app, options);
  registerSecuredApiRoutes(app, options);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {server.close();});
  await new Promise<void>(resolve => server.once('listening',resolve));
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const request = (path:string, body?:unknown, method=body ? 'POST' : 'GET') =>
    fetch(root + '/api/' + path, {method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)});
  const product = {name:'Atlas Office Printer', sku:'amu-X7', sellingPrice:100, costPrice:80,
    category:'Office Printer', quantity:11, warrantyMonths:24, branchId:ctx.branchId};
  const post = (fields = {}) => request('catalog/products',{...product,...fields});
  assert.equal((await post({quantity:-1})).status,400);
  assert.equal((await post({warrantyMonths:-1})).status,400);
  assert.equal((await post()).status,201);
  assert.equal((await post({sku:'AMU-X7'})).status,409);
  const stock = await (await request('analytics/demand-inventory')).json();
  assert.equal(stock.inventoryPositions.find((i:any)=>i.sku==='AMU-X7').availableQty,11);
  const payload = await (await request('workspace')).json();
  const workspace = payload.workspace ?? payload;
  assert.equal(workspace.products.find((i:any)=>i.sku==='AMU-X7').warrantyMonths,24);
  assert.equal(workspace.inventory.find((i:any)=>i.sku==='AMU-X7').warrantyMonths,24);
  ctx.allowAllBranches=false;
  ctx.allowedBranchIds=['branch_adama'];
  assert.equal((await post({sku:'NEW'})).status,403);
  const other = await (await request('analytics/demand-inventory')).json();
  assert.ok(!other.inventoryPositions.some((i:any)=>i.sku==='AMU-X7'));
  ctx.allowAllBranches=true;
  ctx.permissions.manageInventory=false;
  assert.equal((await post({sku:'NEW'})).status,403);

  const configure = (enabled:boolean) => request('agents/inventory',{name:'Ruth',enabled},'PUT');
  assert.equal((await configure(true)).status,200);
  assert.equal((await (await request('agents')).json()).find((p:any)=>p.key==='inventory').name,'Ruth');
  const chat = (agent:string, prompt:string) => request('ai/chat',{agent,prompt});
  assert.equal((await chat('invalid','hello')).status,400);
  assert.match((await (await chat('sales','Check stock levels')).json()).reply,/Ruth/);
  assert.equal(calls.length,0);
  const denied = await (await chat('inventory','blocked tool')).json();
  assert.deepEqual(denied.pendingProposals,[]);
  assert.deepEqual(denied.toolCalls,[]);
  assert.match(JSON.stringify(calls.at(-1)?.input), /Outside your assigned responsibilities/);
  for (const profile of defaultProfiles) {
    const spec = SPECIALISTS[profile.key];
    calls.length=0;
    const result = await chat(profile.key,spec.example);
    assert.equal(result.status,200);
    assert.equal(calls.length,1,profile.key);
    assert.deepEqual(((calls[0].tools ?? []) as {name:string}[]).map(a=>a.name).sort(),[...spec.tools].sort());
  }
  assert.equal((await request('agents/inventory',{name:'Ruth',enabled:true,disabledTools:['search_products']},'PUT')).status,400);
  assert.equal((await request('agents/inventory',{name:'Ruth',enabled:true,disabledTools:['get_product_demand_forecast']},'PUT')).status,200);
  calls.length = 0;
  await chat('inventory','Review stock levels');
  assert.ok(!JSON.stringify(calls[0].tools).includes('get_product_demand_forecast'));
  await configure(false);
  assert.equal((await chat('inventory','stock')).status,403);
  ctx.permissions.manageUsersAndIntegrations=false;
  assert.equal((await configure(true)).status,403);
  ctx.allowedAgents=['sales'];
  assert.equal((await chat('product','compare printers')).status,403);
});

test('Product form, warranty list and editable agent directory render', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup: render } = await import('react-dom/server');
  const { AddProductForm } = await import('../src/components/AddProductForm.tsx');
  const { InventoryWarranties } = await import('../src/components/InventoryWarranties.tsx');
  const { AgentDirectory } = await import('../src/components/AgentSettings.tsx');
  const form = render(createElement(AddProductForm, {
    branches: [], branch: '', currency:'USD', canSeeCost: false, onCancel: () => {}, onSaved: async () => {},
  }));
  assert.match(form, /Opening stock/);
  assert.match(form, /Warranty/);
  assert.doesNotMatch(form, /costPrice/);
  const data = { products: [], branches: [], assets: [], inventory: [
    {id:'stock',sku:'LP-900',productId:'printer',branchId:'HQ',warrantyMonths:24}
  ] } as unknown as import('../src/services/enterpriseData.ts').WorkspaceDataset;
  const warranty = render(createElement(InventoryWarranties, {data,branch:'HQ'}));
  assert.match(warranty,/24 months/);
  assert.match(warranty,/LP-900/);
  const props = {agents:defaultProfiles.map(p => ({...p,assigned:true})), agentError:'', onUpdate: () => {}};
  const directory = render(createElement(AgentDirectory, {...props,canEdit:true}));
  for (const p of defaultProfiles) assert.ok(directory.includes(p.name));
  assert.equal(directory.match(/Edit agent/g)?.length,6);
  assert.doesNotMatch(render(createElement(AgentDirectory, {...props,canEdit:false})), /Edit agent/);
});
