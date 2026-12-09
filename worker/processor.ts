import { db } from '../lib/db';
import { Prisma } from '@prisma/client';
import { generateEmbedding } from '../lib/embeddings';
import { indexPassages } from '../lib/qdrant';
import { passagesFromText } from '../lib/search-text';
import { uploadThumbnailToStorage } from '../lib/storage';
import { ContentUnavailable } from '../lib/url-validator';
import { classifyUrl, type ClassifiedUrl } from '../lib/url-pipeline/classify-url';
import { extractYouTubeVideo } from '../lib/extractors/youtube-video';
import { extractYouTubeChannel } from '../lib/extractors/youtube-channel';
import { extractTwitter } from '../lib/extractors/twitter';
import { extractInstagram } from '../lib/extractors/instagram';
import { extractRedditThread, extractRedditSubreddit, extractRedditUser } from '../lib/extractors/reddit';
import { extractWebPage } from '../lib/extractors/web';
import type { BookmarkAIResult } from '../lib/gemini-helpers';

async function finish(contentId: string, status: 'done' | 'unavailable' | 'failed', errorMessage: string | null = null) {
  await db.$transaction(async tx => {
    await tx.processedContent.update({ where: { id: contentId }, data: { status, errorMessage } });
    await tx.bookmark.updateMany({ where: { processedContentId: contentId }, data: { status, errorMessage } });
  });
}

export async function handleProcessingJob(contentId: string, lastAttempt: boolean) {
  const content = await db.processedContent.findUnique({ where: { id: contentId } });
  if (!content || !['pending', 'processing', 'indexing'].includes(content.status)) return;
  try {
    let passages = content.passages;
    if (content.status === 'indexing' && !passages.length) {
      passages = passagesFromText([content.title, content.searchableContext, content.summary].filter(Boolean).join('\n'));
      await db.processedContent.update({ where: { id: contentId }, data: { passages } });
    }
    if (content.status !== 'indexing') {
      await db.processedContent.update({ where: { id: contentId }, data: { status: 'processing' } });
      if (content.resource === 'link') throw new ContentUnavailable('Unsupported resource');
      const classified = classifyUrl(content.normalisedUrl);
      if (!classified.valid) throw new ContentUnavailable('Unsupported resource');
      const info = await extract(classified);
      passages = passagesFromText([info.title, info.source_text, info.searchable_context, info.summary].filter(Boolean).join('\n'));
      const thumbnailUrl = info.thumbnail_url
        ? await uploadThumbnailToStorage(info.thumbnail_url, contentId).catch(() => null)
        : null;
      await db.processedContent.update({
        where: { id: contentId },
        data: {
          title: info.title, summary: info.summary || null, keyTopics: info.key_topics,
          category: info.category, contentType: info.content_type, authorHandle: info.author,
          thumbnailUrl, searchableContext: info.searchable_context, passages,
          status: 'indexing', processedAt: new Date(),
        },
      });
    }
    if (process.env.GEMINI_API_KEY && !content.indexedAt && passages.length) {
      const embeddings = (content.pendingVectors ?? []) as number[][];
      try {
        for (const passage of passages.slice(embeddings.length)) {
          embeddings.push(await generateEmbedding(passage, 'document'));
          await db.processedContent.update({ where: { id: contentId }, data: { pendingVectors: embeddings } });
        }
        await indexPassages(contentId, passages, embeddings);
        await db.processedContent.update({
          where: { id: contentId }, data: { indexedAt: new Date(), pendingVectors: Prisma.DbNull },
        });
      } catch (error) {
        if (!lastAttempt) throw error;
        await finish(contentId, 'done', 'Semantic index unavailable');
        return;
      }
    }
    await finish(contentId, 'done');
  } catch (error) {
    if (error instanceof ContentUnavailable) {
      await finish(contentId, 'unavailable');
      return;
    }
    if (lastAttempt) await finish(contentId, 'failed', 'Processing could not finish. You can retry this bookmark.');
    throw error;
  }
}

async function extract(link: Extract<ClassifiedUrl, { valid: true }>): Promise<BookmarkAIResult> {
  switch (link.platform) {
    case 'youtube':
      if (link.resource === 'channel') return extractYouTubeChannel(link.normalised);
      if (!process.env.GEMINI_API_KEY) throw new ContentUnavailable('YouTube video enrichment is not configured');
      return extractYouTubeVideo(link.normalised);
    case 'twitter': return extractTwitter(link);
    case 'instagram': return extractInstagram(link);
    case 'reddit':
      if (!process.env.GEMINI_API_KEY) return extractWebPage(link.normalised);
      if (link.resource === 'thread') return extractRedditThread(link);
      if (link.resource === 'subreddit') return extractRedditSubreddit(link);
      return extractRedditUser(link.normalised);
    case 'web': return extractWebPage(link.normalised);
  }
}
