import path from 'node:path';
import { PLATFORM_KNOWLEDGE_DOCS } from '../server/domainDataSource.ts';
import { getSharedPostgresPool, isPostgresConfigured } from '../server/db/postgresPool.ts';
import type { KnowledgeDoc } from '../types/enterprise.ts';
import { GeminiEmbeddingProvider } from './embeddings.ts';
import type { EmbeddingProvider, KnowledgeRepository, VectorIndex } from './interfaces.ts';
import {
  FileBackedKnowledgeRepository,
  InMemoryKnowledgeRepository,
  KnowledgeService,
} from './knowledgeService.ts';
import {
  PostgresKnowledgeRepository,
  PostgresVectorIndex,
} from './postgresKnowledgeAdapter.ts';
import { FileBackedVectorIndex, InMemoryVectorIndex } from './vectorIndex.ts';

let singletonService: KnowledgeService | null = null;
let seededBuiltIns = false;

export function getKnowledgeBackendKind(
  env: NodeJS.ProcessEnv = process.env,
): 'postgres' | 'file-store' | 'memory' {
  const kbStore = (env.AMU_KNOWLEDGE_STORE || '').trim().toLowerCase();
  const storeMode = (env.AMU_AUTH_STORE || '').trim().toLowerCase();
  const isProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const explicitDir =
    (env.AMU_KNOWLEDGE_STORE_DIR || env.AMU_AUTH_STORE_DIR || '').trim();

  if (
    kbStore === 'postgres' ||
    (kbStore !== 'file' &&
      kbStore !== 'memory' &&
      storeMode !== 'file' &&
      storeMode !== 'memory-test' &&
      isPostgresConfigured(env))
  ) {
    if (isPostgresConfigured(env)) return 'postgres';
  }
  if (
    storeMode === 'memory-test' ||
    storeMode === 'unconfigured-fail-closed' ||
    (isProd && !explicitDir && storeMode !== 'file')
  ) {
    return 'memory';
  }
  return 'file-store';
}

export function createKnowledgeService(options: {
  env?: NodeJS.ProcessEnv;
  repository?: KnowledgeRepository;
  vectorIndex?: VectorIndex;
  embeddingProvider?: EmbeddingProvider;
} = {}): KnowledgeService {
  const env = options.env ?? process.env;
  const explicitDir =
    (env.AMU_KNOWLEDGE_STORE_DIR || env.AMU_AUTH_STORE_DIR || '').trim();

  let repository = options.repository;
  let vectorIndex = options.vectorIndex;

  if (!repository || !vectorIndex) {
    const backendKind = getKnowledgeBackendKind(env);
    if (backendKind === 'postgres') {
      const pool = getSharedPostgresPool(env);
      repository = repository ?? new PostgresKnowledgeRepository(pool);
      vectorIndex = vectorIndex ?? new PostgresVectorIndex(pool);
    } else if (backendKind === 'memory') {
      repository = repository ?? new InMemoryKnowledgeRepository();
      vectorIndex = vectorIndex ?? new InMemoryVectorIndex();
    } else {
      const storageDir =
        explicitDir || path.join(process.cwd(), '.amu-server-data', 'knowledge');
      repository = repository ?? new FileBackedKnowledgeRepository(storageDir);
      vectorIndex = vectorIndex ?? new FileBackedVectorIndex(storageDir);
    }
  }

  const embeddingProvider = options.embeddingProvider ?? new GeminiEmbeddingProvider();

  return new KnowledgeService({
    repository,
    vectorIndex,
    embeddingProvider,
  });
}

export async function getServerKnowledgeService(
  builtInDocs: KnowledgeDoc[] = PLATFORM_KNOWLEDGE_DOCS,
): Promise<KnowledgeService> {
  if (!singletonService) {
    singletonService = createKnowledgeService();
    seededBuiltIns = false;
  }
  if (!seededBuiltIns) {
    await singletonService.reconcileIndex();
    await singletonService.ensureSeededDocuments(builtInDocs);
    seededBuiltIns = true;
  }
  return singletonService;
}

export function setServerKnowledgeServiceForTests(service: KnowledgeService | null): void {
  singletonService = service;
  seededBuiltIns = false;
}
