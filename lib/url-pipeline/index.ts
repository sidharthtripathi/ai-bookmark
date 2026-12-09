import { extractUrl } from './extract-url';
import { classifyUrl, type ClassifiedUrl } from './classify-url';

export type { ClassifiedUrl };

export function processRawInput(rawInput: string): ClassifiedUrl {
  const extracted = extractUrl(rawInput);
  if (!extracted) return { valid: false, reason: 'no_url_found' };

  const url = new URL(extracted);
  if (url.username || url.password) return { valid: false, reason: 'url_contains_credentials' };
  url.hash = '';
  const classified = classifyUrl(url.href);
  if (classified.valid) return classified;

  return { valid: true, platform: 'web', resource: 'link', normalised: url.href };
}
