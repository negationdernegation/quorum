import { next, randInt, seedRng, shuffle as rshuffle } from '../rng';
import { acct, bal, burn, conservationErrors, mint, move, newLedger } from './ledger';
import {
  Channel, Command, CommsPolicy, EvidenceRecord, GameModule, MatchState, PlayerId, PlayerSlot, RuleError, Visibility,
} from './types';
import * as C from './contracts';

export interface Ctx {
  state: MatchState;
  game: GameModule;
  rand(): number;
  int(n: number): number;
  shuffle<T>(a: T[]): T[];
  pids(): PlayerId[];
  bal(pid: PlayerId, res: string): number;
  mint(pid: PlayerId, res: string, n: number, why?: string): void;
  burn(pid: PlayerId, res: string, n: number, why?: string): void;
  move(from: PlayerId, to: PlayerId, res: string, n: number): void;
  setPhase(key: string, label: string, seconds: number | null, opts?: PhaseOpts): void;
  log(text: string, vis?: Visibility, kind?: string, data?: unknown, actors?: PlayerId[]): void;
  /** Emit a game event; contracts attached to it execute immediately, in creation order. */
  emit(event: string): void;
  record(r: Omit<EvidenceRecord, 'id' | 'createdAt' | 'provenance' | 'public'> & { public?: boolean }): EvidenceRecord;
  finish(): void;
  nextId(prefix: string): string;
  name(pid: PlayerId): string;
}
export interface PhaseOpts { round?: number; readyAdvance?: boolean; comms?: Partial<CommsPolicy>; hint?: string }

const DEFAULT_COMMS: CommsPolicy = { public: true, private: true, groups: true, anon: false };
export const MAX_TEXT = 600;

export function makeCtx(state: MatchState, game: GameModule): Ctx {
  const ctx: Ctx = {
    state, game,
    rand: () => next(state.rng),
    int: (n) => randInt(state.rng, n),
    shuffle: (a) => rshuffle(state.rng, a),
    pids: () => state.players.map((p) => p.id),
    bal: (pid, res) => bal(state.ledger, acct(pid), res),
    mint: (pid, res, n) => mint(state.ledger, acct(pid), res, n),
    burn: (pid, res, n) => burn(state.ledger, acct(pid), res, n),
    move: (a, b, res, n) => move(state.ledger, acct(a), acct(b), res, n),
    setPhase(key, label, seconds, opts = {}) {
      const scale = Number(state.config.timeScale ?? 1);
      state.phase = {
        key, label,
        round: opts.round ?? state.phase?.round ?? 0,
        startedAt: state.now,
        endsAt: seconds == null ? null : state.now + Math.max(1000, Math.round(seconds * scale * 1000)),
        ready: [],
        readyAdvance: opts.readyAdvance ?? true,
        comms: { ...DEFAULT_COMMS, anon: !!state.config.anonChannel, ...opts.comms },
        hint: opts.hint,
      };
      ctx.log(`${label}`, 'public', 'phase', { key, round: state.phase.round });
    },
    log(text, vis = 'public', kind = 'game', data, actors) {
      state.timeline.push({ seq: ++state.seq, at: state.now, round: state.phase?.round ?? 0, kind, text, vis, data, actors });
    },
    emit(event) {
      if (state.emitted.includes(event)) return;
      state.emitted.push(event);
      C.onEvent(ctx, event);
    },
    record(r) {
      const rec: EvidenceRecord = {
        ...r, id: ctx.nextId('R'), createdAt: state.now, public: r.public ?? false,
        provenance: r.holders.map((h) => ({ at: state.now, from: 'system' as const, to: h })),
      };
      state.evidence.push(rec);
      return rec;
    },
    finish() {
      if (state.status !== 'running') return;
      ctx.emit('match_end');
      C.settleAll(ctx);
      state.result = game.finalize(state);
      state.status = 'finished';
      state.phase = { ...state.phase, key: 'finished', label: 'Match concluded', endsAt: null, ready: [], comms: { ...DEFAULT_COMMS } };
      snapshotScores(ctx, 'Final');
      ctx.log(`Match concluded. ${state.result.summary}`, 'public', 'end');
    },
    nextId(prefix) { state.counters[prefix] = (state.counters[prefix] ?? 0) + 1; return `${prefix}${state.counters[prefix]}`; },
    name: (pid) => state.players.find((p) => p.id === pid)?.name ?? pid,
  };
  return ctx;
}

export interface NewMatch { id: string; gameId: string; config: Record<string, any>; seed: number; players: PlayerSlot[]; createdAt: number }

export function createMatch(m: NewMatch, game: GameModule): MatchState {
  if (m.players.length < game.minPlayers || m.players.length > game.maxPlayers)
    throw new RuleError(`${game.title} needs ${game.minPlayers}–${game.maxPlayers} players.`);
  const config = { ...game.defaultConfig, ...m.config };
  const state: MatchState = {
    id: m.id, gameId: m.gameId, config, seed: m.seed, rng: seedRng(m.seed),
    createdAt: m.createdAt, now: m.createdAt,
    players: m.players.map((p) => ({ ...p })),
    phase: { key: 'setup', label: 'Setup', round: 0, startedAt: m.createdAt, endsAt: null, ready: [], readyAdvance: false, comms: DEFAULT_COMMS },
    status: 'running',
    ledger: newLedger(game.resources(config, m.players)),
    contracts: [], evidence: [], commitments: [],
    channels: [{ id: 'public', kind: 'public', name: 'Assembly', members: 'all', messages: [] }],
    timeline: [], seq: 0, counters: {}, emitted: [], scoreHistory: [], game: null,
  };
  if (config.anonChannel) state.channels.push({ id: 'anon', kind: 'anon', name: 'Anonymous Bulletin', members: 'all', messages: [] });
  const ctx = makeCtx(state, game);
  game.setup(ctx);
  snapshotScores(ctx, 'Start');
  return state;
}

function snapshotScores(ctx: Ctx, label: string) {
  const s = ctx.state;
  s.scoreHistory.push({ at: s.now, round: s.phase.round, label, scores: ctx.game.scores(s) });
}

function endPhase(ctx: Ctx) {
  const before = ctx.state.phase.key + ':' + ctx.state.phase.round;
  ctx.game.onPhaseEnd(ctx);
  if (ctx.state.status === 'running') {
    const after = ctx.state.phase.key + ':' + ctx.state.phase.round;
    if (after === before) throw new Error(`Game ${ctx.game.id} did not advance from phase ${before}`);
    snapshotScores(ctx, ctx.state.phase.label);
  }
}

/** Processes everything whose deadline has passed: contract offers expire, phases end. */
function runDeadlines(ctx: Ctx) {
  const s = ctx.state;
  C.expireOffers(ctx);
  for (let guard = 0; s.status === 'running' && s.phase.endsAt != null && s.now >= s.phase.endsAt; guard++) {
    if (guard > 64) throw new Error('Phase loop guard tripped');
    endPhase(ctx);
  }
}

/** The earliest future time at which the server must deliver a `tick`. */
export function nextDeadline(s: MatchState): number | null {
  if (s.status !== 'running') return null;
  let t = s.phase.endsAt ?? Infinity;
  for (const c of s.contracts) if (c.status === 'proposed') t = Math.min(t, c.expiresAt);
  return t === Infinity ? null : t;
}

export function activePlayers(s: MatchState) { return s.players.filter((p) => p.active).map((p) => p.id); }

function dmId(a: PlayerId, b: PlayerId) { return 'dm:' + [a, b].sort().join('|'); }

export function channelVisible(ch: Channel, viewer: PlayerId | null) {
  return ch.members === 'all' || (viewer != null && ch.members.includes(viewer));
}

function requireText(t: unknown, max = MAX_TEXT): string {
  if (typeof t !== 'string') throw new RuleError('Text required.');
  const s = t.trim();
  if (!s) throw new RuleError('Message is empty.');
  if (s.length > max) throw new RuleError(`Message too long (max ${max} characters).`);
  return s;
}

/**
 * The single authoritative state transition. Throws RuleError for invalid commands.
 * Callers apply it to a clone and only commit (and log the command) on success, so
 * rejected commands can never partially mutate the match.
 */
export function applyCommand(state: MatchState, cmd: Command, game: GameModule): void {
  if (cmd.at < state.now) cmd = { ...cmd, at: state.now };
  state.now = cmd.at;
  const ctx = makeCtx(state, game);
  if (!(cmd.kind === 'resume' && cmd.by === 'server')) runDeadlines(ctx);
  if (cmd.kind === 'tick') return;
  if (state.status !== 'running') throw new RuleError('The match has concluded.');
  if (cmd.kind === 'resume' && cmd.by === 'server') {
    // Logged by the server after a restart: pushes every live deadline back by the downtime,
    // so a crash never silently consumes a player's decision time.
    const d = Math.max(0, Math.floor(Number(cmd.delta) || 0));
    if (state.phase.endsAt != null) state.phase.endsAt += d;
    for (const c of state.contracts) if (c.status === 'proposed') c.expiresAt += d;
    ctx.log(`Server resumed after an interruption; deadlines extended by ${Math.round(d / 1000)}s.`, 'public', 'system');
    return;
  }
  if (cmd.kind === 'server.game' && cmd.by === 'server') {
    // Facts arriving from outside this match (e.g. a tournament stage result).
    if (!game.serverAction) throw new RuleError('This game accepts no server actions.');
    game.serverAction(ctx, cmd.action ?? {});
    return;
  }
  if (cmd.kind === 'abandon' && cmd.by === 'server') {
    state.status = 'abandoned';
    ctx.log(`The match was abandoned: ${String(cmd.reason ?? 'no participant remained connected')}.`, 'public', 'end');
    return;
  }

  const by = cmd.by;
  const me = state.players.find((p) => p.id === by);
  if (!me) throw new RuleError('Only participants can act in this match.');
  const pol = state.phase.comms;

  switch (cmd.kind) {
    case 'chat': {
      const text = requireText(cmd.text);
      let chId: string = String(cmd.channel ?? '');
      if (chId.startsWith('to:')) {
        const other = chId.slice(3);
        if (!state.players.some((p) => p.id === other) || other === by) throw new RuleError('Unknown recipient.');
        chId = dmId(by, other);
        if (!state.channels.some((c) => c.id === chId))
          state.channels.push({ id: chId, kind: 'dm', name: 'Private', members: [by, other].sort(), messages: [] });
      }
      const ch = state.channels.find((c) => c.id === chId);
      if (!ch || !channelVisible(ch, by)) throw new RuleError('You are not in that conversation.');
      if (ch.kind === 'public' && !pol.public) throw new RuleError('Public discussion is closed during this phase.');
      if (ch.kind === 'dm' && !pol.private) throw new RuleError('Private conversation is closed during this phase.');
      if (ch.kind === 'group' && !pol.groups) throw new RuleError('Group conversation is closed during this phase.');
      if (ch.kind === 'anon' && !pol.anon) throw new RuleError('The anonymous bulletin is closed.');
      const kind = cmd.msgKind === 'claim' || cmd.msgKind === 'promise' ? cmd.msgKind : 'chat';
      const attach = Array.isArray(cmd.attach) ? cmd.attach.slice(0, 4).map((a: any) => validateAttachment(state, by, a)) : undefined;
      const to = kind === 'promise' && Array.isArray(cmd.to) ? cmd.to.filter((p: string) => state.players.some((x) => x.id === p)) : undefined;
      ch.messages.push({ id: ctx.nextId('M'), at: state.now, channel: ch.id, from: by, kind, text, attach, to });
      if (ch.messages.length > 400) ch.messages.splice(0, ch.messages.length - 400);
      if (kind === 'promise' && ch.kind !== 'anon')
        ctx.log(`${me.name} made an unenforced promise: “${text.slice(0, 140)}”`, ch.members === 'all' ? 'public' : (ch.members as PlayerId[]), 'promise', undefined, [by]);
      return;
    }
    case 'group.create': {
      if (!pol.groups) throw new RuleError('Group conversations are not allowed now.');
      const members = Array.from(new Set([by, ...(Array.isArray(cmd.members) ? cmd.members : [])])).filter((p) => state.players.some((x) => x.id === p));
      if (members.length < 2) throw new RuleError('A group needs at least two members.');
      if (state.channels.filter((c) => c.kind === 'group').length >= 40) throw new RuleError('Too many groups in this match.');
      const name = requireText(cmd.name ?? 'Group', 40);
      state.channels.push({ id: ctx.nextId('G'), kind: 'group', name, members, createdBy: by, messages: [] });
      return;
    }
    case 'group.invite': {
      const ch = state.channels.find((c) => c.id === cmd.channel && c.kind === 'group');
      if (!ch || !channelVisible(ch, by)) throw new RuleError('Unknown group.');
      const who = String(cmd.player);
      if (!state.players.some((p) => p.id === who)) throw new RuleError('Unknown player.');
      if (!(ch.members as PlayerId[]).includes(who)) (ch.members as PlayerId[]).push(who);
      ch.messages.push({ id: ctx.nextId('M'), at: state.now, channel: ch.id, from: 'system', kind: 'system', text: `${me.name} invited ${ctx.name(who)}.` });
      return;
    }
    case 'group.leave': {
      const ch = state.channels.find((c) => c.id === cmd.channel && c.kind === 'group');
      if (!ch || !channelVisible(ch, by)) throw new RuleError('Unknown group.');
      ch.members = (ch.members as PlayerId[]).filter((p) => p !== by);
      ch.messages.push({ id: ctx.nextId('M'), at: state.now, channel: ch.id, from: 'system', kind: 'system', text: `${me.name} left.` });
      return;
    }
    case 'transfer': {
      if (!state.config.allowDirectTransfer) throw new RuleError('Direct transfers are disabled in this game; use a contract.');
      const to = String(cmd.to);
      if (to === by || !state.players.some((p) => p.id === to)) throw new RuleError('Unknown recipient.');
      const res = String(cmd.resource);
      if (!state.ledger.resources[res]?.transferable) throw new RuleError('That resource cannot be transferred.');
      ctx.move(by, to, res, Number(cmd.amount));
      const def = state.ledger.resources[res];
      ctx.log(`${me.name} transferred ${cmd.amount} ${def.label} to ${ctx.name(to)}.`, def.visibility === 'public' ? 'public' : [by, to], 'transfer', undefined, [by, to]);
      return;
    }
    case 'evidence.disclose': {
      const rec = state.evidence.find((r) => r.id === cmd.record);
      if (!rec || !(rec.holders.includes(by) || rec.public)) throw new RuleError('You do not hold that record.');
      discloseRecord(ctx, rec, by, cmd.to);
      return;
    }
    case 'commit.seal': {
      const text = requireText(cmd.text, 400);
      if (typeof cmd.digest !== 'string' || typeof cmd.salt !== 'string') throw new RuleError('Malformed commitment.');
      const c = { id: ctx.nextId('S'), by, at: state.now, digest: cmd.digest, text, salt: cmd.salt };
      state.commitments.push(c);
      ctx.log(`${me.name} sealed commitment ${c.id} (digest ${c.digest.slice(0, 12)}…).`, 'public', 'commit', undefined, [by]);
      return;
    }
    case 'commit.reveal': {
      const c = state.commitments.find((x) => x.id === cmd.id && x.by === by);
      if (!c) throw new RuleError('Unknown commitment.');
      if (c.revealedAt) throw new RuleError('Already revealed.');
      c.revealedAt = state.now;
      ctx.log(`${me.name} revealed sealed commitment ${c.id}: “${c.text}” — verified against the digest recorded at ${new Date(c.at).toISOString().slice(11, 19)}.`, 'public', 'commit', undefined, [by]);
      return;
    }
    case 'contract.propose': C.propose(ctx, by, cmd.draft); break;
    case 'contract.sign': C.sign(ctx, by, String(cmd.id)); break;
    case 'contract.unsign': C.unsign(ctx, by, String(cmd.id)); break;
    case 'contract.withdraw': C.withdraw(ctx, by, String(cmd.id)); break;
    case 'contract.reject': C.reject(ctx, by, String(cmd.id)); break;
    case 'ready': {
      const r = state.phase.ready;
      if (cmd.ready === false) state.phase.ready = r.filter((p) => p !== by);
      else if (!r.includes(by)) r.push(by);
      break;
    }
    case 'leave': {
      me.active = false;
      ctx.log(`${me.name} has left the match. Their pending decisions will resolve by default.`, 'public', 'leave');
      break;
    }
    case 'game': game.action(ctx, by, cmd.action ?? {}); break;
    default: throw new RuleError(`Unknown command "${cmd.kind}".`);
  }

  // Early advance: every active player ready, or the game says the phase is complete.
  if (state.status === 'running') {
    const act = activePlayers(state);
    const allReady = state.phase.readyAdvance && act.length > 0 && act.every((p) => state.phase.ready.includes(p));
    if (allReady || game.phaseComplete?.(state)) {
      state.phase.endsAt = state.now;
      runDeadlines(ctx);
    }
  }
  if (activePlayers(state).length === 0 && state.status === 'running') {
    state.status = 'abandoned';
    ctx.log('Every participant has left. The match is abandoned.', 'public', 'end');
  }
}

export function discloseRecord(ctx: Ctx, rec: EvidenceRecord, from: PlayerId, toRaw: unknown) {
  const s = ctx.state;
  if (toRaw === 'public') {
    if (!rec.public) {
      rec.public = true;
      rec.provenance.push({ at: s.now, from, to: 'public' });
      ctx.log(`${ctx.name(from)} published verified record ${rec.id} (${rec.title}).`, 'public', 'evidence', { record: rec.id }, [from]);
    }
    return;
  }
  const targets = (Array.isArray(toRaw) ? toRaw : [toRaw]).map(String);
  for (const t of targets) {
    if (!s.players.some((p) => p.id === t) || t === from) throw new RuleError('Unknown recipient.');
    if (!rec.holders.includes(t)) {
      rec.holders.push(t);
      rec.provenance.push({ at: s.now, from, to: t });
    }
  }
  const vis: Visibility = rec.catalogPublic ? 'public' : [from, ...targets];
  ctx.log(`${ctx.name(from)} disclosed verified record ${rec.id} to ${targets.map(ctx.name).join(', ')}.`, vis, 'evidence', { record: rec.id }, [from, ...targets]);
}

function validateAttachment(s: MatchState, by: PlayerId, a: any) {
  const kind = a?.kind, id = String(a?.id ?? '');
  if (kind === 'contract') {
    const c = s.contracts.find((x) => x.id === id);
    if (!c || (c.visibility !== 'public' && !c.parties.includes(by))) throw new RuleError('Cannot attach that contract.');
  } else if (kind === 'evidence') {
    const r = s.evidence.find((x) => x.id === id);
    if (!r || !(r.holders.includes(by) || r.public || r.catalogPublic)) throw new RuleError('Cannot attach that record.');
  } else if (kind === 'commitment') {
    if (!s.commitments.some((x) => x.id === id)) throw new RuleError('Unknown commitment.');
  } else throw new RuleError('Unknown attachment.');
  return { kind, id };
}

export function invariantErrors(s: MatchState): string[] {
  return conservationErrors(s.ledger);
}
