import { generateContent } from '../gemini';
import { ContentUnavailable, fetchPublic } from '../url-validator';
import type { ClassifiedUrl } from '../url-pipeline/classify-url';
import { parseGeminiJson } from '../gemini-helpers';
import type { BookmarkAIResult } from '../gemini-helpers';

const REDDIT_USER_AGENT = process.env.REDDIT_USER_AGENT ?? 'BookmarkApp/1.0 (by /u/yourusername)';

interface Listing<T> {
  data?: { children?: { data: T }[] };
}

interface Community {
  display_name?: string;
  title?: string;
  public_description?: string;
  description?: string;
  subscribers?: number;
  icon_img?: string;
  community_icon?: string;
}

async function fetchRedditJson<T>(url: string): Promise<T> {
  const response = await fetchPublic(url, { userAgent: REDDIT_USER_AGENT, accept: 'application/json', types: /json/i });
  return JSON.parse(response.body.toString('utf8'));
}

export async function extractRedditThread(classifiedUrl: ClassifiedUrl & { platform: 'reddit'; resource: 'thread'; valid: true }): Promise<BookmarkAIResult> {
  type Post = { title?: string; subreddit?: string; author?: string; selftext?: string; url?: string; score?: number; num_comments?: number; thumbnail?: string; body?: string };
  const data = await fetchRedditJson<Listing<Post>[]>(classifiedUrl.normalised + '.json?limit=15&raw_json=1');

  const post = data[0]?.data?.children?.[0]?.data;
  const comments = data[1]?.data?.children?.slice(0, 15)
    .map(c => c.data)
    .filter((c): c is Post & { body: string } => Boolean(c.body && c.body !== '[deleted]' && c.body !== '[removed]'));

  if (!post) throw new ContentUnavailable('Reddit post not found or removed');

  const threadText = `
Title: ${post.title}
Subreddit: r/${post.subreddit}
Author: u/${post.author}
Post content: ${post.selftext || '[link post — no text body]'}
URL linked: ${post.url !== classifiedUrl.normalised ? post.url : ''}
Score: ${post.score} upvotes | ${post.num_comments} comments

Top comments:
${comments?.map((c, i) => `[Comment ${i+1}] u/${c.author}: ${c.body.slice(0, 500)}`).join('\n\n') ?? 'No comments'}
  `.trim();

  const result = await generateContent({
    contents: [{
      role: 'user',
      parts: [{
        text: `You are analyzing a Reddit thread. Here is the content:

---
${threadText}
---

Return a JSON object with exactly these fields:
- title: string (the post title)
- summary: string (3-5 sentences covering the main post, its argument or question, and key discussion points from comments)
- key_topics: string[] (5-10 topics, concepts, or subjects discussed)
- category: string (pick exactly ONE: Technology | Science | Health | Finance | Business | Design | Education | Entertainment | News | Food | Travel | Sports | Philosophy | History | Art | Other)
- content_type: string ("Reddit Thread" | "AMA" | "Discussion" | "Question" | "Link Share" | "News")
- author: string (u/${post.author})
- searchable_context: string (all specific names, techniques, tools, products, arguments, notable comment perspectives — optimised for semantic search)
- thumbnail_url: string | null (post thumbnail URL if it's an image/link post: "${post.thumbnail && !['self','default','nsfw',''].includes(post.thumbnail) ? post.thumbnail : ''}" — use null if not a valid image URL)

Return ONLY valid JSON.`
      }]
    }]
  });

  return { ...parseGeminiJson(result), source_text: threadText };
}

export async function extractRedditSubreddit(classifiedUrl: ClassifiedUrl & { platform: 'reddit'; resource: 'subreddit'; valid: true }): Promise<BookmarkAIResult> {
  const aboutData = await fetchRedditJson<{ data?: Community }>(classifiedUrl.normalised + '/about.json');

  const sub = aboutData?.data;
  if (!sub) throw new ContentUnavailable('Subreddit not found or banned');

  const subText = `
Subreddit: r/${sub.display_name}
Title: ${sub.title}
Description: ${sub.public_description}
Extended description: ${sub.description?.slice(0, 1000)}
Members: ${sub.subscribers?.toLocaleString()}
  `.trim();

  const result = await generateContent({
    contents: [{ role: 'user', parts: [{
      text: `Analyze this Reddit subreddit and return a JSON object:

---
${subText}
---

Fields:
- title: "r/${sub.display_name}"
- summary: 3-5 sentences about what this subreddit is, what gets posted, who it's for
- key_topics: string[] (5-10 topics)
- category: string (pick exactly ONE: Technology | Science | Health | Finance | Business | Design | Education | Entertainment | News | Food | Travel | Sports | Philosophy | History | Art | Other)
- content_type: "Subreddit"
- author: "r/${sub.display_name}"
- searchable_context: dense paragraph with community focus, typical post types, related communities
- thumbnail_url: "${sub.icon_img || sub.community_icon || null}"

Return ONLY valid JSON.`
    }]}]
  });

  return parseGeminiJson(result);
}

export async function extractRedditUser(normalisedUrl: string): Promise<BookmarkAIResult> {
  // Extract username from URL like /u/username
  const match = normalisedUrl.match(/\/u\/([^/]+)/);
  const username = match?.[1] ?? 'unknown';

  const profileData = await fetchRedditJson<{ data?: {
    karma?: number; created_utc?: number; has_verified_email?: boolean; subreddit?: Community;
  } }>(normalisedUrl + '/about.json');

  const user = profileData.data;
  if (!user) throw new ContentUnavailable('Reddit user not found');

  const result = await generateContent({
    contents: [{ role: 'user', parts: [{
      text: `Analyze this Reddit user profile:
Username: u/${username}
Karma: ${user?.karma ?? 'unknown'}
Cake day: ${user?.created_utc ? new Date(user.created_utc * 1000).toLocaleDateString() : 'unknown'}
Has_verified_email: ${user?.has_verified_email ?? false}
${user?.subreddit ? `Subreddit: r/${user.subreddit.display_name}, title: ${user.subreddit.title}, description: ${user.subreddit.public_description}` : ''}

Return a JSON object:
- title: "u/${username}"
- summary: 2-3 sentences about this Reddit user
- key_topics: string[] (5-10 topics based on their activity)
- category: string (pick ONE: Technology | Science | Health | Finance | Business | Design | Education | Entertainment | News | Food | Travel | Sports | Philosophy | History | Art | Other)
- content_type: "Reddit User"
- author: "u/${username}"
- searchable_context: profile facts actually present in the provided data
- thumbnail_url: "${user?.subreddit?.icon_img ?? null}"

Return ONLY valid JSON.`
    }]}]
  });

  return parseGeminiJson(result);
}
