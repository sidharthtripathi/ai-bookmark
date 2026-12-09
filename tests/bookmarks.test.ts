import assert from 'node:assert/strict';
import test from 'node:test';
import { processRawInput } from '../lib/url-pipeline';
import { passagesFromText, pointId, searchTerms } from '../lib/search-text';

test('an unsupported social URL can be saved without contacting the source', async () => {
  const result = await processRawInput('https://www.instagram.com/accounts/login/');
  assert.equal(result.valid, true);
  if (result.valid) assert.equal(result.resource, 'link');
});

test('tracking parameters and fragments do not create another article resource', async () => {
  const a = await processRawInput('https://example.com/tool?product=1&utm_source=x#details');
  const b = await processRawInput('https://example.com/tool?product=1');
  assert.deepEqual(a, b);
});

test('search passages retain a named tool mentioned well into the source', () => {
  const text = 'Other material. '.repeat(400) + 'PixCut is a free background remover.';
  assert.ok(passagesFromText(text).some(passage => passage.includes('PixCut')));
  assert.deepEqual(searchTerms('I remember a free background-removal tool'), ['free', 'background', 'removal', 'tool']);
});

test('point IDs are stable UUIDs and differ by resource and passage', () => {
  assert.match(pointId('resource', 0), /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.equal(pointId('resource', 0), pointId('resource', 0));
  assert.notEqual(pointId('resource', 0), pointId('resource', 1));
});

test('known URL variants share the same YouTube and X resource', async () => {
  const watch = processRawInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const short = processRawInput('https://www.youtube.com/shorts/dQw4w9WgXcQ');
  assert.equal(watch.valid && watch.normalised, short.valid && short.normalised);
  const x = processRawInput('https://x.com/example/status/123');
  const alternate = processRawInput('https://twitter.com/i/web/status/123');
  assert.equal(x.valid && x.normalised, alternate.valid && alternate.normalised);
});

test('public fetch rejects local addresses and credential-bearing URLs', async () => {
  const { ContentUnavailable, fetchPublic } = await import('../lib/url-validator');
  await assert.rejects(fetchPublic('http://127.0.0.1/'), ContentUnavailable);
  await assert.rejects(fetchPublic('http://[::1]/'), ContentUnavailable);
  await assert.rejects(fetchPublic('https://example.com/?access_token=example'), ContentUnavailable);
});

test('Grok enrichment requires a citation to the requested post', async () => {
  const { extractPostWithGrok } = await import('../lib/extractors/grok');
  const classified = processRawInput('https://x.com/example/status/123');
  if (!classified.valid || classified.platform !== 'twitter' || classified.resource !== 'tweet') assert.fail('expected a post');

  const originalKey = process.env.XAI_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.XAI_API_KEY = 'test-only';
  try {
    let citedId = '456';
    globalThis.fetch = async () => Response.json({
      output: [{
        content: [{
          type: 'output_text',
          annotations: [{ url: 'https://x.com/example/status/' + citedId }],
          text: JSON.stringify({
            title: 'Post', summary: 'Example', key_topics: [], category: 'Other', content_type: 'Post',
            author: null, searchable_context: 'A detail from the correct post', thumbnail_url: null,
          }),
        }],
      }],
    });
    assert.equal(await extractPostWithGrok(classified), null);
    citedId = '123';
    assert.equal((await extractPostWithGrok(classified))?.title, 'Post');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = originalKey;
  }
});
