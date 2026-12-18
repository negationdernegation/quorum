// Self-hosted entry: one Node process serving the built client and the same HTTP API that
// runs on Vercel. Storage: DATABASE_URL (Postgres) > BLOB_READ_WRITE_TOKEN (Vercel Blob) > DATA_DIR files.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileKV, kvFromEnv, KV, Store } from './kv';
import { makeService } from './service';
import { SEC_HEADERS, send, toReq } from './http';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = fs.existsSync(path.join(here, '../package.json')) ? path.join(here, '..') : process.cwd();
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.json': 'application/json' };

export async function startServer(opts: { port?: number; dataDir?: string; kv?: KV; now?: () => number } = {}) {
  const kv = opts.kv ?? (opts.dataDir ? new FileKV(opts.dataDir) : kvFromEnv());
  const service = makeService(new Store(kv), { now: opts.now });
  const STATIC = process.env.STATIC_DIR ?? path.join(ROOT, 'dist/client');
  const trust = process.env.TRUST_PROXY === '1';
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname.startsWith('/api/')) {
      try { return send(res, await service.handle(await toReq(req, trust))); }
      catch { return send(res, { status: 400, json: { error: 'Bad request.' } }); }
    }
    let file = path.normalize(path.join(STATIC, decodeURIComponent(url.pathname)));
    if (!file.startsWith(STATIC)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(STATIC, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('QUORUM API running. Build the client with `npm run build`.'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', ...SEC_HEADERS });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => server.listen(opts.port ?? Number(process.env.PORT ?? 8080), process.env.HOST ?? '0.0.0.0', r));
  const port = (server.address() as any).port as number;
  console.log(`QUORUM listening on ${port} (store: ${kv.kind})`);
  return { server, service, kv, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) startServer().catch((e) => { console.error(e); process.exit(1); });
