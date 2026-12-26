import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GeminiEmbeddingProvider } from '../src/rag/embeddings.ts';

test('Gemini Embedding 2 sends seven distinct inputs in one SDK batch', async (t) => {
  const texts = Array.from({ length: 7 }, (_, i) => `chunk ${i}`);
  const batches: string[][][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const { requests } = JSON.parse(String(init.body));
    batches.push(requests.map(({ content }: { content: { parts: { text: string }[] } }) =>
      content.parts.map((part) => part.text)));
    return Response.json({
      embeddings: requests.map((_: unknown, i: number) => ({ values: [1, i] })),
    });
  });
  const provider = new GeminiEmbeddingProvider({
    modelId: 'gemini-embedding-2',
    apiKeyProvider: () => 'test-key',
    dimensions: 2,
    maxRetries: 0,
  });
  const vectors = await provider.embedDocuments(texts);
  assert.deepEqual(batches, [texts.map((text) => [text])]);
  assert.equal(vectors.length, texts.length);
});
