// GAME VI — THE MIRROR PROTOCOL
//
// Players sit in a ring (re-drawn each round; with two players the ring is mutual).
// Each round you choose a number 1–5 and predict the choice of the player you watch.
// You bank your number — unless the player watching you predicted it exactly, in which
// case they bank it instead. High numbers are worth more and are easier to predict.
//
// Plain-round duel equilibrium (docs/BALANCE.md): 1 is never chosen; choices 2–5 are
// played with probability ∝ 1/c; predictions favour high numbers. No pure strategy is
// safe, so the contest is between modelling and being unmodellable.
import type { Ctx } from '../engine/core';
import { activePlayers } from '../engine/core';
import { mint } from '../engine/ledger';
import { GameModule, MatchState, PlayerId, RuleError } from '../engine/types';
import { startWith } from './kit';

type RType = 'plain' | 'second' | 'accord' | 'echo';
export const ROUND_TYPES: Record<RType, { name: string; text: string }> = {
  plain: { name: 'Plain Mirror', text: 'Bank your number unless your watcher predicts it; then they bank it.' },
  second: { name: 'Second Mirror', text: 'Also guess what your watcher predicted about you: +2 if exactly right.' },
  accord: { name: 'Accord', text: 'If every participant chooses the same number, nobody can be read and everyone banks it +2.' },
  echo: { name: 'Echo', text: 'All gains this round are doubled.' },
};

interface Sub { choice: number; predict: number | null; meta: number | null; locked: boolean }
interface RoundRes {
  round: number; type: RType; ring: PlayerId[];
  subs: Record<PlayerId, { choice: number | null; predict: number | null; meta: number | null }>;
  readBy: Record<PlayerId, PlayerId | null>; earned: Record<PlayerId, number>; accord: boolean; metaHits: PlayerId[];
}
interface G { schedule: RType[]; round: number; ring: PlayerId[]; subs: Record<PlayerId, Sub>; results: RoundRes[] }
const g = (s: MatchState) => s.game as G;

function target(ring: PlayerId[], p: PlayerId) { const i = ring.indexOf(p); return ring[(i + 1) % ring.length]; }
function watcher(ring: PlayerId[], p: PlayerId) { const i = ring.indexOf(p); return ring[(i - 1 + ring.length) % ring.length]; }

function schedule(n: number, rounds: number): RType[] {
  const pattern: RType[] = ['plain', 'plain', 'second', 'accord', 'plain', 'second', 'accord', 'echo', 'second', 'plain', 'accord', 'echo'];
  const out = pattern.slice(0, rounds);
  out[out.length - 1] = 'echo';
  return out;
}

function startRound(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.round += 1; G.subs = {};
  G.ring = ctx.shuffle(s.players.map((p) => p.id));
  const t = G.schedule[G.round - 1];
  ctx.setPhase('negotiate', `Round ${G.round} — ${ROUND_TYPES[t].name}: Parley`, s.config.negotiateSec, {
    round: G.round, hint: 'The ring is drawn. Talk with anyone; agreements may be bound by contract.',
  });
}

function resolve(ctx: Ctx) {
  const s = ctx.state, G = g(s), type = G.schedule[G.round - 1];
  const subs: RoundRes['subs'] = {};
  for (const p of s.players) {
    const x = G.subs[p.id];
    subs[p.id] = { choice: x?.choice ?? null, predict: x?.predict ?? null, meta: type === 'second' ? x?.meta ?? null : null };
  }
  const earned: Record<PlayerId, number> = Object.fromEntries(s.players.map((p) => [p.id, 0]));
  const readBy: Record<PlayerId, PlayerId | null> = {};
  const choices = s.players.map((p) => subs[p.id].choice);
  const accord = type === 'accord' && choices.every((c) => c != null && c === choices[0]);
  const metaHits: PlayerId[] = [];
  for (const p of G.ring) {
    const c = subs[p].choice;
    readBy[p] = null;
    if (c == null) continue;
    if (accord) { earned[p] += c + 2; continue; }
    const w = watcher(G.ring, p);
    if (w !== p && subs[w].predict === c) { earned[w] += c; readBy[p] = w; } else earned[p] += c;
  }
  if (type === 'second') {
    for (const p of G.ring) {
      const w = watcher(G.ring, p);
      if (subs[p].meta != null && subs[p].meta === subs[w].predict) { earned[p] += 2; metaHits.push(p); }
    }
  }
  if (type === 'echo') for (const p of Object.keys(earned)) earned[p] *= 2;
  for (const [p, n] of Object.entries(earned)) if (n > 0) mint(s.ledger, `p:${p}`, 'cr', n);
  G.results.push({ round: G.round, type, ring: G.ring.slice(), subs, readBy, earned, accord, metaHits });
  const reads = G.ring.filter((p) => readBy[p]).map((p) => `${ctx.name(readBy[p]!)} read ${ctx.name(p)} (${subs[p].choice})`);
  ctx.log(`Round ${G.round} revealed. ${accord ? 'Accord held — everyone banked their number +2.' : reads.length ? reads.join('; ') + '.' : 'Nobody was read.'}`, 'public', 'reveal', { round: G.round });
  ctx.emit(`round_end:${G.round}`);
}

const num = (v: unknown) => { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 5) throw new RuleError('Numbers must be 1–5.'); return n; };

export const mirror: GameModule = {
  id: 'mirror',
  title: 'The Mirror Protocol',
  chamber: 'The Reflecting Chamber',
  tagline: 'You keep what you choose — unless someone saw it coming.',
  minPlayers: 2, maxPlayers: 8, duration: '15–30 min',
  skills: ['Recursive reasoning', 'Prediction', 'Adaptation'],
  rulesShort: [
    'Each round a ring is drawn: you watch one player and one player watches you. With two players you watch each other.',
    'Secretly choose a number from 1 to 5, and predict the number the player you watch will choose.',
    'You bank your number — unless your watcher predicted it exactly, in which case they bank it instead.',
    'Round types: Second Mirror (+2 for guessing your watcher’s prediction of you), Accord (if everyone picks the same number, all bank it +2 and nobody can be read), Echo (all gains doubled).',
    'Choices are revealed after each round and contracts may depend on them. Most credits wins.',
  ],
  defaultConfig: { rounds: 8, startCredits: 10, negotiateSec: 60, submitSec: 40, revealSec: 10, timeScale: 1, allowDirectTransfer: true },
  configFields: [
    { key: 'rounds', label: 'Rounds', type: 'number', min: 4, max: 12 },
    { key: 'negotiateSec', label: 'Parley (s)', type: 'number', min: 15, max: 300, step: 15 },
    { key: 'submitSec', label: 'Decision (s)', type: 'number', min: 15, max: 120, step: 5 },
  ],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state;
    const sch = schedule(s.players.length, Math.max(4, Math.min(12, Number(s.config.rounds))));
    const V = Number(s.config.variant ?? 0) % Math.max(1, sch.length - 1);
    const rotated = [...sch.slice(V, -1), ...sch.slice(0, V), sch[sch.length - 1]];
    s.game = { schedule: rotated, round: 0, ring: [], subs: {}, results: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
    startRound(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'negotiate') {
      const t = G.schedule[G.round - 1];
      ctx.setPhase('submit', `Round ${G.round} — ${ROUND_TYPES[t].name}: Decision`, s.config.submitSec, {
        round: G.round, readyAdvance: false, hint: t === 'second' ? 'Choose, predict, and guess your watcher’s prediction of you.' : 'Choose your number and predict your target’s.',
      });
    } else if (s.phase.key === 'submit') {
      resolve(ctx);
      ctx.setPhase('reveal', `Round ${G.round} — Revelation`, s.config.revealSec, { round: G.round });
    } else if (s.phase.key === 'reveal') {
      if (G.round >= G.schedule.length) ctx.finish(); else startRound(ctx);
    }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type !== 'submit') throw new RuleError('Unknown action.');
    if (s.phase.key !== 'submit') throw new RuleError('Submissions open in the Decision phase.');
    if (G.subs[by]?.locked) throw new RuleError('Your submission is locked.');
    const type = G.schedule[G.round - 1];
    G.subs[by] = {
      choice: num(a.choice),
      predict: s.players.length > 1 ? num(a.predict) : null,
      meta: type === 'second' ? num(a.meta) : null,
      locked: !!a.lock,
    };
  },
  phaseComplete(s) {
    return s.phase.key === 'submit' && activePlayers(s).every((p) => g(s).subs[p]?.locked);
  },
  view(s, viewer, reveal) {
    const G = g(s);
    return {
      schedule: G.schedule.map((t, i) => ({ round: i + 1, type: t, name: ROUND_TYPES[t].name, text: ROUND_TYPES[t].text })),
      round: G.round, ring: G.ring,
      myTarget: viewer && G.ring.length ? target(G.ring, viewer) : null,
      myWatcher: viewer && G.ring.length ? watcher(G.ring, viewer) : null,
      submitted: Object.fromEntries(s.players.map((p) => [p.id, G.subs[p.id] ? (G.subs[p.id].locked ? 'locked' : 'chosen') : 'none'])),
      mySub: viewer ? G.subs[viewer] ?? null : null,
      currentSubs: reveal ? G.subs : undefined,
      results: G.results,
    };
  },
  facts: {
    choice: {
      label: 'Number chosen by player in round', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.subs[String(a.player)]?.choice ?? 0 : undefined; },
    },
    predicted: {
      label: 'Prediction made by player in round', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.subs[String(a.player)]?.predict ?? 0 : undefined; },
    },
    wasRead: {
      label: 'Player was read in round', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.readBy[String(a.player)] != null : undefined; },
    },
    earned: {
      label: 'Credits earned by player in round', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.earned[String(a.player)] ?? 0 : undefined; },
    },
    accord: {
      label: 'Accord held in round', type: 'boolean', args: [{ name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => g(s).results.find((x) => x.round === Number(a.round))?.accord,
    },
  },
  eventCatalog(s) {
    const G = g(s);
    return G.schedule.map((t, i) => ({ r: i + 1, t })).filter(({ r }) => r >= G.round && !s.emitted.includes(`round_end:${r}`))
      .map(({ r, t }) => ({ key: `round_end:${r}`, label: `End of round ${r} (${ROUND_TYPES[t].name})` }));
  },
  scores(s) { return Object.fromEntries(s.players.map((p) => [p.id, s.ledger.accounts[`p:${p.id}`]?.cr ?? 0])); },
  finalize(s) {
    const scores = mirror.scores(s);
    const sorted = s.players.map((p) => ({ player: p.id, score: scores[p.id] })).sort((a, b) => b.score - a.score);
    const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => o.score > r.score).length }));
    const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
    const name = (p: string) => s.players.find((x) => x.id === p)!.name;
    return { scores, ranking, winners, summary: `${winners.map(name).join(' and ')} ${winners.length > 1 ? 'share' : 'takes'} the match with ${ranking[0].score} credits.` };
  },
  highlights(s) {
    const G = g(s), name = (p: string) => s.players.find((x) => x.id === p)?.name ?? p;
    const out: string[] = [];
    for (const p of s.players) {
      const reads = G.results.filter((r) => Object.values(r.readBy).includes(p.id)).length;
      const read = G.results.filter((r) => r.readBy[p.id]).length;
      const picks = G.results.map((r) => r.subs[p.id].choice).filter((c): c is number => c != null);
      const avg = picks.length ? (picks.reduce((a, b) => a + b, 0) / picks.length).toFixed(1) : '—';
      out.push(`${name(p.id)}: read others ${reads}×, was read ${read}×, average choice ${avg}.`);
    }
    const acc = G.results.filter((r) => r.type === 'accord');
    if (acc.length) out.push(`Accord rounds: ${acc.filter((r) => r.accord).length} of ${acc.length} held.`);
    return out;
  },
};
