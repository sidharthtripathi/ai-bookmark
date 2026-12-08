# AI Bookmark Saver audit

Reviewed December 8, 2026, at commit `2332ccd`. The application organizes personal bookmarks and is designed to enrich them with AI and make them searchable by meaning. New enrichment is blocked by a retired Gemini model. Semantic search has separate embedding and Qdrant compatibility issues, and manual retry fails on a database uniqueness constraint.

## What it does

- Next.js serves a signed-in dashboard with bookmarks, collections, personal notes, tags, and platform filters. Auth.js supports email/password and Google sign-in. PostgreSQL stores accounts, collections, bookmarks, and a shared cache keyed by normalized URL. [Data model](prisma/schema.prisma) · [Authentication](auth.ts) · [Dashboard](app/(dashboard)/page.tsx)
- The save API extracts a URL from pasted text, resolves redirects, classifies it as YouTube, X, Instagram, Reddit, or generic web content, and enqueues a Redis/BullMQ job for a new URL. A separate worker extracts content, generates titles, summaries and topics with Gemini, optionally uploads a thumbnail to S3-compatible storage, and generates an embedding. Completed cached content can be reused across users, with a separate vector entry per bookmark. [Save API](app/api/bookmarks/route.ts) · [URL pipeline](lib/url-pipeline/index.ts) · [Worker](worker/processor.ts)
- Search embeds the query with Gemini, asks Qdrant for up to 20 user-filtered matches, and loads the corresponding bookmarks from PostgreSQL. Docker Compose supplies local PostgreSQL, Redis, Qdrant, and SeaweedFS. The web process and worker run separately. [Search API](app/api/bookmarks/search/route.ts) · [Vector client](lib/pinecone.ts) · [Local services](docker-compose.yml)

## What is broken

These findings come from code inspection and published service contracts. Local command results are listed below.

| Priority | Finding | Impact and evidence |
| --- | --- | --- |
| Blocker | All extractors use retired Gemini 2.0 Flash | Every extraction path calls `gemini-2.0-flash`, including the generic web fallback. Google lists June 1, 2026 as the shutdown date. New bookmarks cannot complete the intended enrichment flow through that endpoint. [Extractors](lib/extractors) · [Google model lifecycle](https://ai.google.dev/gemini-api/docs/deprecations) |
| Blocker | Embedding requests and Qdrant disagree | The code uses `gemini-embedding-2-preview`, which Google routes to `gemini-embedding-2`. The request sends an unsupported `taskType` and omits output dimensionality. Successful default embeddings have 3,072 dimensions, while the app provisions Qdrant for 1,536. Both indexing and search depend on this contract. [Embedding code](lib/embeddings.ts) · [Qdrant code](lib/pinecone.ts) · [Google model lifecycle](https://ai.google.dev/gemini-api/docs/deprecations) · [Embedding documentation](https://ai.google.dev/gemini-api/docs/embeddings) |
| Blocker | Bookmark IDs are invalid Qdrant point IDs | Prisma generates CUID strings and sends them directly as point IDs for upsert and delete. Qdrant accepts UUIDs or unsigned 64-bit integers. Fixing dimensions alone leaves indexing broken. [Schema](prisma/schema.prisma) · [Vector client](lib/pinecone.ts) · [Qdrant point IDs](https://qdrant.tech/documentation/concepts/points/) |
| High | Retry and repeated saves can hit duplicate-key errors | Manual retry inserts a second `ProcessedContent` record with the existing unique URL before it can enqueue anything. Saving the same URL from a different account while its shared record is pending or failed also tries to insert a duplicate. Concurrent first saves can race on the same constraint. [Retry API](app/api/bookmarks/[id]/retry/route.ts) · [Save API](app/api/bookmarks/route.ts) · [Schema](prisma/schema.prisma) |
| High | Queue and database writes can disagree | Save enqueues work before creating the bookmark. If the worker reads the content before that insert, its snapshot may omit the new bookmark during indexing. A queue failure can leave a pending cache record behind. The worker marks records done before indexing, then changes them to failed if indexing throws. BullMQ retries the whole job, including extraction. [Save API](app/api/bookmarks/route.ts) · [Worker](worker/processor.ts) · [Queue](lib/queue.ts) |
| High | The production worker script points to a missing build artifact | `npm run worker:prod` expects `dist/worker/index.js`. The checkout has no worker build script or tracked artifact. The documented development worker uses `tsx watch`. [Scripts](package.json) · [Setup](README.md) |
| High | Outbound URL protection is incomplete | Application-side checks do not verify resolved addresses, and some worker fetches follow redirects automatically. Enforce outbound destination policy at connection time and on every redirect before exposing the service to untrusted users. [URL validator](lib/url-validator.ts) · [Web extractor](lib/extractors/web.ts) · [Storage](lib/storage.ts) |
| Medium | Live updates omit completion | The stream sends active and failed bookmarks. The grid only uses the messages to merge failed cards, so a processing card can linger after completion until data is fetched again. The retry button also ignores HTTP error status. [Stream](app/api/bookmarks/stream/route.ts) · [Grid](components/BookmarkGrid.tsx) |
| Medium | Search can hang or show stale results | The search page lacks error cleanup and does not cancel or sequence requests. A failed fetch or JSON parse can leave loading set, and an older response can replace newer results. Collection edits and deletions also leave Qdrant collection filters stale because only PostgreSQL changes. [Search UI](app/(dashboard)/search/page.tsx) · [Bookmark API](app/api/bookmarks/[id]/route.ts) · [Collection API](app/api/collections/[id]/route.ts) |
| Medium | The dashboard exposes only the first 20 bookmarks per filter | The listing API defaults to 20 and returns pagination metadata, but the dashboard hook requests the first page and the UI has no page controls. Email/password registration also skips creating the default General collection that Auth.js creates for adapter-managed users. [Dashboard hook](lib/hooks.ts) · [List API](app/api/bookmarks/route.ts) · [Registration](app/api/auth/register/route.ts) · [Auth.js event](auth.ts) |

## What costs money

USD list prices and allowances were checked December 8, 2026. Actual charges depend on account plans, model selection, and usage. The repository supplies no billing history or traffic data.

| Service | What drives charges |
| --- | --- |
| Gemini generation | Each attempt to enrich uncached content can send text or media to Gemini. Generic web extraction can make a second generation request on fallback. Budget input and output tokens at the replacement model's rates once the retired model is migrated. [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| Gemini embeddings | Each processed URL generates a document embedding with text and an optional image. Every nonempty debounced search sends a text embedding request. Gemini Embedding 2 lists a free tier and paid standard rates of $0.20 per million text input tokens and about $0.00012 per image. For example, 10,000 queries averaging 50 billed tokens would cost about $0.10 at the paid text rate, excluding document embedding and generation. [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing#gemini-embedding-2) |
| Apify | X and Instagram run Actors per extraction attempt, before Gemini finishes. The free plan includes $5/month of usage credit. Instagram actor listings start at $1 per 1,000 posts and $1.60 per 1,000 profiles. Check the configured X Actor and account for applicable event, platform, or plan charges. [Apify plans](https://apify.com/pricing) · [X Actor link](https://apify.com/quacker/twitter-scraper) · [Instagram post Actor](https://apify.com/apify/instagram-post-scraper) · [Instagram profile Actor](https://apify.com/apify/instagram-profile-scraper) |
| Cloudflare R2 | Optional hosted thumbnail storage. Standard includes 10 GB-month, 1 million Class A operations, and 10 million Class B operations per month. Published overage rates are $0.015/GB-month, $4.50 per million Class A operations, and $0.36 per million Class B operations. Internet egress is free. Uploads and image reads consume operations, and bookmark deletion leaves thumbnail objects in storage. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [Upload code](lib/storage.ts) · [Delete API](app/api/bookmarks/[id]/route.ts) |
| Hosting and local infrastructure | The Next.js app, always-running worker, PostgreSQL, Redis, Qdrant, and local SeaweedFS use host compute, disk, and network. A hosted setup may add managed service, storage, and backup charges. The supplied stack does not require Pinecone or a hosted vector plan. Google OAuth is optional and has no metered workload in this code. [Compose](docker-compose.yml) · [Dependencies](package.json) · [Auth configuration](auth.ts) |

The largest avoidable usage comes from whole-job retries, search-as-you-type, and retained thumbnails. A failed processing job can run up to three attempts, repeating Apify work even if Gemini or vector indexing is the failing step. Each open bookmark grid also triggers roughly 30 database polls per minute via its status stream. Save and search have no application-level usage quota, so authenticated traffic can increase provider usage directly. [Queue](lib/queue.ts) · [Search page](app/(dashboard)/search/page.tsx) · [Status stream](app/api/bookmarks/stream/route.ts)

## Verification

| Check | Result |
| --- | --- |
| `npm ci --no-audit --no-fund` | Passed with registry access. Node 26.14.0 emitted a Prisma Studio engine warning. The project documents Node 24. |
| `npm run db:generate` | Passed with access to Prisma's engine download. |
| `npm run build` | Passed with network access. The restricted attempt failed while fetching Geist and Geist Mono from Google Fonts. |
| `./node_modules/.bin/tsc --noEmit --incremental false` | Passed after Prisma Client generation. |
| `npm run lint` | Failed with 36 errors and 15 warnings. Errors are primarily explicit `any` types, plus a prohibited `require()` in the URL validator. |
| `docker compose config --quiet` | Passed. This validates Compose configuration only. |

The checkout has no test script or dedicated test suite. Docker daemon access was unavailable in the sandbox. The audit did not start services, change the database, or make live Gemini, Apify, or R2 requests.
