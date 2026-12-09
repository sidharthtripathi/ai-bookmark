import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db } from '@/lib/db';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;

  const bookmark = await db.bookmark.findFirst({
    where: { id, userId: session.user.id },
    include: { processedContent: { select: { processedAt: true } } }
  });

  if (!bookmark) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const reset = await db.$transaction(async (tx) => {
    const result = await tx.processedContent.updateMany({
      where: {
        id: bookmark.processedContentId,
        OR: [{ status: 'failed' }, { status: 'done', indexedAt: null, errorMessage: 'Semantic index unavailable' }],
      },
      data: { status: bookmark.processedContent.processedAt ? 'indexing' : 'pending', errorMessage: null },
    });
    if (result.count) {
      await tx.bookmark.updateMany({
        where: { processedContentId: bookmark.processedContentId },
        data: { status: bookmark.processedContent.processedAt ? 'done' : 'processing', errorMessage: null },
      });
    }
    return result.count;
  });

  if (!reset) return NextResponse.json({ error: 'There is no failed processing to retry' }, { status: 409 });
  return NextResponse.json({ id, status: 'processing' });
}
