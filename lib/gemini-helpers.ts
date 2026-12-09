import { z } from 'zod';

const bookmarkResult = z.object({
  title: z.string().max(400),
  summary: z.string().max(5000),
  key_topics: z.array(z.string().max(200)).max(25),
  category: z.string().max(100),
  content_type: z.string().max(100),
  author: z.string().max(200).nullable(),
  searchable_context: z.string().max(24000),
  thumbnail_url: z.string().nullable(),
});

export interface BookmarkAIResult {
  title: string;
  summary: string;
  key_topics: string[];
  category: string;
  content_type: string;
  author: string | null;
  searchable_context: string;
  thumbnail_url: string | null;
  source_text?: string;
}

export function parseGeminiJson(rawText: string): BookmarkAIResult {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  try {
    return bookmarkResult.parse(JSON.parse(cleaned));
  } catch {
    throw new Error('Gemini returned invalid bookmark fields');
  }
}
