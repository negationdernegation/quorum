import crypto from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;

export const newId = (n = 12) => crypto.randomBytes(n).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, n) || crypto.randomUUID().slice(0, n);
export const newToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomSeed = () => crypto.randomInt(1, 2 ** 31 - 1);
export const roomCode = () => Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');

const N = 16384, r = 8, p = 1;
export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const h = await scrypt(pw.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, rr, pp, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const h = await scrypt(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, { N: Number(n), r: Number(rr), p: Number(pp), maxmem: 64 * 1024 * 1024 });
  const expected = Buffer.from(hash, 'base64');
  return expected.length === h.length && crypto.timingSafeEqual(expected, h);
}

/** Token bucket: `rate` tokens per second, up to `burst`. */
export class Bucket {
  private tokens: number; private last = Date.now();
  constructor(private rate: number, private burst: number) { this.tokens = burst; }
  take(n = 1) {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < n) return false;
    this.tokens -= n; return true;
  }
}

// Keep negotiation inside the game: contact details and links are masked in all player text.
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|gg|me|co|app|xyz|ly|tv)\b(?:\/\S*)?/gi;
const PHONE = /(?:\+?\d[\s().-]?){7,}\d/g;
const HANDLE = /\b(?:discord|telegram|whatsapp|snapchat|instagram|insta|signal|kik)\b\s*[:@#]?\s*\S+/gi;
export function maskContact(text: string): string {
  return text.replace(EMAIL, '[contact removed]').replace(URL_RE, '[link removed]').replace(HANDLE, '[contact removed]').replace(PHONE, '[number removed]');
}

export function cleanName(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const t = s.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (t.length < 2 || t.length > 20 || !/^[\p{L}\p{N} _.-]+$/u.test(t)) return null;
  return t;
}
