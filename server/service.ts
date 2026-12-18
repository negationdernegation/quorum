// QUORUM service: the complete authoritative backend as request → response functions over a
// versioned KV store. Runs unchanged inside a Vercel Function (Blob store) or the self-hosted
// Node server (file/Postgres store). No timers: deadlines are processed lazily by whichever
// request arrives first after they pass (clients poll about once a second).
import crypto from 'node:crypto';
import { applyCommand, createMatch, nextDeadline } from '../shared/engine/core';
import { project } from '../shared/engine/project';
import { Command, GameModule, MatchState, RuleError } from '../shared/engine/types';
import { GAMES, gameInfo } from '../shared/games';
import { compileCustom, validateDef, CustomDef, TEMPLATES } from '../shared/games/custom/compile';
import { Conflict, Store } from './kv';
import { fresh, rankName, rateMatch, Rating, season } from './ratings';
import { Bucket, cleanName, hashPassword, maskContact, newId, newToken, randomSeed, roomCode, sha256, verifyPassword } from './util';

export interface Req { method: string; path: string; query: URLSearchParams; body: any; headers: Record<string, string | undefined>; ip: string }
export interface Res { status: number; json: unknown }
const ok = (json: unknown): Res => ({ status: 200, json });

interface Member { userId: string; name: string; ready: boolean; pid?: string }
interface Meta {
  id: string; code: string; name: string; gameId: string; config: Record<string, any>; hostId: string;
  visibility: 'public' | 'private'; passHash?: string; allowSpectators: boolean; ranked: boolean;
  status: 'lobby' | 'running' | 'finished' | 'abandoned' | 'cancelled';
  createdAt: number; startedAt?: number; endedAt?: number; seed?: number; members: Member[];
  bestOf?: number; series?: { id: string; index: number }; parent?: { circuit: string; stage: number };
  result?: { winners: string[]; ranking: { pid: string; name: string; score: number; rank: number }[] };
  finalized?: boolean; finalizingAt?: number; next?: string;
}
interface RoomRec { meta: Meta; state: MatchState | null; log: Command[]; nonces: Record<string, string[]>; blocks: Record<string, string[]>; lastActive: Record<string, number> }
interface UserDoc {
  id: string; name: string; username?: string; passHash?: string; guest: boolean; createdAt: number;
  rooms: string[]; history: { id: string; name: string; gameId: string; endedAt: number; rank: number; of: number; score: number; won: boolean }[];
  achievements: { key: string; at: number; room: string }[];
  designs?: string[];
  profile: { sigil: string; accent: string; publicStats: boolean };
  queues: string[]; matched?: string;
}
type Summary = { id: string; code?: string; name: string; gameId: string; game: string; status: string; players: number; min: number; max: number; hasPassword: boolean; allowSpectators: boolean; host?: string; ranked: boolean; bestOf?: number };

const ABANDON_MS = Number(process.env.ABANDON_MINUTES ?? 20) * 60_000;
const SESSION_TTL = Number(process.env.SESSION_TTL_DAYS ?? 30) * 86400_000;
const ALLOWED = new Set(['chat', 'group.create', 'group.invite', 'group.leave', 'transfer', 'evidence.disclose', 'commit.seal', 'commit.reveal',
  'contract.propose', 'contract.sign', 'contract.unsign', 'contract.withdraw', 'contract.reject', 'ready', 'leave', 'game']);
export const ACHIEVEMENTS: Record<string, { title: string; text: string }> = {
  first_win: { title: 'First Victory', text: 'Won a match.' },
  qualified: { title: 'Above the Line', text: 'Qualified in the Minority Paradox.' },
  unread: { title: 'Unread', text: 'Finished a Mirror Protocol match without ever being read.' },
  covenant: { title: 'Covenant', text: 'Completed five contracts in a single match.' },
  comeback: { title: 'From Last Place', text: 'Won after being last at the midpoint.' },
  champion: { title: 'Champion', text: 'Won a best-of series.' },
  circuit: { title: 'Grand Circuit', text: 'Won a Grand Circuit.' },
  architect: { title: 'Architect', text: 'Published a custom game.' },
  clean_hands: { title: 'Clean Hands', text: 'Won with no contractual default against you.' },
};

export function makeService(store: Store, opts: { now?: () => number } = {}) {
  const now = opts.now ?? Date.now;
  const presence = new Map<string, Map<string, number>>();
  const buckets = new Map<string, Bucket>();
  const customCache = new Map<string, GameModule>();
  const err = (m: string) => { throw new RuleError(m); };

  // ───────────── games ─────────────
  async function resolveGame(gameId: string): Promise<GameModule> {
    if (GAMES[gameId]) return GAMES[gameId];
    const m = gameId.match(/^custom:([A-Za-z0-9]+)@(\d+)$/);
    if (!m) err('Unknown game.');
    const hit = customCache.get(gameId);
    if (hit) return hit;
    const doc = await store.read<any>(`custom/${m![1]}`, 60_000);
    const ver = doc?.value.versions.find((x: any) => x.v === Number(m![2]));
    if (!ver) err('Unknown custom game version.');
    const mod = compileCustom(ver.def, gameId);
    customCache.set(gameId, mod);
    return mod;
  }

  // ───────────── auth ─────────────
  async function userFrom(req: Req): Promise<UserDoc | null> {
    const tok = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (tok.length < 20) return null;
    const s = await store.read<{ userId: string; exp: number }>(`sessions/${sha256(tok)}`, 30_000);
    if (!s || s.value.exp < now()) return null;
    return (await store.read<UserDoc>(`users/${s.value.userId}`, 1500))?.value ?? null;
  }
  const pubUser = (u: UserDoc) => ({ id: u.id, name: u.name, guest: u.guest, username: u.username, profile: u.profile });
  async function session(u: UserDoc) {
    const token = newToken();
    await store.put(`sessions/${sha256(token)}`, { userId: u.id, exp: now() + SESSION_TTL });
    return { token, user: pubUser(u) };
  }
  const newUser = (name: string, extra: Partial<UserDoc> = {}): UserDoc => ({
    id: newId(16), name, guest: true, createdAt: now(), rooms: [], history: [], achievements: [], queues: [],
    profile: { sigil: ['◇', '▢', '△', '○', '◈', '✦'][crypto.randomInt(6)], accent: 'gold', publicStats: true }, ...extra,
  });
  const updUser = (id: string, fn: (u: UserDoc) => void) => store.mutate<UserDoc>(`users/${id}`, (u) => { if (!u) return undefined; fn(u); return u; });

  // ───────────── room helpers ─────────────
  const roomKey = (id: string) => `rooms/${id}`;
  async function summary(m: Meta): Promise<Summary> {
    const g = await resolveGame(m.gameId).catch(() => null);
    return {
      id: m.id, code: m.visibility === 'public' ? m.code : undefined, name: m.name, gameId: m.gameId, game: g?.title ?? m.gameId, status: m.status,
      players: m.members.length, min: g?.minPlayers ?? 2, max: g?.maxPlayers ?? 2, hasPassword: !!m.passHash, allowSpectators: m.allowSpectators,
      host: m.members.find((x) => x.userId === m.hostId)?.name, ranked: m.ranked, bestOf: m.bestOf,
    };
  }
  async function indexLobby(m: Meta) {
    const s = await summary(m);
    const listed = m.visibility === 'public' && (m.status === 'lobby' || m.status === 'running') && !m.parent;
    await store.mutate<{ rooms: Summary[] }>('index/lobby', (cur) => {
      const rooms = (cur?.rooms ?? []).filter((r) => r.id !== m.id);
      if (listed) rooms.unshift(s);
      return { rooms: rooms.slice(0, 120) };
    });
  }
  function cleanConfig(g: GameModule, cfg: Record<string, any>) {
    const out: Record<string, any> = {};
    for (const f of g.configFields) {
      if (!(f.key in (cfg ?? {}))) continue;
      const v = cfg[f.key];
      if (f.type === 'number') { const n = Number(v); if (Number.isFinite(n)) out[f.key] = Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, Math.round(n))); }
      else if (f.type === 'boolean') out[f.key] = !!v;
      else if (f.type === 'select' && f.options?.some((o) => o.value === v)) out[f.key] = v;
    }
    if (cfg && 'timeScale' in cfg) { const t = Number(cfg.timeScale); if (Number.isFinite(t)) out.timeScale = Math.max(0.25, Math.min(3, t)); }
    if (cfg?.stages && Array.isArray(cfg.stages)) out.stages = cfg.stages.filter((x: any) => GAMES[x] && x !== 'circuit').slice(0, 6);
    return out;
  }

  /** Create a room record (lobby or immediately started). Used by players, matchmaking, series, circuits. */
  async function createRoom(o: { gameId: string; name: string; hostId: string; members: Member[]; config?: any; visibility?: 'public' | 'private'; password?: string; allowSpectators?: boolean; ranked?: boolean; bestOf?: number; series?: Meta['series']; parent?: Meta['parent']; start?: boolean }) {
    const g = await resolveGame(o.gameId);
    let code = roomCode();
    const id = newId(14);
    for (let i = 0; i < 8; i++) { try { await store.create(`codes/${code}`, { roomId: id }); break; } catch (e) { if (!(e instanceof Conflict)) throw e; code = roomCode(); } }
    const meta: Meta = {
      id, code, name: o.name.slice(0, 40), gameId: o.gameId, config: { ...cleanConfig(g, o.config ?? {}), ...(o.config?.variant != null ? { variant: o.config.variant } : {}), ...(o.config?.startAdjust ? { startAdjust: o.config.startAdjust, insight: o.config.insight } : {}) },
      hostId: o.hostId, visibility: o.visibility ?? 'public', passHash: o.password ? await hashPassword(o.password.slice(0, 64)) : undefined,
      allowSpectators: o.allowSpectators !== false, ranked: !!o.ranked, status: 'lobby', createdAt: now(), members: o.members,
      bestOf: (g.duel || g.id === 'mirror') && o.bestOf && [3, 5, 7].includes(o.bestOf) ? o.bestOf : undefined, series: o.series, parent: o.parent,
    };
    const rec: RoomRec = { meta, state: null, log: [], nonces: {}, blocks: {}, lastActive: {} };
    if (o.start) startRec(rec, g);
    await store.create(roomKey(id), rec);
    for (const m of o.members) await updUser(m.userId, (u) => { u.rooms = [id, ...u.rooms.filter((x) => x !== id)].slice(0, 40); });
    await indexLobby(meta);
    return id;
  }

  function startRec(rec: RoomRec, g: GameModule) {
    const m = rec.meta;
    if (m.members.length < g.minPlayers) err(`${g.title} needs at least ${g.minPlayers} players.`);
    if (m.members.length > g.maxPlayers) err(`${g.title} allows at most ${g.maxPlayers} players.`);
    m.members.forEach((x, i) => (x.pid = `p${i + 1}`));
    m.seed = m.seed ?? randomSeed(); m.startedAt = now();
    const players = m.members.map((x, i) => ({ id: x.pid!, name: x.name, seat: i, active: true }));
    rec.state = createMatch({ id: m.id, gameId: m.gameId, config: m.config, seed: m.seed, players, createdAt: m.startedAt }, g);
    m.status = 'running';
  }

  async function mutateRoom(id: string, fn: (rec: RoomRec, g: GameModule) => void | false) {
    const cur = await store.read<RoomRec>(roomKey(id), 0);
    if (!cur) err('No room with that id.');
    const g = await resolveGame(cur!.value.meta.gameId);
    const r = await store.mutate<RoomRec>(roomKey(id), (rec) => { if (!rec) return undefined; return fn(rec, g) === false ? undefined : rec; });
    return { rec: r.value!, version: r.version!, g };
  }

  /** Apply a command to the authoritative state (inside a CAS transaction). */
  function applyTo(rec: RoomRec, g: GameModule, cmd: Command) {
    applyCommand(rec.state!, cmd, g); // throws RuleError → transaction aborts, nothing written
    rec.log.push(cmd);
    const s = rec.state!;
    if (s.status !== 'running' && rec.meta.status === 'running') {
      rec.meta.status = s.status === 'finished' ? 'finished' : 'abandoned';
      rec.meta.endedAt = s.now;
      if (s.result) rec.meta.result = { winners: s.result.winners, ranking: s.result.ranking.map((r) => ({ pid: r.player, name: s.players.find((p) => p.id === r.player)!.name, score: r.score, rank: r.rank })) };
    }
  }

  /** Lazy deadlines: called on every read of a running room. */
  async function advance(id: string, rec: RoomRec): Promise<boolean> {
    const s = rec.state;
    if (!s || rec.meta.status !== 'running') return false;
    const t = now();
    const d = nextDeadline(s);
    const idle = t - Math.max(rec.meta.startedAt ?? 0, ...Object.values(rec.lastActive)) > ABANDON_MS && ![...(presence.get(id)?.values() ?? [])].some((x) => t - x < 15_000);
    if ((d == null || d > t) && !idle) return false;
    await mutateRoom(id, (r, g) => {
      if (r.meta.status !== 'running') return false;
      const dd = nextDeadline(r.state!);
      if (idle) applyTo(r, g, { kind: 'abandon', by: 'server', at: t, reason: 'no participant remained active' });
      else if (dd != null && dd <= t) applyTo(r, g, { kind: 'tick', by: 'server', at: t });
      else return false;
    });
    return true;
  }

  async function afterChange(id: string) {
    const rec = (await store.read<RoomRec>(roomKey(id), 0))?.value;
    if (!rec) return;
    if (rec.meta.status === 'finished' || rec.meta.status === 'abandoned') await finalize(id);
    if (rec.meta.gameId === 'circuit' && rec.state?.status === 'running') await circuitStageRooms(id, rec);
  }

  // ───────────── post-match: history, ratings, achievements, series, circuits ─────────────
  async function finalize(id: string) {
    let claimed = false;
    const claim = await store.mutate<RoomRec>(roomKey(id), (r) => {
      claimed = false;
      if (!r || r.meta.finalized || (r.meta.finalizingAt && now() - r.meta.finalizingAt < 60_000)) return undefined;
      r.meta.finalizingAt = now(); claimed = true; return r;
    });
    const rec = claim.value;
    if (!claimed || !rec) return;
    const m = rec.meta, s = rec.state!;
    const g = await resolveGame(m.gameId);
    const uid = (pid: string) => m.members.find((x) => x.pid === pid)?.userId;
    if (m.status === 'finished' && m.result) {
      const R = m.result.ranking;
      const mid = s.scoreHistory[Math.floor(s.scoreHistory.length / 2)];
      for (const r of R) {
        const u = uid(r.pid); if (!u) continue;
        const ach: string[] = [];
        if (m.result.winners.includes(r.pid)) {
          ach.push('first_win');
          if (mid && Object.keys(mid.scores).length > 2 && Math.min(...Object.values(mid.scores)) === mid.scores[r.pid]) ach.push('comeback');
          if (!s.contracts.some((c) => c.defaults.some((d) => d.party === r.pid))) ach.push('clean_hands');
        }
        if (m.gameId === 'minority' && s.result?.ranking.find((x) => x.player === r.pid)?.qualified) ach.push('qualified');
        if (m.gameId === 'mirror' && (s.game.results as any[]).every((x) => !x.readBy[r.pid])) ach.push('unread');
        if (s.contracts.filter((c) => c.status === 'completed' && c.parties.includes(r.pid)).length >= 5) ach.push('covenant');
        if (m.gameId === 'circuit' && m.result.winners.includes(r.pid)) ach.push('circuit');
        await updUser(u, (d) => {
          d.history = [{ id: m.id, name: m.name, gameId: m.gameId, endedAt: m.endedAt ?? now(), rank: r.rank, of: R.length, score: r.score, won: m.result!.winners.includes(r.pid) }, ...d.history.filter((h) => h.id !== m.id)].slice(0, 100);
          for (const k of ach) if (!d.achievements.some((a) => a.key === k)) d.achievements.push({ key: k, at: now(), room: m.id });
          d.rooms = d.rooms.filter((x) => x !== m.id);
        });
      }
      if (m.ranked && !m.gameId.startsWith('custom:')) await rate(m, R, g);
      if (m.series) await seriesAdvance(m);
      if (m.parent) await circuitFeed(m);
    } else for (const x of m.members) await updUser(x.userId, (d) => { d.rooms = d.rooms.filter((r) => r !== m.id); });
    await indexLobby(m);
    await store.mutate<RoomRec>(roomKey(id), (r) => { if (!r) return undefined; r.meta.finalized = true; return r; });
  }

  async function rate(m: Meta, R: NonNullable<Meta['result']>['ranking'], g: GameModule) {
    const sea = season(now());
    const ids = R.map((r) => m.members.find((x) => x.pid === r.pid)!.userId);
    const docs = await Promise.all(ids.map(async (u) => (await store.read<Record<string, Rating>>(`ratings/${u}`, 0))?.value ?? {}));
    for (const board of [m.gameId, R.length === 2 ? 'duel' : 'group']) {
      const cur: Record<string, Rating> = {};
      ids.forEach((u, i) => (cur[u] = docs[i][board] ?? fresh(sea)));
      const next = rateMatch(R.map((r, i) => ({ id: ids[i], rank: r.rank })), cur, sea);
      ids.forEach((u, i) => (docs[i][board] = next[u]));
    }
    for (let i = 0; i < ids.length; i++) {
      await store.put(`ratings/${ids[i]}`, docs[i]);
      for (const board of [m.gameId, R.length === 2 ? 'duel' : 'group']) {
        const rt = docs[i][board];
        await store.mutate<{ entries: any[] }>(`index/leaders/${board}`, (cur) => {
          const e = (cur?.entries ?? []).filter((x) => x.userId !== ids[i]);
          e.push({ userId: ids[i], name: R[i].name, r: Math.round(rt.r), rd: Math.round(rt.rd), n: rt.n, wins: rt.wins, rank: rankName(rt), season: rt.season });
          e.sort((a, b) => b.r - 2 * b.rd - (a.r - 2 * a.rd));
          return { entries: e.slice(0, 100) };
        });
      }
    }
  }

  async function seriesAdvance(m: Meta) {
    const winnerUid = m.result!.winners.length === 1 ? m.members.find((x) => x.pid === m.result!.winners[0])!.userId : null;
    const r = await store.mutate<any>(`series/${m.series!.id}`, (sr) => {
      if (!sr || sr.games.some((x: any) => x.roomId === m.id)) return undefined;
      sr.games.push({ roomId: m.id, winner: winnerUid });
      if (winnerUid) sr.wins[winnerUid] = (sr.wins[winnerUid] ?? 0) + 1;
      const need = Math.ceil(sr.bestOf / 2);
      const champ = Object.entries(sr.wins).find(([, n]) => (n as number) >= need)?.[0];
      if (champ || sr.games.length >= sr.bestOf + 2) {
        // Drawn games are replayed up to twice; after that the player with more wins takes it, else it is undecided.
        const [a, b] = sr.players.map((p: any) => sr.wins[p.userId] ?? 0);
        sr.status = 'done'; sr.champion = champ ?? (a > b ? sr.players[0].userId : b > a ? sr.players[1].userId : null);
      }
      return sr;
    });
    const sr = r.value;
    if (!sr) return;
    if (sr.status === 'done') { if (sr.champion) await updUser(sr.champion, (d) => { if (!d.achievements.some((a) => a.key === 'champion')) d.achievements.push({ key: 'champion', at: now(), room: m.id }); }); return; }
    // Rematch with altered initial conditions: new seed, next variant, seats swapped.
    const members = sr.players.slice().reverse().map((p: any) => ({ userId: p.userId, name: p.name, ready: true }));
    const next = await createRoom({ gameId: m.gameId, name: `${sr.name} — game ${sr.games.length + 1}`, hostId: members[0].userId, members, config: { ...m.config, variant: sr.games.length }, visibility: m.visibility, ranked: m.ranked, series: { id: sr.id, index: sr.games.length }, start: true });
    await store.mutate<RoomRec>(roomKey(m.id), (x) => { if (!x) return undefined; x.meta.next = next; return x; });
  }

  async function circuitStageRooms(id: string, rec: RoomRec) {
    const req = rec.state!.game.stageRequest as { n: number; gameId: string; players: string[]; config: any } | null;
    if (!req || rec.state!.game.stageRooms[req.n]) return;
    const members = req.players.map((pid) => { const mm = rec.meta.members.find((x) => x.pid === pid)!; return { userId: mm.userId, name: mm.name, ready: true }; });
    const cfg = { ...req.config };
    // Privileges bought in the circuit become per-user starting conditions; stage pids follow member order.
    const toStagePid = (pid: string) => `p${req.players.indexOf(pid) + 1}`;
    if (cfg.startAdjust) cfg.startAdjust = Object.fromEntries(Object.entries(cfg.startAdjust).map(([p, v]) => [toStagePid(p), v]));
    if (cfg.insight) cfg.insight = (cfg.insight as string[]).map(toStagePid);
    const roomId = await createRoom({ gameId: req.gameId, name: `${rec.meta.name} — stage ${req.n}`, hostId: rec.meta.hostId, members, config: cfg, visibility: rec.meta.visibility, parent: { circuit: id, stage: req.n }, start: true });
    await mutateRoom(id, (r, g) => { if (r.state!.game.stageRooms[req.n]) return false; applyTo(r, g, { kind: 'server.game', by: 'server', at: now(), action: { type: 'stageRoom', n: req.n, roomId } }); });
  }

  async function circuitFeed(m: Meta) {
    const c = (await store.read<RoomRec>(roomKey(m.parent!.circuit), 0))?.value;
    if (!c) return;
    const toCircuitPid = (stagePid: string) => { const u = m.members.find((x) => x.pid === stagePid)!.userId; return c.meta.members.find((x) => x.userId === u)!.pid!; };
    const ranking = m.result!.ranking.map((r) => ({ pid: toCircuitPid(r.pid), rank: r.rank, score: r.score }));
    await mutateRoom(c.meta.id, (r, g) => {
      if (r.state!.status !== 'running' || r.state!.game.results.some((x: any) => x.n === m.parent!.stage)) return false;
      applyTo(r, g, { kind: 'server.game', by: 'server', at: now(), action: { type: 'stageResult', n: m.parent!.stage, ranking, winners: m.result!.winners.map(toCircuitPid) } });
    });
    await afterChange(c.meta.id);
  }

  // ───────────── views ─────────────
  function presenceOf(id: string, rec: RoomRec) {
    const p = presence.get(id) ?? new Map(), t = now();
    return Object.fromEntries(rec.meta.members.map((m) => [m.pid ?? m.userId, (t - (p.get(m.userId) ?? 0) < 8000) || (t - (rec.lastActive[m.userId] ?? 0) < 30_000)]));
  }
  async function payload(id: string, rec: RoomRec, version: string, u: UserDoc | null) {
    const m = rec.meta, g = await resolveGame(m.gameId);
    const member = u ? m.members.find((x) => x.userId === u.id) : undefined;
    const series = m.series ? (await store.read<any>(`series/${m.series.id}`, 2000))?.value : null;
    const room = {
      id: m.id, code: m.code, name: m.name, gameId: m.gameId, config: { ...g.defaultConfig, ...m.config }, hostId: m.hostId, visibility: m.visibility,
      hasPassword: !!m.passHash, allowSpectators: m.allowSpectators, status: m.status, ranked: m.ranked, bestOf: m.bestOf, parent: m.parent, next: m.next,
      members: m.members.map((x) => ({ userId: x.userId, name: x.name, ready: x.ready, pid: x.pid })),
      you: { userId: u?.id, pid: member?.pid ?? null, spectator: !member || (m.status !== 'lobby' && !member.pid) },
      result: m.result, game: { id: m.gameId, title: g.title, chamber: g.chamber, tagline: g.tagline, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers, duration: g.duration, skills: g.skills, rulesShort: g.rulesShort, defaultConfig: g.defaultConfig, configFields: g.configFields, duel: !!g.duel, kind: 'custom', generic: !!g.ui },
      series: series ? { bestOf: series.bestOf, wins: series.wins, games: series.games.length, status: series.status, champion: series.champion, players: series.players } : undefined,
    };
    if (!rec.state) return { version, room, presence: presenceOf(id, rec), serverNow: now() };
    const view: any = project(rec.state, g, member?.pid ?? null, { blocked: new Set(member ? rec.blocks[member.userId] ?? [] : []) });
    if (view.timeline.length > 400) view.timeline = view.timeline.slice(-400);
    if (g.ui) view.board = g.ui(rec.state, member?.pid ?? null, rec.state.status !== 'running');
    return { version, room, view, presence: presenceOf(id, rec), serverNow: now() };
  }

  async function sync(id: string, u: UserDoc | null, v: string | null) {
    let doc = await store.read<RoomRec>(roomKey(id), 600);
    if (!doc) err('No room with that id.');
    if (await advance(id, doc!.value)) { doc = await store.read<RoomRec>(roomKey(id), 0); await afterChange(id); }
    const rec = doc!.value;
    if (u && rec.meta.members.some((x) => x.userId === u.id)) { const p = presence.get(id) ?? new Map(); p.set(u.id, now()); presence.set(id, p); }
    if (rec.meta.status !== 'lobby' && rec.meta.status !== 'running' && !rec.meta.finalized) await finalize(id);
    if (!rec.meta.members.some((x) => x.userId === u?.id) && !rec.meta.allowSpectators && rec.meta.status !== 'lobby') err('This room does not allow spectators.');
    if (v && v === doc!.version) return { unchanged: true, serverNow: now(), presence: presenceOf(id, rec), nextDeadline: rec.state ? nextDeadline(rec.state) : null };
    return payload(id, rec, doc!.version, u);
  }

  function sanitize(raw: any) {
    const out: any = JSON.parse(JSON.stringify(raw));
    delete out.by; delete out.at;
    if (out.kind === 'chat' && typeof out.text === 'string') out.text = maskContact(out.text);
    if (out.kind === 'contract.propose' && out.draft) { if (typeof out.draft.note === 'string') out.draft.note = maskContact(out.draft.note); if (typeof out.draft.title === 'string') out.draft.title = maskContact(out.draft.title); }
    if (out.kind === 'group.create' && typeof out.name === 'string') out.name = maskContact(out.name);
    if (out.kind === 'commit.seal') { const text = maskContact(String(out.text ?? '')); const salt = crypto.randomBytes(12).toString('hex'); Object.assign(out, { text, salt, digest: sha256(`${salt}:${text}`) }); }
    return out;
  }

  async function command(id: string, u: UserDoc, nonce: string, raw: any) {
    if (typeof nonce !== 'string' || nonce.length < 8 || nonce.length > 64) err('Missing request nonce.');
    if (!raw || typeof raw !== 'object' || !ALLOWED.has(raw.kind)) err('Unknown command.');
    if (JSON.stringify(raw).length > 32_000) err('Command too large.');
    const clean = sanitize(raw);
    let duplicate = false;
    const r = await mutateRoom(id, (rec, g) => {
      if (!rec.state || rec.meta.status !== 'running') err('No match in progress.');
      const member = rec.meta.members.find((x) => x.userId === u.id);
      if (!member?.pid) err('Spectators cannot act.');
      const seen = rec.nonces[u.id] ?? [];
      if (seen.includes(nonce)) { duplicate = true; return false; }
      applyTo(rec, g, { ...clean, by: member!.pid!, at: Math.max(now(), rec.state!.now) } as Command);
      rec.nonces[u.id] = [...seen.slice(-199), nonce];
      rec.lastActive[u.id] = now();
    });
    if (!duplicate) await afterChange(id);
    const fresh2 = await store.read<RoomRec>(roomKey(id), 0);
    return { ok: true, duplicate, sync: await payload(id, fresh2!.value, fresh2!.version, u) };
  }

  async function replay(id: string, u: UserDoc, perspective: string) {
    const rec = (await store.read<RoomRec>(roomKey(id), 5000))?.value;
    if (!rec) err('Unknown match.');
    const m = rec!.meta;
    if (m.status !== 'finished' && m.status !== 'abandoned') err('Replays are available after the match concludes.');
    const member = m.members.find((x) => x.userId === u.id);
    if (!member && m.visibility === 'private') err('This replay is private.');
    const g = await resolveGame(m.gameId), viewer = member?.pid ?? null, reveal = perspective === 'omniscient';
    const players = m.members.map((x, i) => ({ id: x.pid!, name: x.name, seat: i, active: true }));
    const s = createMatch({ id: m.id, gameId: m.gameId, config: m.config, seed: m.seed!, players, createdAt: m.startedAt! }, g);
    const frames: any[] = [];
    const frame = () => frames.push({ at: s.now, label: s.phase.label, round: s.phase.round, seq: s.seq, accounts: project(s, g, viewer).accounts, scores: reveal || g.scoresPublic !== false ? g.scores(s) : null, game: g.view(s, viewer, reveal), board: g.ui?.(s, viewer, reveal) });
    frame();
    let last = s.phase.key + s.phase.round;
    for (const c of rec!.log) { applyCommand(s, c, g); const k = s.phase.key + s.phase.round + s.status; if (k !== last) { frame(); last = k; } }
    const fin = project(s, g, viewer);
    return { meta: { id: m.id, name: m.name, gameId: m.gameId, title: g.title, startedAt: m.startedAt, endedAt: m.endedAt, result: m.result }, players: s.players, me: viewer, perspective, frames, timeline: fin.timeline, contracts: fin.contracts, resources: fin.resources, scoreHistory: s.scoreHistory, result: s.result, highlights: g.highlights?.(s) ?? [], generic: !!g.ui };
  }

  // ───────────── matchmaking ─────────────
  async function tryMatch(gameId: string) {
    const g = GAMES[gameId]; if (!g) return;
    const ideal = g.duel ? 2 : g.ideal ?? Math.min(g.maxPlayers, Math.max(g.minPlayers, 5));
    let group: any[] | null = null;
    await store.mutate<{ entries: any[] }>(`queue/${gameId}`, (q) => {
      const e = q?.entries ?? [];
      const oldest = e[0] ? now() - e[0].at : 0;
      const n = e.length >= ideal ? ideal : e.length >= g.minPlayers && oldest > 45_000 ? Math.min(e.length, g.maxPlayers) : 0;
      if (!n) return undefined;
      // Rating-aware window: the n consecutive (by rating) entries with the smallest spread that include the oldest waiter.
      const sorted = e.slice().sort((a, b) => a.r - b.r);
      let best = sorted.slice(0, n), spread = Infinity;
      for (let i = 0; i + n <= sorted.length; i++) { const w = sorted.slice(i, i + n); if (!w.some((x) => x.userId === e[0].userId)) continue; const sp = w[n - 1].r - w[0].r; if (sp < spread) { spread = sp; best = w; } }
      group = best;
      return { entries: e.filter((x) => !best.some((b) => b.userId === x.userId)) };
    });
    if (!group) return;
    const members = (group as any[]).map((x) => ({ userId: x.userId, name: x.name, ready: true }));
    const id = await createRoom({ gameId, name: `Ranked ${g.title.replace(/^The /, '')}`, hostId: members[0].userId, members, visibility: 'public', ranked: true, start: true });
    for (const m of members) await updUser(m.userId, (d) => { d.matched = id; d.queues = d.queues.filter((q) => q !== gameId); });
    await afterChange(id);
  }

  // ───────────── HTTP routing ─────────────
  async function handle(req: Req): Promise<Res> {
    try { return await route(req); }
    catch (e: any) {
      if (e instanceof RuleError) return { status: 400, json: { error: e.message } };
      if (e instanceof Conflict) return { status: 409, json: { error: 'The table is busy — please try again.' } };
      console.error('service error', e);
      return { status: 500, json: { error: 'Internal error.' } };
    }
  }

  async function route(req: Req): Promise<Res> {
    const p = req.path.replace(/\/+$/, ''), M = req.method, b = req.body ?? {};
    // Per-user limits for signed-in requests, per-IP limits for anonymous ones (sign-up, login).
    const auth = String(req.headers.authorization ?? '');
    // Sign-up, login and guest creation are always limited per IP, so a made-up token cannot buy a looser limit.
    const anonRoute = p === '/api/guest' || p === '/api/register' || p === '/api/login';
    const bkey = auth.length > 27 && !anonRoute ? 'u:' + auth.slice(-24) : 'ip:' + req.ip;
    const bk = buckets.get(bkey) ?? (bkey.startsWith('u:') ? new Bucket(10, 60) : new Bucket(3, 40)); buckets.set(bkey, bk);
    if (buckets.size > 20_000) buckets.clear();
    if (M === 'POST' && !bk.take()) return { status: 429, json: { error: 'Too many requests. Slow down.' } };
    if (p === '/api/health') {
      const k = store.kv.kind;
      const warning = k === 'vercel-blob' ? 'Vercel Blob is a stopgap store: every command is a Blob write, and the Hobby allowance is small. Connect Postgres (Neon) or Redis (Upstash) for real use.'
        : k === 'file' && process.env.VERCEL ? 'No shared store is configured: state lives in one function instance and will be lost. Connect Postgres, Redis or Blob.' : undefined;
      return ok({ ok: true, store: k, warning, now: now() });
    }
    if (p === '/api/games') return ok(gameInfo());
    if (p === '/api/achievements') return ok(ACHIEVEMENTS);
    if (p === '/api/guest' && M === 'POST') {
      const name = cleanName(b.name); if (!name) err('Choose a name of 2–20 letters, digits, spaces, dots, dashes or underscores.');
      const u = newUser(name!); await store.create(`users/${u.id}`, u); return ok(await session(u));
    }
    if (p === '/api/register' && M === 'POST') {
      const username = cleanName(b.username)?.toLowerCase().replace(/\s/g, '');
      if (!username || username.length < 3) err('Usernames need 3–20 letters, digits, dots, dashes or underscores.');
      if (typeof b.password !== 'string' || b.password.length < 10 || b.password.length > 128) err('Passwords need at least 10 characters.');
      const u = newUser(cleanName(b.displayName) ?? username!, { username, passHash: await hashPassword(b.password), guest: false });
      try { await store.create(`usernames/${username}`, { id: u.id }); } catch (e) { if (e instanceof Conflict) err('That username is taken.'); throw e; }
      await store.create(`users/${u.id}`, u); return ok(await session(u));
    }
    if (p === '/api/login' && M === 'POST') {
      const ref = await store.read<{ id: string }>(`usernames/${String(b.username ?? '').toLowerCase().trim()}`, 0);
      const u = ref ? (await store.read<UserDoc>(`users/${ref.value.id}`, 0))?.value : null;
      const good = u?.passHash ? await verifyPassword(String(b.password ?? ''), u.passHash) : (await hashPassword('equalise'), false);
      if (!u || !good) err('Unknown username or wrong password.');
      return ok(await session(u!));
    }
    if (p === '/api/logout' && M === 'POST') { await store.kv.del(`sessions/${sha256(String(req.headers.authorization ?? '').replace(/^Bearer /, ''))}`); return ok({ ok: true }); }
    const u = await userFrom(req);
    const pub = p.match(/^\/api\/profile\/([A-Za-z0-9]+)$/);
    if (pub) {
      const d = (await store.read<UserDoc>(`users/${pub[1]}`, 5000))?.value; if (!d) err('Unknown player.');
      const ratings = (await store.read<Record<string, Rating>>(`ratings/${d!.id}`, 5000))?.value ?? {};
      const show = d!.profile.publicStats || d!.id === u?.id;
      return ok({ id: d!.id, name: d!.name, profile: d!.profile, guest: d!.guest, achievements: d!.achievements.map((a) => ({ ...a, ...ACHIEVEMENTS[a.key] })), ratings: show ? Object.fromEntries(Object.entries(ratings).map(([k, r]) => [k, { ...r, rank: rankName(r) }])) : null, history: show ? d!.history.slice(0, 30) : null });
    }
    if (p === '/api/leaderboard') return ok((await store.read(`index/leaders/${req.query.get('board') ?? 'group'}`, 10_000))?.value ?? { entries: [] });
    if (p === '/api/custom' && M === 'GET') {
      let idx = (await store.read<{ games: any[] }>('index/custom', 5000))?.value;
      if (!idx || !idx.games.some((x) => x.featured)) {
        // Seed the featured examples (authored by the institution) on first use.
        for (const [key, def] of Object.entries(TEMPLATES)) {
          const id = `featured${key[0].toUpperCase()}${key.slice(1)}`.replace(/[^A-Za-z0-9]/g, '');
          await store.mutate<any>(`custom/${id}`, (d) => d ?? { id, owner: 'system', ownerName: 'The Institution', versions: [{ v: 1, def, at: now() }], published: 1, ratings: {}, plays: 0, featured: true, createdAt: now() });
          await store.mutate<{ games: any[] }>('index/custom', (cur) => { const games = (cur?.games ?? []).filter((x) => x.id !== id); games.unshift({ id, gameId: `custom:${id}@1`, title: def.title, tagline: def.tagline ?? '', author: 'The Institution', players: def.players, rating: 0, votes: 0, featured: true, updatedAt: now() }); return { games }; });
        }
        idx = (await store.read<{ games: any[] }>('index/custom', 0))?.value;
      }
      return ok(idx ?? { games: [] });
    }
    if (p === '/api/custom/validate' && M === 'POST') return ok(validateDef(b.def, { simulate: true }));
    const cg = p.match(/^\/api\/custom\/([A-Za-z0-9]+)$/);
    if (cg && cg[1] !== 'mine' && M === 'GET') {
      const d = (await store.read<any>(`custom/${cg[1]}`, 2000))?.value; if (!d) err('Unknown custom game.');
      const owner = d.owner === u?.id;
      // Unpublished drafts are visible only to their author; others see only the published version.
      if (!owner && d.published == null) err('Unknown custom game.');
      const versions = owner ? d.versions : d.versions.filter((x: any) => x.v === d.published);
      return ok({ id: d.id, ownerName: d.ownerName, owner, featured: !!d.featured, published: d.published, versions, rating: avg(d.ratings), votes: Object.keys(d.ratings ?? {}).length, myRating: u ? d.ratings?.[u.id] : undefined });
    }
    if (!u) return { status: 401, json: { error: 'Sign in first.' } };

    if (p === '/api/me') return ok({ user: pubUser(u) });
    if (p === '/api/me/profile' && M === 'POST') {
      await updUser(u.id, (d) => {
        if (typeof b.sigil === 'string' && ['◇', '▢', '△', '○', '◈', '✦', '☉', '⬡'].includes(b.sigil)) d.profile.sigil = b.sigil;
        if (['gold', 'ivory', 'azure', 'verdigris', 'vermilion'].includes(b.accent)) d.profile.accent = b.accent;
        if (typeof b.publicStats === 'boolean') d.profile.publicStats = b.publicStats;
      });
      return ok({ ok: true });
    }
    if (p === '/api/lobby') {
      for (const q of u.queues) await tryMatch(q);
      const me = (await store.read<UserDoc>(`users/${u.id}`, 0))!.value;
      const lobby = ((await store.read<{ rooms: Summary[] }>('index/lobby', 2500))?.value.rooms ?? []);
      const mine = (await Promise.all(me.rooms.slice(0, 12).map(async (id) => (await store.read<RoomRec>(roomKey(id), 3000))?.value.meta))).filter((x): x is Meta => !!x && (x.status === 'lobby' || x.status === 'running'));
      const queues: Record<string, number> = {};
      for (const q of me.queues) queues[q] = (await store.read<{ entries: any[] }>(`queue/${q}`, 2000))?.value.entries.length ?? 0;
      if (me.matched) await updUser(u.id, (d) => { delete d.matched; });
      return ok({ rooms: lobby, myRooms: await Promise.all(mine.map(summary)), inQueue: me.queues, queues, matched: me.matched });
    }
    if (p === '/api/queue' && M === 'POST') {
      const gameId = String(b.gameId); if (!GAMES[gameId] || gameId === 'circuit') err('That game has no matchmaking queue.');
      if (b.leave) {
        await store.mutate<{ entries: any[] }>(`queue/${gameId}`, (q) => ({ entries: (q?.entries ?? []).filter((x) => x.userId !== u.id) }));
        await updUser(u.id, (d) => { d.queues = d.queues.filter((x) => x !== gameId); });
        return ok({ ok: true });
      }
      const rt = (await store.read<Record<string, Rating>>(`ratings/${u.id}`, 0))?.value?.[gameId];
      await store.mutate<{ entries: any[] }>(`queue/${gameId}`, (q) => { const e = q?.entries ?? []; if (e.some((x) => x.userId === u.id)) return undefined; return { entries: [...e, { userId: u.id, name: u.name, at: now(), r: rt?.r ?? 1500 }] }; });
      await updUser(u.id, (d) => { if (!d.queues.includes(gameId)) d.queues.push(gameId); });
      await tryMatch(gameId);
      return ok({ ok: true });
    }
    if (p === '/api/history') return ok(u.history);
    if (p === '/api/rooms' && M === 'POST') {
      const g = await resolveGame(String(b.gameId));
      const mineOpen = (await Promise.all(u.rooms.slice(0, 10).map(async (id) => (await store.read<RoomRec>(roomKey(id), 3000))?.value.meta))).filter((x) => x?.status === 'lobby' && x.hostId === u.id).length;
      if (mineOpen >= 3) err('You already host several open lobbies.');
      const id = await createRoom({ gameId: g.id, name: String(b.name ?? '').trim() || `${u.name}’s ${g.title.replace(/^The /, '')}`, hostId: u.id, members: [{ userId: u.id, name: u.name, ready: true }], config: b.config, visibility: b.visibility === 'private' ? 'private' : 'public', password: b.password || undefined, allowSpectators: b.allowSpectators !== false, bestOf: Number(b.bestOf) || undefined });
      return ok({ room: id });
    }
    if (p === '/api/rooms/join' && M === 'POST') {
      const id = b.roomId ? String(b.roomId) : (await store.read<{ roomId: string }>(`codes/${String(b.code ?? '').toUpperCase().trim()}`, 10_000))?.value.roomId;
      if (!id) err('No room with that code.');
      const cur = (await store.read<RoomRec>(roomKey(id!), 0))?.value; if (!cur) err('No room with that code.');
      const m = cur!.meta;
      if (m.members.some((x) => x.userId === u.id)) return ok({ room: id });
      if (m.passHash && !(await verifyPassword(String(b.password ?? ''), m.passHash))) err('Incorrect room password.');
      if (m.status === 'lobby' && !b.spectate) {
        const g = await resolveGame(m.gameId);
        await mutateRoom(id!, (rec) => { if (rec.meta.members.some((x) => x.userId === u.id)) return false; if (rec.meta.members.length >= g.maxPlayers) err('The room is full.'); if (rec.meta.status !== 'lobby') err('The match has already begun.'); rec.meta.members.push({ userId: u.id, name: u.name, ready: false }); });
        await updUser(u.id, (d) => { d.rooms = [id!, ...d.rooms.filter((x) => x !== id)].slice(0, 40); });
        await indexLobby((await store.read<RoomRec>(roomKey(id!), 0))!.value.meta);
        return ok({ room: id });
      }
      if (!m.allowSpectators) err('This room does not allow spectators.');
      return ok({ room: id, spectator: true });
    }
    const rm = p.match(/^\/api\/rooms\/([A-Za-z0-9_-]+)\/([a-z]+)$/);
    if (rm) {
      const [, id, action] = rm;
      if (action === 'sync') return ok(await sync(id, u, req.query.get('v')));
      if (action === 'notes') {
        if (M === 'GET') return ok((await store.read(`notes/${id}/${u.id}`, 0))?.value ?? {});
        const s = JSON.stringify(b.notes ?? null); if (s.length > 100_000) err('Notebook too large.');
        await store.put(`notes/${id}/${u.id}`, JSON.parse(s)); return ok({ ok: true });
      }
      if (action === 'cmd') return ok(await command(id, u, String(b.nonce ?? ''), b.cmd));
      if (action === 'block') { await mutateRoom(id, (rec) => { const set = new Set(rec.blocks[u.id] ?? []); b.on ? set.add(String(b.pid)) : set.delete(String(b.pid)); rec.blocks[u.id] = [...set]; }); return ok({ ok: true }); }
      if (action === 'report') {
        const rec = (await store.read<RoomRec>(roomKey(id), 0))?.value;
        const msg = rec?.state?.channels.flatMap((c) => c.messages).find((x) => x.id === b.messageId);
        await store.put(`reports/${now()}-${newId(6)}`, { at: now(), roomId: id, reporter: u.id, messageId: msg?.id, from: msg?.from, text: msg?.text, reason: String(b.reason ?? '').slice(0, 300) });
        return ok({ ok: true });
      }
      const lobbyOp = (fn: (rec: RoomRec, g: GameModule) => void | false, hostOnly = false) => mutateRoom(id, (rec, g) => {
        if (rec.meta.status !== 'lobby') err('That lobby is not open.');
        if (!rec.meta.members.some((x) => x.userId === u.id)) err('You are not in that lobby.');
        if (hostOnly && rec.meta.hostId !== u.id) err('Only the host can do that.');
        return fn(rec, g);
      });
      if (action === 'ready') { await lobbyOp((rec) => { rec.meta.members.find((x) => x.userId === u.id)!.ready = !!b.ready; }); return ok({ ok: true }); }
      if (action === 'config') {
        const passHash = typeof b.password === 'string' ? (b.password ? await hashPassword(b.password.slice(0, 64)) : null) : undefined;
        const { rec } = await lobbyOp((r, g) => {
          if (b.config) r.meta.config = { ...r.meta.config, ...cleanConfig(g, b.config) };
          if (b.visibility) r.meta.visibility = b.visibility === 'private' ? 'private' : 'public';
          if (typeof b.allowSpectators === 'boolean') r.meta.allowSpectators = b.allowSpectators;
          if (passHash !== undefined) r.meta.passHash = passHash ?? undefined;
          if (b.bestOf !== undefined) r.meta.bestOf = (g.duel || g.id === 'mirror') && [3, 5, 7].includes(Number(b.bestOf)) ? Number(b.bestOf) : undefined;
          for (const x of r.meta.members) if (x.userId !== r.meta.hostId) x.ready = false;
        }, true);
        await indexLobby(rec.meta); return ok({ ok: true });
      }
      if (action === 'kick') { const { rec } = await lobbyOp((r) => { if (b.user === u.id) err('Leave instead.'); r.meta.members = r.meta.members.filter((x) => x.userId !== b.user); }, true); await updUser(String(b.user), (d) => { d.rooms = d.rooms.filter((x) => x !== id); }); await indexLobby(rec.meta); return ok({ ok: true }); }
      if (action === 'leave') {
        const cur = (await store.read<RoomRec>(roomKey(id), 0))?.value;
        if (cur?.meta.status === 'lobby') {
          const { rec } = await mutateRoom(id, (r) => {
            r.meta.members = r.meta.members.filter((x) => x.userId !== u.id);
            if (r.meta.hostId === u.id) { if (r.meta.members.length) r.meta.hostId = r.meta.members[0].userId; else r.meta.status = 'cancelled'; }
          });
          await updUser(u.id, (d) => { d.rooms = d.rooms.filter((x) => x !== id); });
          await indexLobby(rec.meta);
        }
        return ok({ ok: true });
      }
      if (action === 'start') {
        let seriesId: string | undefined;
        const { rec, g } = await lobbyOp((r, g) => {
          const notReady = r.meta.members.filter((x) => !x.ready && x.userId !== r.meta.hostId);
          if (notReady.length) err(`Waiting for: ${notReady.map((x) => x.name).join(', ')}.`);
          if (r.meta.bestOf && !r.meta.series) {
            if (r.meta.members.length !== 2) err('A best-of series needs exactly two players.'); seriesId = newId(10); r.meta.series = { id: seriesId, index: 0 }; r.meta.config.variant = 0; }
          startRec(r, g);
        }, true);
        if (seriesId) await store.put(`series/${seriesId}`, { id: seriesId, name: rec.meta.name, gameId: rec.meta.gameId, bestOf: rec.meta.bestOf, players: rec.meta.members.map((x) => ({ userId: x.userId, name: x.name })), games: [], wins: {}, status: 'running' });
        void g;
        await indexLobby(rec.meta); await afterChange(id);
        return ok({ ok: true });
      }
    }
    const rp = p.match(/^\/api\/replay\/([A-Za-z0-9_-]+)$/);
    if (rp) return ok(await replay(rp[1], u, req.query.get('perspective') ?? 'self'));

    // ───── Game Architect ─────
    if (p === '/api/custom' && M === 'POST') {
      // Player-written text in a design is masked like chat; expressions are left untouched.
      if (b.def && typeof b.def === 'object') {
        const d = b.def as any, m = (x: any) => (typeof x === 'string' ? maskContact(x) : x);
        d.title = m(d.title); d.tagline = m(d.tagline); d.description = m(d.description);
        for (const r of Array.isArray(d.resources) ? d.resources : []) r.label = m(r.label);
        for (const f of Array.isArray(d.submit?.fields) ? d.submit.fields : []) { f.label = m(f.label); if (Array.isArray(f.options)) f.options = f.options.map(m); }
      }
      const rep = validateDef(b.def, { simulate: false });
      if (rep.errors.length) return { status: 400, json: { error: 'The definition has errors.', report: rep } };
      const id = b.id ? String(b.id) : newId(10);
      const r = await store.mutate<any>(`custom/${id}`, (d) => {
        if (d && d.owner !== u.id) err('Only the author can save new versions.');
        const doc = d ?? { id, owner: u.id, ownerName: u.name, versions: [], published: null, ratings: {}, plays: 0, createdAt: now() };
        doc.versions.push({ v: doc.versions.length + 1, def: b.def, at: now() });
        if (doc.versions.length > 30) doc.versions = doc.versions.slice(-30);
        return doc;
      });
      await updUser(u.id, (x) => { x.designs = [id, ...(x.designs ?? []).filter((y) => y !== id)].slice(0, 50); });
      return ok({ id, version: r.value.versions.at(-1).v, report: rep });
    }
    const pubm = p.match(/^\/api\/custom\/([A-Za-z0-9]+)\/(publish|rate)$/);
    if (pubm && M === 'POST') {
      const [, id, act] = pubm;
      const r = await store.mutate<any>(`custom/${id}`, (d) => {
        if (!d) err('Unknown custom game.');
        if (act === 'publish') { if (d.owner !== u.id) err('Only the author can publish.'); const v = Number(b.version) || d.versions.at(-1).v; const ver = d.versions.find((x: any) => x.v === v); if (!ver) err('Unknown version.'); const rep = validateDef(ver.def, { simulate: true }); if (rep.errors.length) err('This version fails validation: ' + rep.errors[0]); d.published = v; }
        else { if (d.owner === u.id) err('Authors cannot rate their own games.'); if (d.published == null) err('Only published games can be rated.'); const s = Math.round(Number(b.stars)); if (!(s >= 1 && s <= 5)) err('Rate from 1 to 5.'); d.ratings[u.id] = s; }
        return d;
      });
      const d = r.value;
      if (d.published) {
        const def = d.versions.find((x: any) => x.v === d.published).def as CustomDef;
        await store.mutate<{ games: any[] }>('index/custom', (cur) => {
          const games = (cur?.games ?? []).filter((x) => x.id !== d.id);
          games.push({ id: d.id, gameId: `custom:${d.id}@${d.published}`, title: def.title, tagline: def.tagline ?? '', author: d.ownerName, players: def.players, rating: avg(d.ratings), votes: Object.keys(d.ratings).length, featured: !!d.featured, updatedAt: now() });
          games.sort((a, b) => Number(b.featured) - Number(a.featured) || b.rating - a.rating);
          return { games: games.slice(0, 200) };
        });
        if (act === 'publish') await updUser(u.id, (x) => { if (!x.achievements.some((a) => a.key === 'architect')) x.achievements.push({ key: 'architect', at: now(), room: '' }); });
      }
      return ok({ ok: true });
    }
    if (p === '/api/custom/mine') {
      const docs = await Promise.all((u.designs ?? []).map(async (id) => (await store.read<any>(`custom/${id}`, 2000))?.value));
      return ok({ designs: docs.filter(Boolean).map((d: any) => ({ id: d.id, title: d.versions.at(-1).def.title, versions: d.versions.length, published: d.published, updatedAt: d.versions.at(-1).at })) });
    }
    return { status: 404, json: { error: 'Not found.' } };
  }

  return { handle, store, _internal: { sync, command, finalize, tryMatch } };
}

const avg = (r: Record<string, number>) => { const v = Object.values(r ?? {}); return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : 0; };
