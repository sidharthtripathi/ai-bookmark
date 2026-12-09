# AI Bookmark Saver

Save a link and search for what you remember later. The app saves first, then retrieves public content in the background. Saves of the same normalized resource share one processing record. Unavailable links remain searchable by URL, notes, and tags. Search combines keyword matches with semantic passage matches when Gemini is configured.

## Local setup

Use Node.js 24, npm, and Docker Compose. From the project root:

1. Copy `.env.example` to `.env` if you have no local environment file. Generate an auth secret with `openssl rand -hex 32`. Set `AUTH_SECRET` to that value. The checked-in infrastructure defaults work with Compose. If you choose a different password for a fresh database, set it in both `BOOKMARK_DB_PASSWORD` and `DATABASE_URL`. An existing database volume retains its original password.
2. Start the backing services and set up the development database.

   ```bash
   docker compose up -d --wait
   npm ci
   npm run db:generate
   npm run db:push
   ```

3. Run the web server and worker in separate terminals.

   ```bash
   npm run dev -- --hostname 127.0.0.1 --port 3037
   ```

   ```bash
   npm run worker
   ```

4. Open http://127.0.0.1:3037 and register with email and password. Use `docker compose stop` to stop the services while retaining their data.

## Which credentials do I need?

| Feature | Configuration |
|---|---|
| Save links and search available text by keyword | No external API keys. Use the required settings at the top of `.env.example`. |
| Semantic search and YouTube video enrichment | `GEMINI_API_KEY`. Optionally override `GEMINI_GENERATION_MODEL`. The default is Gemini 3.5 Flash-Lite with Gemini Embedding 2 for search. |
| Public Instagram posts and profiles, and X fallback/profile extraction | `APIFY_API_TOKEN`. For Instagram videos, the worker uses a subtitle file if the source supplies one. Set `INSTAGRAM_TRANSCRIBE=true` and install `ffmpeg` on the worker to transcribe bounded video downloads with Gemini. The worker sends the audio for transcription. Alternatively, set `INSTAGRAM_TRANSCRIBE=apify` to request the Reel actor’s metered transcript add-on. |
| Grok for public X posts | Optional `XAI_API_KEY`. The worker accepts Grok results only when the response cites the requested post ID. The Apify path remains available as fallback when configured. |
| Google login | Set both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The local redirect URI is `http://127.0.0.1:3037/api/auth/callback/google`. |
| Authenticated Qdrant | Optional `QDRANT_API_KEY`. The local Compose service needs no key. |

## Thumbnail storage

Set one storage configuration. Local SeaweedFS is preconfigured in the template. `THUMBNAIL_STORAGE=none` disables thumbnail uploads.

| Backend | Settings |
|---|---|
| Local SeaweedFS | Use the supplied `S3_*` values and the local bucket. |
| Cloudflare R2 | Set `S3_ENDPOINT` to the R2 account endpoint, `S3_REGION=auto`, and set the bucket, two access keys, and the public bucket URL. |
| AWS S3 | Clear `S3_ENDPOINT`. Set region, bucket, and public base URL. Supply credentials via the worker’s AWS role or set the two access keys. |

Existing `R2_*` settings are accepted as fallbacks. For an existing checkout, keep the values in your local `.env` and use the template when adding optional providers. The updated worker builds the new passage index from stored text for previously processed bookmarks when Gemini is enabled.

## Checks and runtime

- `npm test` runs bookmark, normalization, search-text, and URL safety tests.
- `npx tsc --noEmit` runs the type check.
- `npm run build` builds the web app. Use `npm run start` for the web process and `npm run worker:prod` for the worker process.
- PostgreSQL stores shared content and per-user bookmarks. Redis and BullMQ run enrichment. Qdrant stores semantic passage vectors. Thumbnail storage uses the S3 API.
