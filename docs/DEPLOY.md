# Deploying QUORUM

QUORUM is a stateless HTTP service plus a static client. It runs unchanged as one Vercel Function or as a plain Node process. All state lives in the store you configure, so the store is the one decision that matters.

## Choosing a store

| Store | How to get it | Use it for |
|---|---|---|
| **PostgreSQL** (recommended) | Vercel → *Storage* → *Create Database* → **Neon** (sets `DATABASE_URL`), or any Postgres URL | Real use. No per-operation quotas; every poll is a cheap indexed read. |
| **Redis** | Vercel → *Storage* → **Upstash for Redis** (sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`) | Real use. Each poll and each write is one Redis command, so check your plan's monthly command allowance. |
| **Vercel Blob** | Vercel → *Storage* → *Blob*, private (sets `BLOB_READ_WRITE_TOKEN`) | A stopgap only. Every command is a Blob write, and a polling game makes many reads; the Hobby allowance runs out after a handful of matches. `/api/health` says so in its `warning` field. |
| Local files | nothing (`DATA_DIR`, default `data/`) | One Node process on one machine. On Vercel this would keep state inside a single function instance and lose it, so `/api/health` warns about that too. |

The order of preference when several are configured is Postgres → Redis → Blob → files. The schema is created automatically on first use (`migrations/001_init.sql` documents it).

## Vercel

The repository is ready as it is. `vercel.json` sets the install command and runs `scripts/vercel-build.mjs`, which writes a [Build Output API](https://vercel.com/docs/build-output-api) directory:

```
.vercel/output/static/                    the client
.vercel/output/functions/api/index.func/  one bundled Node 22 function (index.mjs) for every /api/* route
.vercel/output/config.json                security headers, /api/* → the function, SPA fallback
```

The function is bundled with esbuild into a single ES module, so it does not depend on how the platform compiles TypeScript.

**From GitHub (automatic deploys on every push).**
1. Push this folder to a GitHub repository.
2. Vercel → *Add New…* → *Project* → import the repository. Keep the detected settings (the framework is *Other*; the build and install commands come from `vercel.json`).
3. *Storage* → create a **Neon** Postgres database (or Upstash Redis) and connect it to the project, for all environments.
4. Redeploy. Open `https://<project>.vercel.app/api/health` and check that `store` is `postgres` (or `redis`) and that there is no `warning`.

**From your computer.**
```bash
npm ci
npx vercel link            # create or choose the project
# connect a Neon or Upstash store to the project in the dashboard, then:
npx vercel deploy --prod
```
To upload exactly what you tested locally: `npm run build:vercel && npx vercel deploy --prebuilt --prod`.

**Test the Vercel artefact locally.** `npm run build:vercel && node scripts/vercel-emulate.mjs 3000` serves `.vercel/output` with the same routes and runs the bundled function. Set `DATABASE_URL` (or the Redis variables) to point it at a real store. The browser test can drive it: `SERVER=vercel node tests/browser/e2e.mjs`.

**Settings worth knowing.** The function allows 30 s per request; real requests take milliseconds. Deployment Protection (Vercel Authentication) is on by default for preview URLs: players need the production URL, or protection switched off for previews.

## Any Node host (Docker, Fly.io, Render, Railway, a VM)

```bash
npm ci && npm run build
DATABASE_URL=postgres://… PORT=8080 node dist/server.js
```
`Dockerfile`, `fly.toml` and `render.yaml` are included. With Postgres or Redis you may run as many instances as you like behind any load balancer; nothing needs to be sticky. With the file store, run exactly one instance.

## Environment variables

| Variable | Meaning |
|---|---|
| `DATABASE_URL` / `POSTGRES_URL` | PostgreSQL connection string. Add `PGSSL=require` for hosts with self-signed certificates (Neon URLs already include `sslmode=require`). |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) | Upstash Redis REST endpoint and token. `REDIS_PREFIX` (default `quorum:`) namespaces the keys. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob store (stopgap). `BLOB_PREFIX` defaults to `quorum/`. |
| `DATA_DIR` | File store directory (default `data/`). |
| `PORT` | Node server port (default 8080). |
| `TRUST_PROXY` | `1` to take the client IP from `X-Forwarded-For` (the Vercel entry always does). |

## Data retention

Nothing is deleted automatically. Rooms, logs, notes, histories, ratings, designs and reports accumulate in the store. Before a public launch, decide on a policy (for example: delete finished rooms' notes after 30 days and abandoned lobbies after a day) and run it as a scheduled job against the `kv` table.

## Health

`GET /api/health` → `{ ok, store, warning?, now }`.
