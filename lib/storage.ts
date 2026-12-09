import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { fetchPublic } from './url-validator';

export async function uploadThumbnailToStorage(source: string, contentId: string): Promise<string | null> {
  if (process.env.THUMBNAIL_STORAGE === 'none') return null;
  const bucket = process.env.S3_BUCKET || process.env.R2_BUCKET;
  const baseUrl = process.env.S3_PUBLIC_URL || process.env.R2_PUBLIC_URL;
  if (!bucket || !baseUrl) return null;
  const r2 = process.env.R2_ACCOUNT_ID;
  const endpoint = process.env.S3_ENDPOINT || (r2 ? 'https://' + r2 + '.r2.cloudflarestorage.com' : undefined);
  const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
  const { body, contentType } = await fetchPublic(source, { limit: 5_000_000, types: /^image\/(jpeg|png|webp|gif|avif)(;|$)/i });
  const storageUrl = new URL(baseUrl);
  if (!['http:', 'https:'].includes(storageUrl.protocol)) throw new Error('Invalid thumbnail public URL');
  const key = 'thumbnails/' + contentId;
  const s3 = new S3Client({
    endpoint,
    forcePathStyle: Boolean(process.env.S3_ENDPOINT),
    region: process.env.S3_REGION || (r2 && !process.env.S3_ENDPOINT ? 'auto' : 'us-east-1'),
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
  });
  try {
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }), { abortSignal: AbortSignal.timeout(10000) });
  } finally {
    s3.destroy();
  }
  return baseUrl.replace(/\/$/, '') + '/' + key;
}

export async function downloadBuffer(url: string): Promise<Buffer> {
  return (await fetchPublic(url, { limit: 5_000_000, types: /^image\/(jpeg|png|webp|gif|avif)(;|$)/i })).body;
}
