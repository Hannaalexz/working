import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  clampExternalPct,
  classifyDirection,
  type ExternalCategoryAdjustment,
  type ExternalDirection,
  type ExternalMarketAnalysis,
  type ExternalMarketDriver,
  type ExternalSignalCategory,
  type ExternalSourceLink,
} from '../engines/combinedForecast.ts';
import type { ForecastHorizon } from '../engines/forecasting.ts';
import { resolvePrimaryModelId } from './aiGateway.ts';

interface PersistedExternalForecastState {
  version: number;
  latestAnalysis: ExternalMarketAnalysis | null;
  customSignals: ExternalMarketDriver[];
}

const DEFAULT_REGION = 'Ethiopia / East Africa';
const STORE_FILENAME = 'forecast-external.json';

function getStorePath(): string {
  const dir = path.resolve(process.env.AMU_DATA_DIR || '.amu-server-data');
  return path.join(dir, STORE_FILENAME);
}

function emptyState(): PersistedExternalForecastState {
  return {
    version: 1,
    latestAnalysis: null,
    customSignals: [],
  };
}

export function isGeminiForecastKeyConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

function loadState(): PersistedExternalForecastState {
  try {
    const filePath = getStorePath();
    if (!fs.existsSync(filePath)) return emptyState();
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<PersistedExternalForecastState>;
    return {
      version: 1,
      latestAnalysis: parsed.latestAnalysis ?? null,
      customSignals: Array.isArray(parsed.customSignals) ? parsed.customSignals : [],
    };
  } catch {
    return emptyState();
  }
}

function saveState(state: PersistedExternalForecastState): void {
  const filePath = getStorePath();
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function buildEmptyAnalysis(horizonDays: ForecastHorizon, region = DEFAULT_REGION): ExternalMarketAnalysis {
  const hasKey = isGeminiForecastKeyConfigured();
  return {
    status: hasKey ? 'not-run' : 'not-configured',
    region,
    horizonDays,
    analyzedAt: null,
    summary: hasKey
      ? 'Run Market Analysis to scan live macro, seasonal, supply-chain, and industry demand drivers for your catalog.'
      : 'Live web market search is unavailable until a Gemini API key is configured on the server. You can still add custom external factors below to adjust the forecast.',
    overallImpactPct: 0,
    supplyRiskNote: '',
    seasonalityNote: '',
    categoryAdjustments: [],
    drivers: [],
    sources: [],
  };
}

export function getExternalForecastState(horizonDays: ForecastHorizon): {
  externalAnalysis: ExternalMarketAnalysis;
  customSignals: ExternalMarketDriver[];
  hasAiKey: boolean;
} {
  const state = loadState();
  const hasAiKey = isGeminiForecastKeyConfigured();
  const externalAnalysis = state.latestAnalysis
    ? { ...state.latestAnalysis, horizonDays: state.latestAnalysis.horizonDays || horizonDays }
    : buildEmptyAnalysis(horizonDays);
  return {
    externalAnalysis,
    customSignals: state.customSignals,
    hasAiKey,
  };
}

export function addCustomExternalSignal(input: {
  title: string;
  signalCategory: ExternalSignalCategory;
  scope: string;
  impactPct: number;
  direction?: ExternalDirection;
  rationale: string;
  sourceNote?: string;
}): ExternalMarketDriver {
  const state = loadState();
  const impactPct = clampExternalPct(input.impactPct);
  const driver: ExternalMarketDriver = {
    id: `ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: input.title.trim().slice(0, 120),
    signalCategory: input.signalCategory,
    scope: (input.scope || 'ALL').trim().slice(0, 80) || 'ALL',
    direction: input.direction ?? classifyDirection(impactPct),
    impactPct,
    rationale: input.rationale.trim().slice(0, 400),
    sourceType: 'custom',
    sourceNote: input.sourceNote?.trim().slice(0, 160) || undefined,
    createdAt: new Date().toISOString(),
  };
  state.customSignals = [driver, ...state.customSignals].slice(0, 40);
  saveState(state);
  return driver;
}

export function deleteCustomExternalSignal(id: string): boolean {
  const state = loadState();
  const before = state.customSignals.length;
  state.customSignals = state.customSignals.filter((s) => s.id !== id);
  if (state.customSignals.length === before) return false;
  saveState(state);
  return true;
}

function parseJsonObjectFromText(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to fenced / brace extraction
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      const parsed = JSON.parse(fenced[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

const VALID_SIGNAL_CATEGORIES = new Set<ExternalSignalCategory>([
  'Macro & FX',
  'Seasonal',
  'Industry Demand',
  'Supply & Logistics',
  'Public Tenders',
  'Custom',
]);

function normalizeSignalCategory(raw: unknown): ExternalSignalCategory {
  if (typeof raw === 'string' && VALID_SIGNAL_CATEGORIES.has(raw as ExternalSignalCategory)) {
    return raw as ExternalSignalCategory;
  }
  return 'Industry Demand';
}

export async function runLiveExternalMarketAnalysis(params: {
  categories: string[];
  horizonDays: ForecastHorizon;
  region?: string;
}): Promise<{ externalAnalysis: ExternalMarketAnalysis; customSignals: ExternalMarketDriver[] }> {
  if (!isGeminiForecastKeyConfigured()) {
    throw new Error(
      'Live external market search requires GEMINI_API_KEY configured on the server.',
    );
  }
  const region = (params.region || DEFAULT_REGION).trim().slice(0, 80);
  const categories = Array.from(new Set(params.categories.filter(Boolean))).slice(0, 14);
  const modelId = resolvePrimaryModelId();
  const today = new Date().toISOString().slice(0, 10);

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const prompt = [
    `Today is ${today}. Analyze current external demand, procurement, supply-chain, FX/import, and seasonal factors affecting B2B IT hardware, enterprise printing/imaging, networking, power/UPS, and office technology distributors in ${region} over the next ${params.horizonDays} days.`,
    `Catalog categories to assess: ${categories.join(', ')}.`,
    `Use Google Search to ground macro, FX, inflation, IT spending, banking/university/government tender activity, and global OEM hardware/toner supply-chain trends relevant to ${region}.`,
    `Respond ONLY with valid JSON (no prose outside JSON) matching this shape:`,
    `{`,
    `  "summary": "2-3 sentence executive summary of external demand conditions",`,
    `  "overallImpactPct": number between -25 and 35,`,
    `  "supplyRiskNote": "1-2 sentences on lead times, import clearance, FX or vendor supply",`,
    `  "seasonalityNote": "1-2 sentences on upcoming budget/procurement/academic seasonality",`,
    `  "categoryAdjustments": [{ "category": "<exact category name>", "impactPct": number between -25 and 35, "rationale": "concise reason" }],`,
    `  "drivers": [{ "title": "short factor name", "signalCategory": "Macro & FX" | "Seasonal" | "Industry Demand" | "Supply & Logistics" | "Public Tenders", "scope": "ALL" or exact category name, "impactPct": number between -25 and 35, "rationale": "concise grounded explanation" }]`,
    `}`,
    `Keep adjustments conservative and realistic. Include 4 to 6 key drivers. Do not fabricate exact statistics or fake URLs.`,
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: modelId,
    input: prompt,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  // Extract grounded web citations from model_output text annotations per SDK spec
  const sourceMap = new Map<string, ExternalSourceLink>();
  for (const step of (interaction.steps ?? []) as Array<{
    type?: string;
    content?: Array<{
      type?: string;
      annotations?: Array<{ type?: string; url?: string; title?: string }>;
    }>;
  }>) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url) {
              const safeUrl = sanitizeHttpUrl(ann.url);
              if (safeUrl && !sourceMap.has(safeUrl)) {
                let fallbackTitle = safeUrl;
                try {
                  fallbackTitle = new URL(safeUrl).hostname.replace(/^www\./, '');
                } catch {
                  // ignore
                }
                sourceMap.set(safeUrl, {
                  url: safeUrl,
                  title: (ann.title || fallbackTitle).trim().slice(0, 100),
                });
              }
            }
          }
        }
      }
    }
  }
  const sources = Array.from(sourceMap.values()).slice(0, 10);

  const outputText = (interaction.output_text ?? '').trim();
  const parsed = parseJsonObjectFromText(outputText);
  if (!parsed) {
    throw new Error('Market analysis returned an unexpected format. Please retry.');
  }

  const nowIso = new Date().toISOString();
  const overallImpactPct = clampExternalPct(Number(parsed.overallImpactPct ?? 0));
  const rawCatAdjs = Array.isArray(parsed.categoryAdjustments) ? parsed.categoryAdjustments : [];
  const categoryAdjustments: ExternalCategoryAdjustment[] = rawCatAdjs
    .map((entry) => {
      const obj = entry as Record<string, unknown>;
      const category = String(obj.category ?? '').trim();
      if (!category) return null;
      const impactPct = clampExternalPct(Number(obj.impactPct ?? 0));
      return {
        category,
        impactPct,
        direction: classifyDirection(impactPct),
        rationale: String(obj.rationale ?? '').trim().slice(0, 260),
      };
    })
    .filter((entry): entry is ExternalCategoryAdjustment => entry !== null);

  const rawDrivers = Array.isArray(parsed.drivers) ? parsed.drivers : [];
  const drivers: ExternalMarketDriver[] = [];
  for (let idx = 0; idx < rawDrivers.length && drivers.length < 8; idx += 1) {
    const obj = rawDrivers[idx] as Record<string, unknown>;
    const title = String(obj.title ?? '').trim();
    if (!title) continue;
    const impactPct = clampExternalPct(Number(obj.impactPct ?? 0));
    drivers.push({
      id: `ai_${Date.now()}_${idx}`,
      title: title.slice(0, 120),
      signalCategory: normalizeSignalCategory(obj.signalCategory),
      scope: String(obj.scope ?? 'ALL').trim().slice(0, 80) || 'ALL',
      direction: classifyDirection(impactPct),
      impactPct,
      rationale: String(obj.rationale ?? '').trim().slice(0, 360),
      sourceType: 'live-search',
      createdAt: nowIso,
    });
  }

  const analysis: ExternalMarketAnalysis = {
    status: sources.length > 0 ? 'live-search-grounded' : 'live-ai-synthesis',
    region,
    horizonDays: params.horizonDays,
    analyzedAt: nowIso,
    summary: String(parsed.summary ?? '').trim().slice(0, 600),
    overallImpactPct,
    supplyRiskNote: String(parsed.supplyRiskNote ?? '').trim().slice(0, 400),
    seasonalityNote: String(parsed.seasonalityNote ?? '').trim().slice(0, 400),
    categoryAdjustments,
    drivers,
    sources,
    modelUsed: modelId,
  };

  const state = loadState();
  state.latestAnalysis = analysis;
  saveState(state);
  return {
    externalAnalysis: analysis,
    customSignals: state.customSignals,
  };
}
