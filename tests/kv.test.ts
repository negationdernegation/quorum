// Conformance tests for every storage driver: read-your-write, versioned compare-and-set, create-only, delete,
// and concurrent Store.mutate increments that must not lose updates.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CAS_SCRIPT, Conflict, FileKV, KV, PgKV, RedisKV, Store } from '../server/kv';

async function conformance(kv: KV) {
  const k = `t/${Math.random().toString(36).slice(2)}`;
  expect(await kv.get(k)).toBeNull();
  const v1 = await kv.put(k, { a: 1 }, null);
  await expect(kv.put(k, { a: 2 }, null)).rejects.toBeInstanceOf(Conflict); // create-only
  expect((await kv.get(k))!.value).toEqual({ a: 1 });
  const v2 = await kv.put(k, { a: 2 }, v1);
  expect(v2).not.toBe(v1);
  await expect(kv.put(k, { a: 3 }, v1)).rejects.toBeInstanceOf(Conflict); // stale version
  const big = { s: 'x'.repeat(150_000), n: [1, 2, 3] };
  await kv.put(k, big);
  expect((await kv.get(k))!.value).toEqual(big);
  await kv.del(k);
  expect(await kv.get(k)).toBeNull();
  const store = new Store(kv);
  await Promise.all(Array.from({ length: 12 }, () => store.mutate<{ n: number }>(`${k}-c`, (cur) => ({ n: (cur?.n ?? 0) + 1 }), { retries: 40 })));
  expect((await kv.get<{ n: number }>(`${k}-c`))!.value.n).toBe(12);
}

describe('storage drivers', () => {
  it('file store', async () => { await conformance(new FileKV(fs.mkdtempSync(path.join(os.tmpdir(), 'kv-')))); });

  it('redis store over the Upstash REST protocol (local protocol double)', async () => {
    // A faithful in-process double of the three commands RedisKV sends; the Lua script is executed as its JS equivalent.
    const db = new Map<string, Record<string, string>>();
    const srv = http.createServer((req, res) => {
      let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
        if (req.headers.authorization !== 'Bearer tok') { res.writeHead(401).end(JSON.stringify({ error: 'unauthorized' })); return; }
        const [cmd, ...a] = JSON.parse(body); let result: any;
        if (cmd === 'HMGET') { const h = db.get(a[0]); result = a.slice(1).map((f: string) => h?.[f] ?? null); }
        else if (cmd === 'DEL') result = db.delete(a[0]) ? 1 : 0;
        else if (cmd === 'EVAL' && a[0] === CAS_SCRIPT) {
          const [, , key, v, expect] = a, cur = db.get(key)?.ver;
          if ((expect === '__new__' && cur) || (expect !== '__new__' && expect !== '__any__' && cur !== expect)) result = -1;
          else { const n = (Number(cur) || 0) + 1; db.set(key, { v, ver: String(n) }); result = n; }
        } else { res.writeHead(400).end(JSON.stringify({ error: 'unsupported' })); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ result }));
      });
    });
    await new Promise<void>((r) => srv.listen(0, r));
    try { await conformance(new RedisKV(`http://127.0.0.1:${(srv.address() as any).port}/`, 'tok')); } finally { srv.close(); }
  });

  // Real PostgreSQL via embedded-postgres (downloads nothing at test time; binaries ship with the package).
  let pgStop: (() => Promise<void>) | null = null;
  afterAll(async () => { await pgStop?.(); });
  it.skipIf(process.env.SKIP_PG === '1')('postgres store (real PostgreSQL)', async () => {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'pgkv-')); fs.chmodSync(parent, 0o777);
    const port = 15400 + Math.floor(Math.random() * 400);
    const pg = new EmbeddedPostgres({ databaseDir: path.join(parent, 'data'), user: 'q', password: 'q', port, persistent: false, onLog: () => {}, onError: () => {} });
    await pg.initialise(); await pg.start(); pgStop = () => pg.stop();
    const kv = new PgKV(`postgres://q:q@127.0.0.1:${port}/postgres`);
    try { await conformance(kv); } finally { await kv.close(); }
  }, 120_000);
});
