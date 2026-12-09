import { createHash } from 'node:crypto';

const STOP_WORDS = new Set(['a', 'an', 'the', 'to', 'of', 'and', 'for', 'is', 'that', 'it', 'i', 'me', 'my', 'remember', 'find', 'can', 'do', 'with', 'in', 'on']);

export function searchTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words.filter(word => !STOP_WORDS.has(word)))].slice(0, 12);
}

export function passagesFromText(text: string): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean).slice(0, 5000);
  const passages: string[] = [];
  for (let index = 0; index < words.length; index += 200) {
    passages.push(words.slice(index, index + 230).join(' ').slice(0, 4000));
    if (index + 230 >= words.length) break;
  }
  return passages;
}

export function pointId(contentId: string, index: number): string {
  const hash = createHash('sha256').update(contentId + '/' + index).digest('hex');
  return [hash.slice(0, 8), hash.slice(8, 12), '4' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-');
}
