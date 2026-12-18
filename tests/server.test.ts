// Integration tests: the real service over real HTTP, many independent clients, file-backed KV.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../server/index';
import { TC } from './client';
import { drive, setupRoom, sleep } from './helpers';

let srv: Awaited<ReturnType<typeof startServer>>;
let base = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quorum-test-'));
beforeAll(async () => { delete process.env.DATABASE_URL; delete process.env.BLOB_READ_WRITE_TOKEN; srv = await startServer({ port: 0, dataDir }); base = `http://127.0.0.1:${srv.port}`; });
afterAll(async () => { await srv?.close(); });

describe('live multiplayer over HTTP', () => {
  it('plays the four original games concurrently with private information isolated', async () => {
    const setups = await Promise.all([setupRoom(base, 'minority', 5), setupRoom(base, 'mirror', 3), setupRoom(base, 'auction', 4), setupRoom(base, 'archive', 4)]);
    const secrets: { to: TC; text: string; outsiders: TC[] }[] = [];
    for (const { cs, room } of setups) {
      for (let i = 0; i < cs.length; i++) {
        const to = cs[(i + 1) % cs.length], text = `SECRET-${room}-${i}-${Math.random().toString(36).slice(2, 8)}`;
        const v = cs[i].view(room);
        const toPid = v.players.find((p: any) => p.name === to.name).id;
        if (v.phase.comms.private) await cs[i].cmd(room, { kind: 'chat', channel: `to:${toPid}`, text });
        await cs[i].cmd(room, { kind: 'contract.propose', draft: { title: `${text}-K`, parties: [toPid], visibility: 'parties', deposits: [], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: v.me, to: toPid, resource: 'cr', amount: 1 }] }], expiresIn: 30 } });
        secrets.push({ to, text, outsiders: cs.filter((c) => c !== cs[i] && c !== to) });
      }
    }
    await Promise.all(setups.map(({ cs, room }) => drive(cs, room)));
    for (const { cs, room } of setups) {
      expect(cs[0].view(room).status).toBe('finished');
      expect(new Set(cs.map((c) => JSON.stringify(c.view(room).result))).size).toBe(1);
    }
    for (const s of secrets) {
      await s.to.sync([...s.to.views.keys()][0]);
      for (const o of s.outsiders) expect(o.raw.join('\n')).not.toContain(s.text);
      expect(s.to.raw.join('\n')).toContain(s.text);
    }
    const arch = setups[3];
    const finalV = arch.cs[0].view(arch.room);
    for (const c of arch.cs) {
      const live = c.raw.filter((m) => m.includes('"status":"running"'));
      const myPid = c.view(arch.room).me;
      for (const r of finalV.evidence) if (r.kind === 'clue' && !r.holders.includes(myPid)) for (const m of live) expect(m).not.toContain(r.body);
    }
  }, 300_000);

  it('restores position, private choice and notebook for a refreshed client', async () => {
    const { cs, room } = await setupRoom(base, 'minority', 4, { negotiateSec: 30, submitSec: 120 });
    for (const c of cs) await c.cmd(room, { kind: 'ready' });
    await cs[1].until(room, (v) => v.phase.key === 'submit');
    await cs[1].cmd(room, { kind: 'game', action: { type: 'choose', side: 'B' } });
    await cs[1].http(`/api/rooms/${room}/notes`, { notes: { text: 'my private plan' } });
    const again = new TC(base, cs[1].name); again.token = cs[1].token;
    const v = await again.until(room, (x) => x.phase.key === 'submit');
    expect(v.game.myPick).toEqual({ side: 'B', locked: false });
    expect((await again.http(`/api/rooms/${room}/notes`)).text).toBe('my private plan');
    await cs[0].sync(room);
    expect(cs[0].view(room).game.myPick).toBeNull();
  }, 60_000);

  it('rejects duplicate nonces, spectator actions, wrong passwords and malformed input', async () => {
    const { cs, room } = await setupRoom(base, 'mirror', 2);
    const v = cs[0].view(room);
    const a = await cs[0].cmd(room, { kind: 'chat', channel: 'public', text: 'once only' }, 'dup-nonce-123456');
    const b = await cs[0].cmd(room, { kind: 'chat', channel: 'public', text: 'once only' }, 'dup-nonce-123456');
    expect(a.duplicate).toBe(false); expect(b.duplicate).toBe(true);
    await cs[1].sync(room);
    expect(cs[1].view(room).channels.find((c: any) => c.id === 'public').messages.filter((m: any) => m.text === 'once only').length).toBe(1);
    const spec = await new TC(base, 'watcher').guest();
    expect((await spec.http('/api/rooms/join', { roomId: room, spectate: true })).spectator).toBe(true);
    expect((await spec.until(room, () => true)).me).toBeNull();
    expect(await spec.tryCmd(room, { kind: 'chat', channel: 'public', text: 'hi' })).toMatch(/Spectators cannot act/);
    expect(await cs[0].tryCmd(room, { kind: 'transfer', to: v.players[1].id, resource: 'cr', amount: 10_000 })).toMatch(/Insufficient/);
    expect(await cs[0].tryCmd(room, { kind: 'evil', payload: 1 })).toMatch(/Unknown command/);
    expect(await cs[0].tryCmd('no-such-room', { kind: 'ready' })).toMatch(/No room/);
    const host = await new TC(base, 'host').guest();
    const r = await host.http('/api/rooms', { gameId: 'minority', visibility: 'private', password: 'hunter22' });
    await host.sync(r.room);
    const code = host.rooms.get(r.room).code;
    await expect(spec.http('/api/rooms/join', { code, password: 'wrong' })).rejects.toThrow(/Incorrect room password/);
    await spec.http('/api/rooms/join', { code, password: 'hunter22' });
    await cs[0].cmd(room, { kind: 'chat', channel: 'public', text: 'mail me at someone@example.com or call +1 555 123 4567' });
    await cs[1].sync(room);
    const last = cs[1].view(room).channels.find((c: any) => c.id === 'public').messages.at(-1).text;
    expect(last).not.toContain('example.com'); expect(last).not.toContain('555');
    expect((await fetch(`${base}/api/me`)).status).toBe(401);
  }, 60_000);
});

describe('stateless deadlines and recovery', () => {
  it('advances phases lazily on read and survives a full process restart', async () => {
    const { cs, room } = await setupRoom(base, 'mirror', 2, { submitSec: 60 });
    for (const c of cs) await c.cmd(room, { kind: 'ready' });
    await cs[0].until(room, (v) => v.phase.key === 'submit');
    await cs[0].cmd(room, { kind: 'game', action: { type: 'submit', choice: 4, predict: 2, lock: false } });
    const before = cs[0].view(room);
    await srv.close();
    srv = await startServer({ port: 0, dataDir }); base = `http://127.0.0.1:${srv.port}`;
    const re = cs.map((c) => { const n = new TC(base, c.name); n.token = c.token; return n; });
    const after = await re[0].until(room, () => true);
    expect(after.phase.round).toBe(before.phase.round);
    expect(after.game.mySub).toMatchObject({ choice: 4, predict: 2, locked: false });
    await drive(re, room);
    expect(re[1].view(room).status).toBe('finished');
    const rep: any = await re[0].http(`/api/replay/${room}?perspective=omniscient`);
    expect(rep.frames.length).toBeGreaterThan(5);
    expect(JSON.stringify(rep.result)).toBe(JSON.stringify(re[0].view(room).result));
    const hist = await re[0].http('/api/history');
    expect(hist[0].id).toBe(room);
  }, 120_000);

  it('processes an expired deadline on the first read after it, with no timers', async () => {
    let t = Date.now();
    const s2 = await startServer({ port: 0, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'qclock-')), now: () => t });
    const b2 = `http://127.0.0.1:${s2.port}`;
    const { cs, room } = await setupRoom(b2, 'mirror', 2, { negotiateSec: 60 });
    expect(cs[0].view(room).phase.key).toBe('negotiate');
    t += 61_000 * 0.25 + 1000; // past the scaled deadline
    await sleep(10);
    const v = await cs[1].until(room, () => true);
    expect(v.phase.key).toBe('submit');
    await s2.close();
  }, 60_000);
});
