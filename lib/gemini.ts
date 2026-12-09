export type GeminiPart = {
  text?: string;
  fileData?: { fileUri: string; mimeType?: string };
  inlineData?: { mimeType: string; data: string };
  videoMetadata?: { fps?: number };
};

export async function generateContent(
  request: { contents: { role: string; parts: GeminiPart[] }[] },
  json = true,
) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('Gemini is not configured');
  const model = process.env.GEMINI_GENERATION_MODEL || 'gemini-3.5-flash-lite';
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      ...request,
      generationConfig: {
        ...(json ? { responseMimeType: 'application/json' } : {}),
        maxOutputTokens: 6144,
        mediaResolution: 'MEDIA_RESOLUTION_LOW',
      },
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) throw new Error('Gemini generation failed (' + response.status + ')');
  const result = await response.json();
  const parts: GeminiPart[] = result.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map(part => part.text ?? '').join('');
  if (!text) throw new Error('Gemini returned no content');
  return text;
}
