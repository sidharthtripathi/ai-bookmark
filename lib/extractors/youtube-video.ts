import { generateContent } from '../gemini';
import { ContentUnavailable } from '../url-validator';
import { BookmarkAIResult, parseGeminiJson } from '../gemini-helpers';


export async function extractYouTubeVideo(normalisedUrl: string): Promise<BookmarkAIResult> {

  const metadata = await fetchYouTubeOEmbed(normalisedUrl);
  const result = await generateContent({
    contents: [{
      role: 'user',
      parts: [
        {
          fileData: {
            fileUri: normalisedUrl,
          }
        },
        {
          text: `You are analyzing a YouTube video. Return a JSON object with exactly these fields:
- title: string (the video's title)
- summary: string (3-5 sentences covering the main ideas, arguments, or narrative — write it as if explaining to someone who hasn't watched it)
- key_topics: string[] (5-10 key concepts, subjects, or ideas discussed)
- category: string (pick exactly ONE: Technology | Science | Health | Finance | Business | Design | Education | Entertainment | News | Food | Travel | Sports | Philosophy | History | Art | Other)
- content_type: string (pick ONE: Tutorial | Essay | Interview | Documentary | Short | Lecture | Review | Vlog | Debate | Other)
- author: string (the YouTube channel name)
- searchable_context: string (separate passages by topic. Keep timestamps, spoken or shown tool names, what each tool does, and pricing claims when stated. Preserve specific details even if absent from the title. Never invent details.)
- thumbnail_url: string | null (always null — set by caller)

Return ONLY valid JSON. No markdown fences, no explanation, no extra keys.`
        }
      ]
    }]
  });

  return { ...parseGeminiJson(result), title: metadata.title, author: metadata.author_name, thumbnail_url: metadata.thumbnail_url };
}

/**
 * Fetch YouTube video metadata using oEmbed API (no API key needed).
 */
export async function fetchYouTubeOEmbed(url: string): Promise<{ title: string; author_name: string; thumbnail_url: string }> {
  const oEmbedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
  const response = await fetch(oEmbedUrl, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  if ([401, 403, 404].includes(response.status)) throw new ContentUnavailable('Video is unavailable');
  if (!response.ok) throw new Error('YouTube metadata temporarily unavailable');
  return response.json();
}
