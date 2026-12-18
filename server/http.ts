// Adapts Node's IncomingMessage/ServerResponse to the service (used by both entry points).
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Req, Res } from './service';

export async function toReq(req: IncomingMessage & { body?: any }, trustProxy: boolean): Promise<Req> {
  const url = new URL(req.url ?? '/', 'http://x');
  let body: any = req.body;
  if (body === undefined && req.method !== 'GET' && req.method !== 'HEAD') {
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 128_000) throw new Error('too large'); }
    try { body = raw ? JSON.parse(raw) : {}; } catch { body = {}; }
  }
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const xf = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  return {
    method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, body,
    headers: { authorization: req.headers.authorization as string | undefined },
    ip: (trustProxy && xf) || req.socket?.remoteAddress || '?',
  };
}

export const SEC_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'",
};

export function send(res: ServerResponse, r: Res) {
  res.writeHead(r.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SEC_HEADERS });
  res.end(JSON.stringify(r.json));
}
