import { ApifyClient } from 'apify-client';
import { generateContent, type GeminiPart } from '../gemini';
import type { ClassifiedUrl } from '../url-pipeline/classify-url';
import { parseGeminiJson } from '../gemini-helpers';
import type { BookmarkAIResult } from '../gemini-helpers';
import { downloadBuffer } from '../storage';
import { extractPostWithGrok } from './grok';
import { ContentUnavailable } from '../url-validator';


type XMedia = { type: string; url?: string; media_url_https?: string };

interface TwitterScrapedData {
  id?: string;
  text?: string;
  author?: { userName?: string; name?: string; description?: string; profilePicture?: string };
  media?: XMedia[];
  extendedEntities?: { media?: XMedia[] };
  urls?: Array<{ expandedUrl?: string; displayUrl?: string }>;
  quotedTweet?: { text?: string; media?: XMedia[]; author?: { userName?: string } };
  inReplyToId?: string;
}

type ValidTwitterUrl = ClassifiedUrl & { platform: 'twitter'; valid: true };

export async function scrapeTwitter(classifiedUrl: ValidTwitterUrl): Promise<TwitterScrapedData[]> {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) throw new ContentUnavailable('X extraction is not configured');
  const apify = new ApifyClient({ token });
  const input = {
    startUrls: [classifiedUrl.normalised],
    maxItems: classifiedUrl.resource === 'tweet' ? 1 : 5,
  };

  const run = await apify.actor('apidojo/twitter-scraper-lite').call(input, { timeout: 30, waitSecs: 35 });
  if (run.status !== 'SUCCEEDED') throw new Error('X extraction did not complete');
  const { items } = await apify.dataset(run.defaultDatasetId).listItems({ limit: 10 });

  const posts = (items as TwitterScrapedData[]).filter(post => classifiedUrl.resource === 'tweet'
    ? post.id === classifiedUrl.tweetId
    : post.author?.userName?.toLowerCase() === classifiedUrl.username.toLowerCase());
  if (!posts.length) throw new ContentUnavailable('X post or profile unavailable');
  return posts;
}

export async function extractTwitter(classifiedUrl: ValidTwitterUrl): Promise<BookmarkAIResult> {
  if (classifiedUrl.resource === 'tweet' && process.env.XAI_API_KEY) {
    try {
      const exactPost = await extractPostWithGrok(classifiedUrl);
      if (exactPost) return exactPost;
    } catch (error) {
      if (!process.env.APIFY_API_TOKEN) throw error;
    }
  }

  const scraped = await scrapeTwitter(classifiedUrl);

  const isThread = scraped.length > 1 && scraped.every(t => t.author?.userName === scraped[0].author?.userName);
  const contentType = classifiedUrl.resource === 'profile' ? 'Twitter Profile' : (isThread ? 'Thread' : 'Tweet');

  const parts: GeminiPart[] = [];

  const allMediaItems = scraped.flatMap(t => [
    ...(t.media ?? t.extendedEntities?.media ?? []),
    ...(t.quotedTweet?.media ?? []),
  ]);
  const photoUrls = allMediaItems
    .filter(m => m.type === 'photo')
    .map(m => m.media_url_https ?? m.url)
    .filter((url): url is string => Boolean(url))
    .slice(0, 4);

  const hasVideo = allMediaItems.some(m => m.type === 'video');
  const hasGif   = allMediaItems.some(m => m.type === 'gif');

  for (const photoUrl of process.env.GEMINI_API_KEY ? photoUrls : []) {
    const buffer = await downloadBuffer(photoUrl).catch(() => null);
    if (buffer) parts.push({ inlineData: { mimeType: 'image/jpeg', data: buffer.toString('base64') } });
  }

  const tweetBlocks = scraped.map((t, i) => {
    const mediaNote = [
      ...(t.media?.filter(m => m.type === 'video').map(() => '[Video attached]') ?? []),
      ...(t.media?.filter(m => m.type === 'gif').map(() => '[GIF attached]') ?? []),
    ].join(' ');
    const urlNote = t.urls?.map(u => `[Link: ${u.displayUrl}]`).join(' ') ?? '';
    const quotedNote = t.quotedTweet
      ? `[Quoted tweet from @${t.quotedTweet.author?.userName}: "${t.quotedTweet.text?.slice(0, 200)}"]`
      : '';

    return `[${i === 0 ? 'Main tweet' : `Reply ${i}`}] @${t.author?.userName}: ${t.text}${mediaNote ? ' ' + mediaNote : ''}${urlNote ? ' ' + urlNote : ''}${quotedNote ? '\n' + quotedNote : ''}`;
  }).join('\n\n');

  const profile = classifiedUrl.resource === 'profile' ? scraped[0].author : undefined;
  if (!process.env.GEMINI_API_KEY) {
    const text = [profile?.description, ...scraped.map(post => post.text)].filter(Boolean).join('\n');
    if (!text && !photoUrls.length) throw new ContentUnavailable('No usable X content');
    return {
      title: profile?.name || text.slice(0, 100) || contentType,
      summary: text.slice(0, 350), key_topics: [], category: 'X', content_type: contentType,
      author: scraped[0].author?.userName ?? null, searchable_context: '', source_text: text,
      thumbnail_url: profile?.profilePicture || photoUrls[0] || null,
    };
  }

  parts.push({
    text: `You are analyzing a Twitter/X ${contentType.toLowerCase()}.
${photoUrls.length > 0 ? `The ${photoUrls.length} image(s) above are attached to this tweet/thread.` : ''}
${hasVideo ? 'Note: this tweet also contains a video (not shown — describe only what the post text explicitly says).' : ''}
${hasGif ? 'Note: this tweet also contains a GIF.' : ''}

${profile ? 'Profile: ' + (profile.name ?? '') + ' ' + (profile.description ?? '') : ''}
Tweet content:
---
${tweetBlocks}
---

Analyze ALL content above — text, any images shown, quoted tweets, and displayed link labels. Return a JSON object with exactly these fields:
- title: string (first ~100 characters of the main tweet text, or display name for profiles)
- summary: string (2-4 sentences covering what is said, shown, or argued across the whole tweet/thread)
- key_topics: string[] (5-10 topics, hashtags, concepts mentioned)
- category: string (pick exactly ONE: Technology | Science | Health | Finance | Business | Design | Education | Entertainment | News | Food | Travel | Sports | Philosophy | History | Art | Other)
- content_type: string ("Tweet" | "Tweet with Images" | "Tweet with Video" | "Thread" | "Thread with Media" | "Twitter Profile")
- author: string (@username of the main author)
- searchable_context: string (all specific names, arguments, linked resources, hashtags, people referenced, what images show — optimised for semantic search)
- thumbnail_url: string | null (always null here — set by caller)

Return ONLY valid JSON. No markdown fences, no explanation.`
  });

  const result = await generateContent({ contents: [{ role: 'user', parts }] });

  const aiResult = parseGeminiJson(result);
  aiResult.source_text = [profile?.description, tweetBlocks].filter(Boolean).join('\n');
  aiResult.thumbnail_url = profile?.profilePicture || photoUrls[0] || null;

  return aiResult;
}
