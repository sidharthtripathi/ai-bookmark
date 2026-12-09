import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { ContentUnavailable, fetchPublic } from '../url-validator';

export async function extractWebPage(url: string) {
  const response = await fetchPublic(url, { accept: 'text/html', types: /^(text\/html|application\/xhtml\+xml)/i });
  const dom = new JSDOM(response.body.toString('utf8'), { url: response.url });
  try {
    const document = dom.window.document;
    if (document.querySelector('input[type="password"]') || document.querySelector('[itemprop="isAccessibleForFree"][content="false"]')) {
      throw new ContentUnavailable('Page requires access');
    }
    const metadata = (property: string) =>
      document.querySelector<HTMLMetaElement>('meta[property="' + property + '"], meta[name="' + property + '"]')?.content;
    const title = metadata('og:title') ?? document.title;
    const thumbnail = metadata('og:image');
    const description = metadata('og:description') ?? metadata('description');
    const products: string[] = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(script.textContent ?? '');
        for (const node of [data, ...[data].flat().flatMap(item => item?.['@graph'] ?? [])].flat()) {
          if (![node?.['@type']].flat().includes('Product')) continue;
          const offers = [node.offers].flat().filter(Boolean).map(offer => [offer.price, offer.priceCurrency].filter(Boolean).join(' '));
          products.push([node.name, node.brand?.name ?? node.brand, node.description, ...offers].filter(value => typeof value === 'string').join('\n'));
        }
      } catch { /* Ignore malformed optional structured metadata. */ }
    }
    const article = new Readability(document).parse();
    const text = [products.join('\n'), article?.textContent?.trim(), description].filter(Boolean).join('\n').slice(0, 50000);
    if (text.length < 80 && !products.length) throw new ContentUnavailable('No readable public content');
    return {
      title: (title || article?.title || new URL(url).hostname).slice(0, 400),
      summary: (description || article?.excerpt || text).trim().slice(0, 350),
      key_topics: [],
      category: products.length ? 'Product' : 'Web',
      content_type: products.length ? 'Product' : 'Article',
      author: article?.byline ?? null,
      searchable_context: '',
      source_text: text,
      thumbnail_url: thumbnail ? new URL(thumbnail, response.url).href : null,
    };
  } finally {
    dom.window.close();
  }
}
