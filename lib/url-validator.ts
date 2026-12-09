import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) blocked.addSubnet(address, prefix);
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
] as const) blocked.addSubnet(address, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export class ContentUnavailable extends Error {}

function checkUrl(input: string) {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      [...url.searchParams.keys()].some(key => /^(token|access_token|key|signature|sig|code|x-amz-.+)$/i.test(key))) {
    throw new ContentUnavailable('URL cannot be retrieved anonymously');
  }
  return url;
}

export async function fetchPublic(input: string, options: { limit?: number; accept?: string; userAgent?: string; types?: RegExp } = {}) {
  let url = checkUrl(input);
  const signal = AbortSignal.timeout(15000);
  const limit = options.limit ?? 2_000_000;
  for (let hops = 0; hops < 6; hops++) {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const family = isIP(hostname);
    const addresses = family ? [{ address: hostname, family }] : await lookup(hostname, { all: true });
    if (!addresses.length || addresses.some(({ address, family }) =>
      family === 4 ? blocked.check(address) : !globalV6.check(address, 'ipv6') || blocked.check(address, 'ipv6')
    )) throw new ContentUnavailable('Destination is outside the public internet');

    const target = addresses[0];
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request(url, {
        agent: false,
        family: target.family,
        lookup: (_host, _options, callback) => callback(null, target.address, target.family),
        signal,
        headers: { 'user-agent': options.userAgent ?? 'AI Bookmark Saver/1.0', accept: options.accept ?? '*/*' },
      }, resolve);
      req.on('error', reject);
      req.end();
    });
    const status = response.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
      response.destroy();
      url = checkUrl(new URL(response.headers.location, url).href);
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      if (status >= 500 || status === 429) throw new Error('Source temporarily unavailable (' + status + ')');
      throw new ContentUnavailable('Public content unavailable (' + status + ')');
    }
    const contentType = response.headers['content-type'] ?? '';
    if (options.types && !options.types.test(contentType)) {
      response.destroy();
      throw new ContentUnavailable('Unsupported content type');
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response) {
      bytes += chunk.length;
      if (bytes > limit) throw new ContentUnavailable('Source exceeds the download limit');
      chunks.push(chunk);
    }
    return { body: Buffer.concat(chunks), url: url.href, contentType };
  }
  throw new ContentUnavailable('Too many redirects');
}
