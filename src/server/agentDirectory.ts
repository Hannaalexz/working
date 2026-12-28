import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Express, RequestHandler } from 'express';
import { defaultProfiles, formatAgentIntro, SPECIALISTS, isAgentKey, type AgentProfile } from '../lib/agents.ts';
import type { AgentKey, AuthContext } from '../types/enterprise.ts';
import type { AuthRequest } from './authMiddleware.ts';
import { workspaceDirectory, writeRecord } from './localCatalog.ts';

const LEGACY_DEFAULT_NAMES: Record<AgentKey, string[]> = {
  sales: ['Selam', 'Ziggy', 'Buna'],
  product: ['Dawit', 'Pixel', 'Fidel'],
  customer: ['Hana', 'Sunny'],
  inventory: ['Abel', 'Stash', 'Mesob'],
  assets: ['Sara', 'Sparky', 'Walia'],
  executive: ['Yonas', 'Nova'],
};

const location = () => join(workspaceDirectory(), 'specialists.json');
export function readProfiles(): AgentProfile[] {
  const file = location();
  if (!existsSync(file)) return defaultProfiles;
  const saved = JSON.parse(readFileSync(file, 'utf8')) as AgentProfile[];
  return saved.map((profile) => {
    if (isAgentKey(profile.key) && LEGACY_DEFAULT_NAMES[profile.key].includes(profile.name)) {
      return { ...profile, name: SPECIALISTS[profile.key].name };
    }
    return profile;
  });
}

export function assigned(ctx: AuthContext, key: AgentKey) {
  if (!ctx.active) return false;
  if (ctx.allowedAgents) return ctx.allowedAgents.includes(key);
  const p = ctx.permissions;
  switch (key) {
    case 'sales': return p.viewCustomerPii || p.createQuotations || p.approveQuotations;
    case 'customer': return p.viewCustomerPii;
    case 'assets': return p.manageAssetsAndService;
    case 'inventory': return p.manageInventory || p.approvePurchaseOrders || p.createQuotations || p.approveQuotations;
    default: return true;
  }
}

export function registerAgentDirectory(app: Express, auth: RequestHandler) {
  app.get('/api/agents', auth, (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active) { res.sendStatus(403); return; }
    res.json(readProfiles().map(p => ({ ...p, assigned: assigned(ctx, p.key), intro: formatAgentIntro(p.key, p.name) })));
  });
  app.put('/api/agents/:key', auth, (req: AuthRequest, res) => {
    const ctx = req.authContext;
    if (!ctx?.active || !ctx.permissions.manageUsersAndIntegrations) {
      res.status(403).json({ error: 'Administrator access required.' }); return;
    }
    const { name, enabled } = req.body ?? {};
    const key = req.params.key;
    const profiles = readProfiles();
    const disabledTools = req.body?.disabledTools ?? profiles.find(p => p.key === key)?.disabledTools ?? [];
    if (!isAgentKey(key) || typeof name !== 'string' || !/^[\p{L}][\p{L}\p{M} .'-]{0,29}$/u.test(name.trim()) ||
        typeof enabled !== 'boolean' || Object.keys(req.body).some(k => !['name','enabled','disabledTools'].includes(k))) {
      res.status(400).json({error: 'Use a name of 1 to 30 letters.'}); return;
    }
    const available: string[] = SPECIALISTS[key].tools;
    if (!Array.isArray(disabledTools) || disabledTools.some(tool => !available.includes(tool))) {
      res.status(400).json({error: 'Only actions within this role can be changed.'}); return;
    }
    if (enabled && key !== 'sales' && available.length && available.every(tool => disabledTools.includes(tool))) {
      res.status(400).json({error: 'Allow at least one action or turn off this agent.'}); return;
    }
    if (profiles.some(p => p.key !== key && p.name.toLowerCase() === name.trim().toLowerCase())) {
      res.status(409).json({ error: 'Choose a different name for each agent.' }); return;
    }
    const profile = { key, name: name.trim(), enabled, disabledTools: [...new Set<string>(disabledTools)] };
    writeRecord(location(), profiles.map(p => p.key === key ? profile : p));
    res.json(profile);
  });
}
