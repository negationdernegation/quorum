// Serves .vercel/output the way Vercel's router does (for the subset of the Build Output API that
// QUORUM uses): header routes with `continue`, a rewrite to the bundled function, the filesystem,
// and the index fallback. Used to test the exact artefact that Vercel will run.
// Usage: node scripts/vercel-emulate.mjs [port]    (env vars are passed to the function as on Vercel)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const out = path.resolve('.vercel/output');
const cfg = JSON.parse(fs.readFileSync(path.join(out, 'config.json'), 'utf8'));
const fns = {};
async function fn(name) {
  if (!fns[name]) {
    const dir = path.join(out, 'functions', name + '.func'), vc = JSON.parse(fs.readFileSync(path.join(dir, '.vc-config.json'), 'utf8'));
    fns[name] = (await import(pathToFileURL(path.join(dir, vc.handler)).href)).default;
  }
  return fns[name];
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
function file(res, rel, headers) {
  const f = path.join(out, 'static', rel);
  if (!f.startsWith(path.join(out, 'static')) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return false;
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream' }).end(fs.readFileSync(f));
  return true;
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const headers = {};
  try {
    for (const r of cfg.routes) {
      if (r.handle === 'filesystem') { if (url.pathname !== '/' && file(res, decodeURIComponent(url.pathname), headers)) return; continue; }
      const m = url.pathname.match(new RegExp(r.src));
      if (!m) continue;
      Object.assign(headers, r.headers ?? {});
      if (r.continue) continue;
      if (r.dest) {
        const dest = new URL(r.dest.replace(/\$(\d)/g, (_, i) => m[+i] ?? ''), 'http://x');
        for (const [k, v] of url.searchParams) if (!dest.searchParams.has(k)) dest.searchParams.set(k, v);
        const name = dest.pathname.replace(/^\//, '');
        if (fs.existsSync(path.join(out, 'functions', name + '.func'))) {
          for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
          req.url = dest.pathname + dest.search;
          return await (await fn(name))(req, res);
        }
        if (file(res, dest.pathname, headers)) return;
      }
    }
    res.writeHead(404).end('not found');
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500).end('function crashed'); }
});
const port = Number(process.argv[2] ?? process.env.PORT ?? 3000);
server.listen(port, () => console.log(`vercel-emulate listening on http://127.0.0.1:${port}`));
