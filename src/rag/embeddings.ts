import { GoogleGenAI } from '@google/genai';
import type {
  EmbeddingConfig,
  EmbeddingProvider,
  EmbeddingVectorResult,
} from './interfaces.ts';

export interface AiEmbeddingClient {
  models: {
    embedContent(params: {
      model: string;
      contents: string[];
      config?: {
        outputDimensionality?: number;
        taskType?: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';
        abortSignal?: AbortSignal;
      };
    }): Promise<{
      embeddings?: Array<{ values?: number[] }>;
    }>;
  };
}

export class EmbeddingUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingUnavailableError';
  }
}

export function normalizeVector(values: number[]): number[] {
  let sumSq = 0;
  for (const v of values) {
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm === 0) {
    return values.map(() => 0);
  }
  return values.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!Number.isFinite(denom) || denom === 0) return 0;
  return dot / denom;
}

export const MAX_EMBEDDING_INPUT_CHARS = 8000;

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly config: EmbeddingConfig;
  private readonly clientOverride?: AiEmbeddingClient;
  private readonly apiKeyProvider: () => string | undefined;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly timeoutMs: number;

  constructor(options: {
    modelId?: string;
    dimensions?: number;
    indexVersion?: number;
    clientOverride?: AiEmbeddingClient;
    apiKeyProvider?: () => string | undefined;
    maxRetries?: number;
    retryDelayMs?: number;
    timeoutMs?: number;
  } = {}) {
    const envDims = Number(process.env.GEMINI_EMBEDDING_DIMENSIONS ?? '');
    const resolvedDims =
      options.dimensions ??
      (Number.isInteger(envDims) && envDims >= 128 && envDims <= 4096 ? envDims : 768);
    const envIndexVersion = Number(process.env.GEMINI_EMBEDDING_INDEX_VERSION ?? '');
    const resolvedIndexVersion =
      options.indexVersion ??
      (Number.isInteger(envIndexVersion) && envIndexVersion >= 1 ? envIndexVersion : 1);

    this.config = {
      modelId: (options.modelId || process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2').trim(),
      dimensions: resolvedDims,
      indexVersion: resolvedIndexVersion,
    };
    this.clientOverride = options.clientOverride;
    this.apiKeyProvider = options.apiKeyProvider ?? (() => process.env.GEMINI_API_KEY);
    this.maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
    this.retryDelayMs = Math.max(0, Math.min(1000, options.retryDelayMs ?? 150));
    this.timeoutMs = Math.max(1000, Math.min(60_000, options.timeoutMs ?? 15_000));
  }

  isAvailable(): boolean {
    if (this.clientOverride) return true;
    const apiKey = (this.apiKeyProvider() || '').trim();
    return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
  }

  private resolveClient(): AiEmbeddingClient {
    if (this.clientOverride) return this.clientOverride;
    const apiKey = (this.apiKeyProvider() || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new EmbeddingUnavailableError(
        'Gemini embedding provider is unavailable because GEMINI_API_KEY is not configured.',
      );
    }
    const client = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    return {
      models: {
        embedContent: ({ model, contents, config }) => client.models.embedContent({
          model,
          // Gemini Embedding 2 combines plain strings into one multipart input.
          contents: contents.map((text) => ({ parts: [{ text }] })),
          config,
        }),
      },
    };
  }

  private sanitizeProviderError(err: unknown): string {
    const apiKey = (this.apiKeyProvider() || '').trim();
    const baseMsg = err instanceof Error ? err.message : String(err ?? 'Embedding request failed');
    const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
    const causeDetail = cause?.code || cause?.message ? ` [${cause.code || cause.message}]` : '';
    let msg = `${baseMsg}${causeDetail}`;
    if (apiKey && msg.includes(apiKey)) {
      msg = msg.split(apiKey).join('[REDACTED_KEY]');
    }
    return msg.slice(0, 240);
  }

  private isRetryableEmbeddingError(err: unknown): boolean {
    const status = Number((err as { status?: number; statusCode?: number })?.status ?? (err as { statusCode?: number })?.statusCode ?? 0);
    if (status === 401 || status === 403 || status === 400 || status === 404) return false;
    if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
      return true;
    }
    const causeCode = String((err as { cause?: { code?: string } })?.cause?.code ?? '').toLowerCase();
    const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
    if (msg.includes('api key') || msg.includes('permission') || msg.includes('unauthorized') || msg.includes('forbidden')) {
      return false;
    }
    return (
      msg.includes('429') ||
      msg.includes('rate limit') ||
      msg.includes('quota') ||
      msg.includes('503') ||
      msg.includes('timeout') ||
      msg.includes('fetch failed') ||
      msg.includes('econnreset') ||
      msg.includes('etimedout') ||
      causeCode === 'econnreset' ||
      causeCode === 'etimedout' ||
      causeCode === 'eai_again' ||
      causeCode === 'und_err_connect_timeout' ||
      causeCode === 'und_err_socket'
    );
  }

  private async embedBatchWithRetry(
    client: AiEmbeddingClient,
    slice: string[],
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<Array<{ values?: number[] }>> {
    let attempt = 0;
    while (true) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('Embedding request timeout')), this.timeoutMs);
      try {
        const response = await client.models.embedContent({
          model: this.config.modelId,
          contents: slice,
          config: {
            outputDimensionality: this.config.dimensions,
            taskType,
            abortSignal: controller.signal,
          },
        });
        return response.embeddings ?? [];
      } catch (err) {
        if (attempt >= this.maxRetries || !this.isRetryableEmbeddingError(err)) {
          throw new EmbeddingUnavailableError(
            `Embedding provider error (${this.sanitizeProviderError(err)})`,
          );
        }
        attempt++;
        if (this.retryDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * attempt));
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private async embedTexts(
    texts: string[],
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<EmbeddingVectorResult[]> {
    if (texts.length === 0) return [];
    const client = this.resolveClient();
    const batchSize = 24;
    const results: EmbeddingVectorResult[] = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts
        .slice(i, i + batchSize)
        .map((t) => String(t ?? '').slice(0, MAX_EMBEDDING_INPUT_CHARS));
      const embeddings = await this.embedBatchWithRetry(client, slice, taskType);
      if (embeddings.length !== slice.length) {
        throw new EmbeddingUnavailableError(
          `Embedding count mismatch: expected ${slice.length}, received ${embeddings.length}.`,
        );
      }
      for (const emb of embeddings) {
        const vals = Array.isArray(emb.values) ? emb.values.map(Number) : [];
        if (vals.length !== this.config.dimensions) {
          throw new EmbeddingUnavailableError(
            `Embedding dimensionality mismatch for ${this.config.modelId}: expected ${this.config.dimensions}, received ${vals.length}.`,
          );
        }
        results.push({
          values: normalizeVector(vals),
          modelId: this.config.modelId,
          dimensions: vals.length,
        });
      }
    }

    return results;
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingVectorResult[]> {
    return this.embedTexts(texts, 'RETRIEVAL_DOCUMENT');
  }

  async embedQuery(text: string): Promise<EmbeddingVectorResult> {
    const clean = String(text ?? '').trim();
    if (!clean) {
      throw new EmbeddingUnavailableError('Cannot embed empty query text.');
    }
    const [first] = await this.embedTexts([clean], 'RETRIEVAL_QUERY');
    if (!first) {
      throw new EmbeddingUnavailableError('Empty query embedding returned.');
    }
    return first;
  }
}
