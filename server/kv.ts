// Versioned key-value storage with compare-and-set. Every piece of authoritative state
// (rooms, users, indexes) is a document updated through `mutate`, which retries on
// conflicting writes. Drivers: in-memory/file (dev, self-host, tests), Vercel Blob
// (ETag `ifMatch` conditional writes), PostgreSQL (version column).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export class Conflict extends Error { constructor(m = 'write conflict') { super(m); } }
export interface Doc<T = any> { value: T; version: string }
export interface KV {
  kind: string;
  get<T = any>(key: string): Promise<Doc<T> | null>;
  /** expect: undefined = unconditional; null = must not exist; string = version must match. */
  put(key: string, value: unknown, expect?: string | null): Promise<string>;
  del(key: string): Promise<void>;
}

const safe = (k: string) => k.replace(/[^A-Za-z0-9/_.-]/g, '_');

export class FileKV implements KV {
  kind = 'file';
  private mem = new Map<string, Doc>();
  private n = 0;
  constructor(private dir?: string) { if (dir) fs.mkdirSync(dir, { recursive: true }); }
  private file(k: string) { return path.join(this.dir!, safe(k) + '.json'); }
  private load(key: string): Doc | undefined {
    let d = this.mem.get(key);
    if (!d && this.dir && fs.existsSync(this.file(key))) { d = JSON.parse(fs.readFileSync(this.file(key), 'utf8')); this.mem.set(key, d!); }
    return d;
  }
  async get<T>(key: string): Promise<Doc<T> | null> {
    const d = this.load(key);
    return d ? { value: structuredClone(d.value), version: d.version } : null;
  }
  async put(key: string, value: unknown, expect?: string | null) {
    // Check-and-set runs synchronously (no await between the check and the write), so it is atomic within the process.
    const cur = this.load(key);
    if (expect === null && cur) throw new Conflict('exists');
    if (typeof expect === 'string' && cur?.version !== expect) throw new Conflict();
    const d = { value: structuredClone(value), version: `v${Date.now().toString(36)}${(++this.n).toString(36)}` };
    this.mem.set(key, d);
    if (this.dir) { const f = this.file(key); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(d)); fs.renameSync(f + '.tmp', f); }
    return d.version;
  }
  async del(key: string) { this.mem.delete(key); if (this.dir && fs.existsSync(this.file(key))) fs.unlinkSync(this.file(key)); }
}

export class BlobKV implements KV {
  kind = 'vercel-blob';
  private sdk: Promise<typeof import('@vercel/blob')> = import('@vercel/blob');
  constructor(private prefix = 'quorum/') {}
  async get<T>(key: string): Promise<Doc<T> | null> {
    const { get } = await this.sdk;
    try {
      const r: any = await get(this.prefix + key + '.json.gz', { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) return null;
      const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
      return { value: JSON.parse(zlib.gunzipSync(buf).toString('utf8')), version: r.blob.etag };
    } catch (e: any) {
      if (/not.?found|404/i.test(String(e?.message ?? e)) || e?.name === 'BlobNotFoundError') return null;
      throw e;
    }
  }
  async put(key: string, value: unknown, expect?: string | null) {
    const { put, BlobPreconditionFailedError } = await this.sdk;
    const body = zlib.gzipSync(Buffer.from(JSON.stringify(value)), { level: 6 });
    try {
      const r: any = await put(this.prefix + key + '.json.gz', body, {
        access: 'private', contentType: 'application/gzip', addRandomSuffix: false, cacheControlMaxAge: 60,
        ...(expect === null ? { allowOverwrite: false } : typeof expect === 'string' ? { ifMatch: expect } : { allowOverwrite: true }),
      } as any);
      return r.etag ?? (await this.get(key))?.version ?? 'unknown';
    } catch (e: any) {
      if (e instanceof BlobPreconditionFailedError || /precondition|already exists/i.test(String(e?.message))) throw new Conflict();
      throw e;
    }
  }
  async del(key: string) { const { del } = await this.sdk; await del(this.prefix + key + '.json.gz').catch(() => {}); }
}

export class PgKV implements KV {
  kind = 'postgres';
  private pool: any;
  private ready: Promise<void>;
  constructor(url: string) {
    this.ready = (async () => {
      const pg = (await import('pg')).default;
      this.pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 20_000, ssl: process.env.PGSSL === 'require' ? { rejectUnauthorized: false } : undefined });
      // Managed Postgres (e.g. Neon) closes idle connections; without a handler that would crash the process.
      this.pool.on('error', (e: Error) => console.warn('[pg] idle client error:', e.message));
      await this.pool.query('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value JSONB NOT NULL, version BIGINT NOT NULL)');
    })();
  }
  async get<T>(key: string) {
    await this.ready;
    const r = await this.pool.query('SELECT value, version FROM kv WHERE key=$1', [key]);
    return r.rows[0] ? { value: r.rows[0].value as T, version: String(r.rows[0].version) } : null;
  }
  async put(key: string, value: unknown, expect?: string | null) {
    await this.ready;
    const v = JSON.stringify(value);
    if (expect === null) {
      const r = await this.pool.query('INSERT INTO kv(key,value,version) VALUES($1,$2,1) ON CONFLICT DO NOTHING RETURNING version', [key, v]);
      if (!r.rowCount) throw new Conflict('exists');
      return '1';
    }
    if (typeof expect === 'string') {
      const r = await this.pool.query('UPDATE kv SET value=$2, version=version+1 WHERE key=$1 AND version=$3 RETURNING version', [key, v, Number(expect)]);
      if (!r.rowCount) throw new Conflict();
      return String(r.rows[0].version);
    }
    const r = await this.pool.query('INSERT INTO kv(key,value,version) VALUES($1,$2,1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, version=kv.version+1 RETURNING version', [key, v]);
    return String(r.rows[0].version);
  }
  async del(key: string) { await this.ready; await this.pool.query('DELETE FROM kv WHERE key=$1', [key]); }
  async close() { await this.ready; await this.pool.end(); }
}

/**
 * Redis over the Upstash REST protocol (what the Vercel Marketplace "Upstash for Redis" integration provisions).
 * Each key is a hash {v: JSON, ver: n}; conditional writes run as one Lua script, so compare-and-set is atomic.
 * Values above 96 KB are gzipped (prefix "z:") to stay well inside request-size limits.
 */
export const CAS_SCRIPT = [
  "local cur = redis.call('HGET', KEYS[1], 'ver')",
  "if ARGV[2] == '__new__' then if cur then return -1 end",
  "elseif ARGV[2] ~= '__any__' then if cur ~= ARGV[2] then return -1 end end",
  "local n = (tonumber(cur) or 0) + 1",
  "redis.call('HSET', KEYS[1], 'v', ARGV[1], 'ver', tostring(n))",
  'return n',
].join('\n');
export class RedisKV implements KV {
  kind = 'redis';
  constructor(private url: string, private token: string, private prefix = 'quorum:') { this.url = url.replace(/\/$/, ''); }
  private async cmd(args: (string | number)[]) {
    const r = await fetch(this.url, { method: 'POST', headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const j: any = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok || j.error) throw new Error(`Redis: ${j.error ?? r.status}`);
    return j.result;
  }
  async get<T>(key: string): Promise<Doc<T> | null> {
    const [v, ver] = (await this.cmd(['HMGET', this.prefix + key, 'v', 'ver'])) ?? [];
    if (v == null || ver == null) return null;
    const text = String(v).startsWith('z:') ? zlib.gunzipSync(Buffer.from(String(v).slice(2), 'base64')).toString('utf8') : String(v);
    return { value: JSON.parse(text), version: String(ver) };
  }
  async put(key: string, value: unknown, expect?: string | null) {
    let text = JSON.stringify(value);
    if (text.length > 96_000) text = 'z:' + zlib.gzipSync(Buffer.from(text), { level: 6 }).toString('base64');
    const n = await this.cmd(['EVAL', CAS_SCRIPT, 1, this.prefix + key, text, expect === null ? '__new__' : expect === undefined ? '__any__' : expect]);
    if (Number(n) < 0) throw new Conflict();
    return String(n);
  }
  async del(key: string) { await this.cmd(['DEL', this.prefix + key]); }
}

/** Which store to use. Order: Postgres, Redis, Vercel Blob, local files. */
export function kvFromEnv(): KV {
  const pg = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (pg) return new PgKV(pg);
  const rUrl = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL, rTok = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (rUrl && rTok) return new RedisKV(rUrl, rTok, process.env.REDIS_PREFIX ?? 'quorum:');
  if (process.env.BLOB_READ_WRITE_TOKEN) return new BlobKV(process.env.BLOB_PREFIX ?? 'quorum/');
  return new FileKV(process.env.DATA_DIR ?? (process.env.VERCEL ? undefined : 'data'));
}
/** Per-instance read cache (serverless instances serve many polls of the same room). */
export class Store {
  private cache = new Map<string, { doc: Doc | null; at: number }>();
  constructor(public kv: KV) {}
  async read<T = any>(key: string, maxAgeMs = 0): Promise<Doc<T> | null> {
    const c = this.cache.get(key);
    if (c && Date.now() - c.at <= maxAgeMs) return c.doc ? { value: structuredClone(c.doc.value), version: c.doc.version } : null;
    const doc = await this.kv.get<T>(key);
    this.cache.set(key, { doc, at: Date.now() });
    if (this.cache.size > 2000) this.cache.delete(this.cache.keys().next().value!);
    return doc ? { value: structuredClone(doc.value), version: doc.version } : null;
  }
  /** Read–modify–write with retries. `fn` gets a private copy; return undefined to skip writing. */
  async mutate<T = any, R = T>(key: string, fn: (cur: T | null) => T | undefined | Promise<T | undefined>, opts: { create?: boolean; retries?: number } = {}): Promise<{ value: T | null; version: string | null }> {
    for (let i = 0; i < (opts.retries ?? 8); i++) {
      const cur = i === 0 ? await this.read<T>(key, 0) : await this.read<T>(key, 0);
      const next = await fn(cur ? cur.value : null);
      if (next === undefined) return { value: cur?.value ?? null, version: cur?.version ?? null };
      try {
        const version = await this.kv.put(key, next, cur ? cur.version : null);
        this.cache.set(key, { doc: { value: structuredClone(next), version }, at: Date.now() });
        return { value: next, version };
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        await new Promise((r) => setTimeout(r, 15 + Math.random() * 60 * (i + 1)));
      }
    }
    throw new Conflict('Too much contention — please retry.');
  }
  async put(key: string, value: unknown) { const version = await this.kv.put(key, value); this.cache.set(key, { doc: { value: structuredClone(value), version }, at: Date.now() }); }
  async create(key: string, value: unknown) { const version = await this.kv.put(key, value, null); this.cache.set(key, { doc: { value: structuredClone(value), version }, at: Date.now() }); }
}
