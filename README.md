# AI Bookmark Saver

A full-stack bookmark manager with AI-powered content extraction and semantic search. Save URLs from YouTube, Twitter, Instagram, Reddit, and the web — AI extracts title, summary, topics, and thumbnail, then makes everything searchable.

## Architecture

- **Next.js 16** (App Router, React 19)
- **PostgreSQL** + **Prisma** — user data, bookmarks, content cache
- **Redis** + **BullMQ** — async job queue for AI processing
- **Qdrant** — vector database for semantic search (self-hosted via Docker)
- **Google Gemini AI** — content extraction & embeddings
- **Apify** — Twitter/Instagram scraping
- **S3-compatible storage** — SeaweedFS locally and Cloudflare R2 for hosted thumbnails

## Local setup

Use Node.js 24, npm, and Docker Compose. The web app and worker run on the host. Compose runs the services below on loopback with volumes and a network scoped to `ai-bookmark`.

| Service | Local address |
|---------|---------------|
| Web app | `http://127.0.0.1:3037` |
| PostgreSQL | `127.0.0.1:15437` (database and role `ai_bookmark`) |
| Redis | `127.0.0.1:16397` (logical database 1) |
| Qdrant | `http://127.0.0.1:16337` |
| S3 thumbnail storage | `http://127.0.0.1:18337` (bucket `ai-bookmark-thumbnails`) |

1. Copy `.env.example` to `.env`. Set `AUTH_SECRET` to the output of `openssl rand -hex 32`. For a fresh local database, set `BOOKMARK_DB_PASSWORD` and use the same value in `DATABASE_URL`. The database password is initialized when the Docker volume is first created.
2. Start the services and initialize the development database.

   ```bash
   docker compose up -d --wait
   npm ci
   npm run db:generate
   npm run db:push
   ```

3. Run the web app and worker in separate terminals.

   ```bash
   npm run dev -- --hostname 127.0.0.1 --port 3037
   npm run worker
   ```

4. Open `http://127.0.0.1:3037` and use email/password registration. Use `docker compose stop` to stop the Docker services and retain their data.

The thumbnail store is unauthenticated and intended for loopback development. `S3_ENDPOINT` enables this local store. For Cloudflare R2, remove it and set `R2_ACCOUNT_ID` and the other `R2_*` values for your bucket.

## API keys

| Service | Used for |
|---------|----------|
| Google OAuth | Optional Google sign-in |
| Gemini API | AI extraction and semantic search. The existing extractors still need a migration off the retired `gemini-2.0-flash` model. |
| Apify | X and Instagram extraction |
| Cloudflare R2 | Optional hosted thumbnail storage |
| Reddit user agent | Optional override via `REDDIT_USER_AGENT` |

### Getting Google OAuth Credentials

1. Go to [console.cloud.google.com](https://console.cloud.google.com)
2. Create a project → APIs & Services → Credentials → OAuth 2.0 Client ID
3. Set authorized redirect URI to `http://127.0.0.1:3037/api/auth/callback/google`
4. Copy Client ID and Secret to `.env`

### Getting Gemini API Key

1. Go to [aistudio.google.com](https://aistudio.google.com)
2. Click Get API Key → Create API key
3. Copy to `.env` as `GEMINI_API_KEY`

### Getting Apify Token

1. Sign up at [apify.com](https://apify.com)
2. Go to Settings → API Token → Copy
3. The free tier is sufficient for testing

### Setting Up R2 (or any S3-compatible storage)

1. In Cloudflare Dash, create an R2 bucket named `thumbnails`
2. Create an R2 token with Object Read/Write permissions
3. Copy Account ID, Access Key, Secret Key, and bucket name to `.env`
4. Set `R2_PUBLIC_URL` to your bucket's public URL (e.g., `https://thumbnails.your-domain.com`)

## Scripts

```bash
npm run dev        # Next.js dev server
npm run worker     # BullMQ worker (tsx watch)
npm run build      # Production build
npm run start      # Production server
npm run lint       # ESLint
npm run db:generate  # Prisma client
npm run db:push     # Push schema (dev)
npm run db:migrate  # Run migrations
npm run db:studio   # Prisma Studio
```

## Project Structure

```
app/
├── (auth)/           # Login & register pages
├── (dashboard)/      # Protected dashboard pages
│   ├── page.tsx      # All bookmarks
│   ├── search/       # Semantic search
│   └── collections/  # Collection view
└── api/
    ├── auth/         # NextAuth + registration
    ├── bookmarks/    # CRUD + search + status
    └── collections/  # Collection CRUD

lib/
├── db.ts             # Prisma client singleton
├── queue.ts          # BullMQ queue
├── storage.ts        # S3-compatible thumbnail storage
├── embeddings.ts      # Gemini embedding generation
├── pinecone.ts        # Qdrant vector DB operations
├── url-pipeline/     # URL extraction, redirect resolution, SSRF validation, classification
│   ├── index.ts
│   ├── extract-url.ts
│   ├── resolve-redirects.ts
│   └── classify-url.ts
├── url-validator.ts
└── extractors/       # Platform-specific content extractors
    ├── web.ts
    ├── youtube-video.ts
    ├── youtube-channel.ts
    ├── twitter.ts
    ├── instagram.ts
    └── reddit.ts

worker/
├── index.ts          # BullMQ worker entry
├── processor.ts      # Content extraction job handler
└── pinecone-worker.ts # Vector upsert job handler

prisma/schema.prisma  # Database schema
```
