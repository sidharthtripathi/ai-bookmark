import { Queue } from 'bullmq';

export const QUEUE_NAME = 'bookmark-enrichment';
export const queueConnection = { url: process.env.REDIS_URL! };
export const processingQueue = new Queue<{ contentId: string }>(QUEUE_NAME, { connection: queueConnection });

export async function enqueueProcessing(contentId: string) {
  await processingQueue.add('process', { contentId }, {
    jobId: contentId,
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
    removeOnComplete: true,
    removeOnFail: true,
  });
}
