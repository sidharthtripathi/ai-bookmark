import { extractWebPage } from './web';

export async function extractYouTubeChannel(url: string) {
  return { ...await extractWebPage(url), content_type: 'YouTube Channel' };
}
