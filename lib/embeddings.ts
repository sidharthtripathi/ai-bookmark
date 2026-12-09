export const VECTOR_DIMENSION = 1536;

export async function generateEmbedding(text: string, task: 'document' | 'query') {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Gemini is not configured');
  const model = 'gemini-embedding-2';
  const input = task === 'query'
    ? 'task: search result | query: ' + text
    : 'title: none | text: ' + text;
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':embedContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ content: { parts: [{ text: input }] }, outputDimensionality: VECTOR_DIMENSION }),
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Gemini embedding failed (' + response.status + ')');
  const { embedding } = await response.json();
  if (embedding?.values?.length !== VECTOR_DIMENSION) throw new Error('Unexpected Gemini embedding dimensions');
  return embedding.values as number[];
}
