import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db } from '@/lib/db';
import { generateEmbedding } from '@/lib/embeddings';
import { ensureCollection, searchPassages } from '@/lib/qdrant';
import { searchTerms } from '@/lib/search-text';
import { Prisma } from '@prisma/client';

const resultLimit = 20;

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const params = req.nextUrl.searchParams;
  const query = params.get('q')?.trim() ?? '';
  if (!query || query.length > 500) return NextResponse.json({ error: 'Enter a query of up to 500 characters' }, { status: 400 });

  const userId = session.user.id;
  const collectionId = params.get('collectionId');
  const platform = params.get('platform');
  const resource = params.get('resource');
  const category = params.get('category');
  const filters = Prisma.sql`b."userId" = ${userId}
    ${collectionId ? Prisma.sql`AND b."collectionId" = ${collectionId}` : Prisma.empty}
    ${platform ? Prisma.sql`AND c.platform = ${platform}` : Prisma.empty}
    ${resource ? Prisma.sql`AND c.resource = ${resource}` : Prisma.empty}
    ${category ? Prisma.sql`AND c.category = ${category}` : Prisma.empty}`;

  const terms = searchTerms(query);
  const lexemes = terms.length ? terms.join(' | ') : query;
  const keywordMatches = db.$queryRaw<{ id: string; snippet: string | null }[]>`
    WITH parsed AS (
      SELECT to_tsquery('simple', ${terms.length ? lexemes : ''}) AS words
    )
    SELECT b.id, best.snippet
    FROM "Bookmark" AS b
    JOIN "ProcessedContent" AS c ON c.id = b."processedContentId"
    CROSS JOIN parsed
    CROSS JOIN LATERAL (
      SELECT concat_ws(' ', b."originalUrl", b."personalNote", array_to_string(b.tags, ' ')) AS text
    ) AS saved
    LEFT JOIN LATERAL (
      SELECT left(ts_headline('simple', passage, parsed.words,
        'StartSel=[, StopSel=], MaxFragments=1, MinWords=8, MaxWords=32'), 350) AS snippet, ts_rank_cd(to_tsvector('simple', passage), parsed.words) AS rank
      FROM unnest(CASE WHEN cardinality(c.passages) > 0 THEN c.passages
        ELSE ARRAY[concat_ws(' ', c.title, c.summary, c."searchableContext")] END) AS passage
      WHERE (c.status = 'done' OR c."processedAt" IS NOT NULL) AND to_tsvector('simple', passage) @@ parsed.words
      ORDER BY rank DESC
      LIMIT 1
    ) AS best ON true
    WHERE ${filters} AND (
      strpos(lower(saved.text), lower(${query})) > 0 OR
      to_tsvector('simple', saved.text) @@ parsed.words OR best.rank IS NOT NULL
    )
    ORDER BY (strpos(lower(saved.text), lower(${query})) > 0) DESC,
      ts_rank_cd(to_tsvector('simple', saved.text), parsed.words) + coalesce(best.rank, 0) DESC,
      b."createdAt" DESC
    LIMIT ${resultLimit}
  `;

  const semanticMatches = async () => {
    if (!process.env.GEMINI_API_KEY) return [];
    try {
      const eligible = await db.$queryRaw<{ id: string; contentId: string }[]>`
        SELECT b.id, c.id AS "contentId" FROM "Bookmark" AS b
        JOIN "ProcessedContent" AS c ON c.id = b."processedContentId"
        WHERE ${filters} AND c.status = 'done' AND c."indexedAt" IS NOT NULL
      `;
      if (!eligible.length) return [];
      const ids = new Map(eligible.map(({ contentId, id }) => [contentId, id]));
      const [embedding] = await Promise.all([generateEmbedding(query, 'query'), ensureCollection()]);
      const matches = await searchPassages([...ids.keys()], embedding);
      const unique = new Map<string, { id: string; snippet: string }>();
      for (const match of matches) {
        const id = ids.get(match.contentId);
        if (id && !unique.has(id)) unique.set(id, { id, snippet: match.passage.slice(0, 350) });
      }
      return [...unique.values()].slice(0, resultLimit);
    } catch {
      return [];
    }
  };

  const lists = await Promise.all([keywordMatches, semanticMatches()]);
  const ranked = new Map<string, { score: number; snippet: string | null }>();
  for (const list of lists) {
    list.forEach(({ id, snippet }, index) => {
      const previous = ranked.get(id);
      ranked.set(id, { score: (previous?.score ?? 0) + 1 / (20 + index), snippet: previous?.snippet ?? snippet });
    });
  }
  const ids = [...ranked.keys()].sort((a, b) => ranked.get(b)!.score - ranked.get(a)!.score).slice(0, resultLimit);
  const records = await db.bookmark.findMany({
    where: { userId, id: { in: ids } },
    include: { processedContent: { omit: { passages: true, embeddingValues: true, pendingVectors: true } }, collection: { select: { id: true, name: true, emoji: true } } },
  });
  const byId = new Map(records.map(record => [record.id, record]));
  return NextResponse.json({ bookmarks: ids.flatMap(id => {
    const record = byId.get(id);
    if (!record) return [];
    return [{ ...record, matchSnippet: ranked.get(id)?.snippet }];
  }) });
}
