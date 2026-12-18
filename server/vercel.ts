// Vercel Function entry. scripts/vercel-build.mjs bundles this file into a single ES module at
// .vercel/output/functions/api/index.func/index.mjs, and every /api/* request is routed to it.
// Storage is chosen from the environment by kvFromEnv(): Postgres, then Redis, then Vercel Blob.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { kvFromEnv, Store } from './kv';
import { makeService } from './service';
import { send, toReq } from './http';

const service = makeService(new Store(kvFromEnv()));

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const r = await toReq(req as any, true);
    // Restore the original path after Vercel's rewrite (?path=...).
    const orig = r.query.get('__path');
    if (orig) { r.path = '/api/' + orig; r.query.delete('__path'); }
    send(res, await service.handle(r));
  } catch (e: any) {
    if (e?.message === 'too large') return send(res, { status: 413, json: { error: 'Request too large.' } });
    console.error(e);
    send(res, { status: 500, json: { error: 'Internal error.' } });
  }
}
