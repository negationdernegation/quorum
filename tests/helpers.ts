import { TC } from './client';
import { GAMES } from '../shared/games';
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function setupRoom(base: string, gameId: string, n: number, config: Record<string, any> = {}, extra: Record<string, any> = {}) {
  const cs = await Promise.all(Array.from({ length: n }, (_, i) => new TC(base, `${gameId.slice(0, 5)}${i + 1}`).guest()));
  const { room } = await cs[0].http('/api/rooms', { gameId, config: { timeScale: 0.25, ...config }, visibility: 'public', ...extra });
  await cs[0].sync(room);
  const code = cs[0].rooms.get(room).code;
  for (const c of cs.slice(1)) { await c.http('/api/rooms/join', { code }); await c.http(`/api/rooms/${room}/ready`, { ready: true }); }
  await cs[0].http(`/api/rooms/${room}/start`, {});
  await Promise.all(cs.map((c) => c.until(room, (v) => v.status === 'running')));
  return { cs, room };
}
/** QA decisions for any game, using the game's own qa() hook on a reconstructed view where needed. */
export function decide(v: any): any[] {
  const me = v.me, g = v.game, ph = v.phase.key, out: any[] = [];
  if (v.status !== 'running' || !me) return out;
  if (v.gameId === 'minority' && ph === 'submit' && !g.myPick?.locked) out.push({ kind: 'game', action: { type: 'choose', side: Number(me.slice(1)) % 3 === 0 ? 'B' : 'A', lock: true } });
  if (v.gameId === 'mirror' && ph === 'submit' && !g.mySub?.locked) out.push({ kind: 'game', action: { type: 'submit', choice: 1 + (Number(me.slice(1)) % 5), predict: 3, meta: 2, lock: true } });
  if (v.gameId === 'auction') {
    const lot = g.current, cr = v.accounts[me]?.cr ?? 0;
    if (ph === 'auction' && lot.format === 'english' && g.high?.player !== me) { const min = g.high ? g.high.amount + Math.max(1, Math.ceil(g.high.amount * 0.05)) : 1; if (min <= Math.min(cr, 12 + Number(me.slice(1)) * 3)) out.push({ kind: 'game', action: { type: 'bid', amount: min } }); }
    if (ph === 'auction' && lot.format !== 'english' && !g.mySealed?.locked) out.push({ kind: 'game', action: { type: 'bid', amount: Math.min(cr, 5 + Number(me.slice(1))), lock: true } });
    if (ph === 'council' && (g.weights[me] ?? 0) > 0 && !g.councils.find((c: any) => c.afterLot === g.lot)?.myVote) out.push({ kind: 'game', action: { type: 'vote', a: 'forum', b: 'foundry' } });
  }
  if (v.gameId === 'archive' && (ph === 'archive' || ph === 'lastcall'))
    for (const q of g.questions) if (!q.submissions.some((s: any) => s.player === me)) out.push({ kind: 'game', action: { type: 'answer', question: q.id, value: 0 } });
  if (v.board) for (const b of flat(v.board.blocks)) if (b.t === 'form' && !b.disabled) out.push({ kind: 'game', action: fillForm(b, me) });
  if (v.phase.readyAdvance && !v.phase.ready.includes(me)) out.push({ kind: 'ready' });
  return out;
}
const flat = (bs: any[]): any[] => bs.flatMap((b) => (b.t === 'row' ? flat(b.blocks) : [b]));
export function fillForm(b: any, me: string) {
  const a: any = { ...b.action };
  for (const f of b.fields) {
    if (f.default !== undefined) { a[f.name] = f.default; continue; }
    if (f.type === 'number') a[f.name] = f.min ?? 0;
    else if (f.type === 'choice' || f.type === 'select' || f.type === 'player') a[f.name] = f.options?.[Number(me.slice(1)) % Math.max(1, f.options.length)]?.value;
    else if (f.type === 'allocation') { const n = f.options.length; const base = Math.floor(f.total / n); a[f.name] = Object.fromEntries(f.options.map((o: any, i: number) => [o.value, i === 0 ? f.total - base * (n - 1) : base])); }
    else if (f.type === 'multiselect') a[f.name] = [];
    else a[f.name] = '';
  }
  return a;
}
export async function drive(cs: TC[], room: string, timeoutMs = 240_000) {
  const t0 = Date.now();
  while (cs[0].view(room)?.status === 'running') {
    if (Date.now() - t0 > timeoutMs) throw new Error('match did not finish in time: ' + cs[0].view(room)?.phase.label);
    await Promise.all(cs.map(async (c) => { await c.sync(room); const v = c.view(room); if (v) for (const cmd of decide(v)) await c.tryCmd(room, cmd); }));
    await sleep(80);
  }
  await Promise.all(cs.map((c) => c.sync(room)));
}
export { GAMES };
