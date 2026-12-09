import 'dotenv/config';
import { Worker } from 'bullmq';
import { db } from '../lib/db';
import { enqueueProcessing, processingQueue, QUEUE_NAME, queueConnection } from '../lib/queue';
import { handleProcessingJob } from './processor';

const worker = new Worker<{ contentId: string }>(QUEUE_NAME, async job => {
  await handleProcessingJob(job.data.contentId, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
}, { connection: queueConnection, concurrency: 3, lockDuration: 120000 });

worker.on('error', error => console.error('Worker error:', error.message));
worker.on('failed', (job, error) => console.error('Processing job failed:', job?.id, error.message));

let stopped = false;
let timer: ReturnType<typeof setTimeout>;
async function dispatch() {
  try {
    if (process.env.GEMINI_API_KEY) {
      // Upgrade existing successful records from stored text without fetching the source again.
      await db.$executeRaw`UPDATE "ProcessedContent" SET status = 'indexing'
        WHERE id IN (SELECT id FROM "ProcessedContent"
          WHERE status = 'done' AND "indexedAt" IS NULL AND "errorMessage" IS NULL
          AND (cardinality(passages) > 0 OR length("searchableContext") > 0 OR length(summary) > 0)
          ORDER BY "createdAt" LIMIT 20)`;
    }
    // The database is the durable queue of work. Rescheduling uses a stable BullMQ job ID.
    const pending = await db.processedContent.findMany({
      where: { status: { in: ['pending', 'processing', 'indexing'] } },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    await Promise.all(pending.map(({ id }) => enqueueProcessing(id)));
  } catch (error) {
    console.error('Could not dispatch bookmark processing:', error instanceof Error ? error.message : 'Unknown error');
  } finally {
    if (!stopped) timer = setTimeout(dispatch, 3000);
  }
}

async function stop() {
  stopped = true;
  clearTimeout(timer);
  await worker.close();
  await processingQueue.close();
  await db.$disconnect();
}

process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
void dispatch();
console.log('Worker started');
