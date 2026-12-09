import { VECTOR_DIMENSION } from './embeddings';
import { pointId } from './search-text';

const collection = (process.env.QDRANT_COLLECTION || 'ai_bookmark') + '_passages_v1';
const collectionPath = '/collections/' + encodeURIComponent(collection);
let setup: Promise<void> | undefined;

async function qdrant<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const base = process.env.QDRANT_URL ||
    'http://' + (process.env.QDRANT_HOST || '127.0.0.1') + ':' + (process.env.QDRANT_PORT || '6333');
  const key = process.env.QDRANT_API_KEY;
  const response = await fetch(base.replace(/\/$/, '') + path, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'api-key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(4000),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Qdrant request failed (' + response.status + ')');
  const data: { result: T } = await response.json();
  return data.result;
}

export function ensureCollection() {
  return setup ??= (async () => {
    const path = collectionPath + '/exists';
    if (!(await qdrant<{ exists: boolean }>(path)).exists) {
      try {
        await qdrant(collectionPath, 'PUT', { vectors: { size: VECTOR_DIMENSION, distance: 'Cosine' } });
      } catch (error) {
        if (!(await qdrant<{ exists: boolean }>(path)).exists) throw error;
      }
    }
  })().catch(error => {
    setup = undefined;
    throw error;
  });
}

export async function indexPassages(contentId: string, passages: string[], embeddings: number[][]) {
  await ensureCollection();
  const points = passages.map((passage, index) => ({
    id: pointId(contentId, index),
    vector: embeddings[index],
    payload: { contentId, passage, index },
  }));
  if (points.length) await qdrant(collectionPath + '/points?wait=true', 'PUT', { points });
  await qdrant(collectionPath + '/points/delete?wait=true', 'POST', {
    filter: { must: [
      { key: 'contentId', match: { value: contentId } },
      { key: 'index', range: { gte: passages.length } },
    ] },
  });
}

export async function searchPassages(contentIds: string[], embedding: number[]) {
  const { points } = await qdrant<{ points: {
    payload?: { contentId?: unknown; passage?: unknown };
    score: number;
  }[] }>(collectionPath + '/points/query', 'POST', {
    query: embedding,
    limit: 60,
    score_threshold: 0.3,
    with_payload: true,
    filter: { must: [{ key: 'contentId', match: { any: contentIds } }] },
  });
  return points.flatMap(({ payload, score }) =>
    typeof payload?.contentId === 'string' && typeof payload.passage === 'string'
      ? [{ contentId: payload.contentId, passage: payload.passage, score }]
      : [],
  );
}
