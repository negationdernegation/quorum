// Platform-level tests through the real HTTP service with an injected clock:
// best-of series, ranked matchmaking + Glicko-2 boards, the Grand Circuit, and the Game Architect.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../server/index';
import { TEMPLATES, validateDef } from '../shared/games/custom/compile';
import { evaluate, parse } from '../shared/games/custom/expr';
import { TC } from './client';
import { decide, sleep } from './helpers';

let srv: Awaited<ReturnType<typeof startServer>>;
let base = '';
let clock = Date.now();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quorum-platform-'));
beforeAll(async () => { delete process.env.DATABASE_URL; delete process.env.BLOB_READ_WRITE_TOKEN; srv = await startServer({ port: 0, dataDir, now: () => clock }); base = `http://127.0.0.1:${srv.port}`; });
afterAll(async () => { await srv?.close(); });

const guests = (prefix: string, n: number) => Promise.all(Array.from({ length: n }, (_, i) => new TC(base, `${prefix}${i + 1}`).guest()));
/** Play every listed room with the QA policy; when nobody can act, move the clock past the next deadline. */
async function play(cs: TC[], rooms: () => string[], done: () => boolean, maxSteps = 4000, bias?: TC) {
  for (let step = 0; step < maxSteps && !done(); step++) {
    let acted = 0;
    for (const room of rooms()) for (const c of cs) {
      const m = await c.sync(room).catch(() => null);
      const v = c.view(room);
      if (!m || !v || v.status !== 'running' || !v.me) continue;
      for (const cmd of c === bias ? decideHigh(v) : decide(v)) if (!(await c.tryCmd(room, cmd))) acted++;
    }
    if (!acted) clock += 7_000;
    await sleep(5);
  }
  if (!done()) throw new Error('did not finish');
}
/** Same as decide(), but every numeric form field is pushed to its maximum: breaks symmetric draws. */
function decideHigh(v: any) {
  const forms = (v.board?.blocks ?? []).flatMap((b: any) => (b.t === 'row' ? b.blocks : [b])).filter((b: any) => b.t === 'form' && !b.disabled);
  return decide(v).map((cmd) => {
    const f = cmd.kind === 'game' && forms.find((b: any) => Object.entries(b.action).every(([k, x]) => cmd.action[k] === x));
    if (!f) return cmd;
    const a = { ...cmd.action };
    for (const fl of f.fields) if (fl.type === 'number' && fl.max !== undefined) a[fl.name] = fl.max;
    return { ...cmd, action: a };
  });
}
async function room2(gameId: string, cs: TC[], extra: Record<string, any> = {}) {
  const { room } = await cs[0].http('/api/rooms', { gameId, config: {}, visibility: 'private', ...extra });
  await cs[0].sync(room);
  const code = cs[0].rooms.get(room).code;
  for (const c of cs.slice(1)) { await c.http('/api/rooms/join', { code }); await c.http(`/api/rooms/${room}/ready`, { ready: true }); }
  await cs[0].http(`/api/rooms/${room}/start`, {});
  for (const c of cs) await c.sync(room);
  return room;
}

describe('platform', () => {
  it('runs a best-of-three duel series with altered rematches and a champion', async () => {
    const cs = await guests('ser', 2);
    const first = await room2('attrition', cs, { bestOf: 3 });
    const chain = [first];
    const seats: string[][] = [];
    const variants: number[] = [];
    let champion: string | null | undefined, done = false;
    for (let g = 0; g < 5; g++) { // best of 3, plus up to two replays of drawn games
      const room = chain.at(-1)!;
      await cs[0].sync(room);
      seats.push(cs[0].view(room).players.map((p: any) => p.name));
      variants.push(cs[0].rooms.get(room).config.variant ?? 0);
      await play(cs, () => [room], () => cs[0].view(room)?.status === 'finished', 4000, cs[g % 2]);
      await sleep(30); clock += 1000;
      const r = (await cs[0].sync(room)).room ?? cs[0].rooms.get(room);
      if (r.series?.status === 'done') { champion = r.series.champion; done = true; break; }
      expect(r.next, 'a next game is created automatically').toBeTruthy();
      chain.push(r.next);
    }
    expect(chain.length).toBeGreaterThanOrEqual(2);
    expect(new Set(variants).size).toBe(variants.length); // every rematch alters the initial conditions
    expect(seats[1]).toEqual([...seats[0]].reverse()); // and swaps the seats
    if (process.env.DEBUG_TESTS) console.log('series games', chain.length, 'variants', variants, 'champion', champion);
    expect(done).toBe(true);
    expect(champion).toBeTruthy();
    {
      expect([cs[0].user.id, cs[1].user.id]).toContain(champion);
      const prof = await cs[0].http(`/api/profile/${champion}`);
      expect(prof.achievements.some((a: any) => a.key === 'champion')).toBe(true);
    }
  }, 120_000);

  it('matches queued players into a ranked duel and records Glicko-2 ratings', async () => {
    const cs = await guests('rk', 2);
    await cs[0].http('/api/queue', { gameId: 'ultimatum' });
    const lob0 = await cs[0].http('/api/lobby');
    expect(lob0.inQueue).toContain('ultimatum');
    await cs[1].http('/api/queue', { gameId: 'ultimatum' });
    const lob1 = await cs[1].http('/api/lobby');
    const room = lob1.matched ?? lob1.myRooms.find((r: any) => r.ranked)?.id;
    expect(room).toBeTruthy();
    for (const c of cs) await c.sync(room);
    expect(cs[0].rooms.get(room).ranked).toBe(true);
    await play(cs, () => [room], () => cs[0].view(room)?.status === 'finished');
    await sleep(30); clock += 1000; await cs[0].sync(room); await sleep(50);
    const board = await cs[0].http('/api/leaderboard?board=ultimatum');
    const ids = board.entries.map((e: any) => e.userId);
    expect(ids).toEqual(expect.arrayContaining([cs[0].user.id, cs[1].user.id]));
    const duel = await cs[0].http('/api/leaderboard?board=duel');
    expect(duel.entries.length).toBeGreaterThanOrEqual(2);
    const [a, b] = board.entries;
    expect(a.n).toBe(1);
    expect(a.rd).toBeLessThan(350); // uncertainty shrinks after a rated game
    if (a.wins !== b.wins) expect(a.r).not.toBe(b.r);
    const prof = await cs[1].http(`/api/profile/${cs[0].user.id}`);
    expect(prof.ratings.ultimatum.rank).toBe('Initiate'); // ranks need 3+ games
  }, 120_000);

  it('runs a short Grand Circuit across linked stage rooms to a single champion', async () => {
    const cs = await guests('gc', 3);
    const circuit = await room2('circuit', cs, { config: { format: 'short' } });
    const stageRooms = () => Object.values((cs[0].view(circuit)?.game as any)?.stageRooms ?? {}) as string[];
    await play(cs, () => [circuit, ...stageRooms()], () => cs[0].view(circuit)?.status === 'finished', 8000);
    const v = cs[0].view(circuit);
    expect(stageRooms().length).toBeGreaterThanOrEqual(2);
    expect((v.game as any).results.length).toBe(stageRooms().length);
    expect(v.result.winners.length).toBeGreaterThanOrEqual(1);
    for (const r of stageRooms()) {
      await cs[0].sync(r);
      expect(cs[0].rooms.get(r).parent.circuit).toBe(circuit);
      expect(cs[0].view(r).status).toBe('finished');
      expect(cs[0].view(r).timeline.filter((e: any) => e.kind === 'reveal' || e.kind === 'phase').length).toBeGreaterThan(1);
    }
    if (process.env.DEBUG_TESTS) console.log('circuit', JSON.stringify((v.game as any).results), v.result.summary);
  }, 180_000);

  it('validates, saves, publishes, plays and rates a custom game', async () => {
    for (const t of Object.values(TEMPLATES)) expect(validateDef(t, { simulate: true }).errors).toEqual([]);
    const broken = validateDef({ ...TEMPLATES.beautyContest, lets: [{ name: 'a', expr: 'b' }, { name: 'b', expr: 'a' }] });
    expect(broken.errors.join(' ')).toMatch(/defined later/);
    const impossible = validateDef({ ...TEMPLATES.beautyContest, win: { type: 'threshold', expr: 'score > 10000' } }, { simulate: true });
    expect(impossible.errors.join(' ')).toMatch(/never reached/);
    expect(() => evaluate(parse('1 +'.repeat(5) + '1'), { vars: {}, players: [], pot: {}, options: {} } as any, { steps: 3 })).toThrow(/Execution limit/);

    const [author, x, y] = await guests('cg', 3);
    const def = { ...TEMPLATES.publicGoods, title: 'Test Purse', rounds: 2 };
    const bad = await author.http('/api/custom', { def: { ...def, score: 'nonsense(' } }).catch((e) => e);
    expect(bad.status).toBe(400);
    const { id, version } = await author.http('/api/custom', { def });
    expect(version).toBe(1);
    expect((await x.http(`/api/custom/${id}`).catch((e) => e)).status).toBe(400); // drafts are private
    expect((await author.http('/api/custom/mine')).designs.map((d: any) => d.id)).toContain(id);
    await author.http(`/api/custom/${id}/publish`, { version: 1 });
    expect((await x.http('/api/custom')).games.some((g: any) => g.id === id)).toBe(true);
    const room = await room2(`custom:${id}@1`, [author, x, y]);
    await play([author, x, y], () => [room], () => author.view(room)?.status === 'finished');
    expect(author.view(room).result.ranking.length).toBe(3);
    expect((await author.tryCmd(room, { kind: 'ready' })) ?? '').not.toBe('');
    expect((await author.http(`/api/custom/${id}/rate`, { stars: 5 }).catch((e) => e)).status).toBe(400);
    await x.http(`/api/custom/${id}/rate`, { stars: 4 });
    expect((await y.http(`/api/custom/${id}`)).rating).toBe(4);
    const prof = await author.http(`/api/profile/${author.user.id}`);
    expect(prof.achievements.some((a: any) => a.key === 'architect')).toBe(true);
  }, 120_000);
});
