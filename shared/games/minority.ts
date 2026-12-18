// GAME I — THE MINORITY PARADOX
//
// Each round every player stakes credits and secretly chooses A or B (or abstains).
// The smaller side splits the pot. Ties and empty sides roll the pot forward.
// Round modifiers change what victory is worth, never the core rule.
// Qualification line Q: finishing at or above Q qualifies; qualified players rank first.
//
// Stage-game structure (see docs/BALANCE.md): every split with the minority one short of
// half is a pure Nash equilibrium, so the strategic content is *which* players get to be
// the minority — a bargaining problem that binding, choice-conditioned contracts make
// expressible and that outsiders can always contest by paying defectors more.
import type { Ctx } from '../engine/core';
import { activePlayers } from '../engine/core';
import { burn, mint, move, moveUpTo } from '../engine/ledger';
import { GameModule, MatchState, PlayerId, RuleError } from '../engine/types';
import { startWith } from './kit';

type Side = 'A' | 'B' | 'abstain';
type Mod = 'standard' | 'lean' | 'heavy' | 'solitude' | 'concord' | 'margin';
const POT = 'x:pot';

export const MODIFIERS: Record<Mod, { name: string; text: string }> = {
  standard: { name: 'Standard', text: 'The minority splits the pot.' },
  lean: { name: 'Lean Harvest', text: 'No stakes this round; the Treasury doubles its bonus.' },
  heavy: { name: 'Heavy Stakes', text: 'Stakes are tripled.' },
  solitude: { name: 'Solitude Premium', text: 'If the minority is very small, the Treasury doubles the pot.' },
  concord: { name: 'Concord', text: 'If the sides differ by exactly one, every participant shares the pot equally instead.' },
  margin: { name: 'Margin Dividend', text: 'The Treasury bonus is proportional to the margin between the sides.' },
};

interface RoundSpec { round: number; stake: number; bonus: number; mod: Mod }
interface RoundResult {
  round: number; choices: Record<PlayerId, Side>; a: number; b: number;
  pot: number; outcome: 'minority' | 'concord' | 'tie' | 'empty';
  minority: 'A' | 'B' | null; winners: PlayerId[]; share: number; carryOut: number;
  payouts: Record<PlayerId, number>; stakes: Record<PlayerId, number>; bonus: number;
}
interface G {
  schedule: RoundSpec[]; round: number; carry: number; Q: number; solitudeMax: number;
  picks: Record<PlayerId, { side: Side; locked: boolean }>;
  results: RoundResult[];
}

function g(s: MatchState): G { return s.game as G; }

function buildSchedule(ctx: Ctx, n: number, rounds: number): RoundSpec[] {
  const base = [2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7];
  const pool: Mod[] = ctx.shuffle(['lean', 'solitude', 'concord', 'margin', 'standard', 'heavy', 'standard', 'concord', 'solitude', 'lean']);
  const mods: Mod[] = [];
  for (let r = 1; r <= rounds; r++) {
    if (r === 1) mods.push('standard');
    else if (r === rounds) mods.push('heavy');
    else mods.push(pool[(r - 2) % pool.length]);
  }
  return mods.map((mod, i) => {
    const stakeBase = base[Math.min(i, base.length - 1)];
    const stake = mod === 'lean' ? 0 : mod === 'heavy' ? stakeBase * 3 : stakeBase;
    const bonus = mod === 'lean' ? 2 * n : mod === 'margin' ? 0 : n;
    return { round: i + 1, stake, bonus, mod };
  });
}

function guaranteedSupply(n: number, start: number, sched: RoundSpec[]) {
  return n * start + sched.reduce((a, r) => a + r.bonus, 0);
}

function startRound(ctx: Ctx) {
  const G = g(ctx.state);
  G.round += 1;
  G.picks = {};
  const spec = G.schedule[G.round - 1];
  ctx.setPhase('negotiate', `Round ${G.round} — Negotiation (${MODIFIERS[spec.mod].name})`, ctx.state.config.negotiateSec, {
    round: G.round, hint: 'Talk, form coalitions, propose contracts. Mark ready to move to the vote early.',
  });
}

function resolve(ctx: Ctx) {
  const s = ctx.state, G = g(s), spec = G.schedule[G.round - 1], l = s.ledger;
  const n = s.players.length;
  const choices: Record<PlayerId, Side> = {};
  const stakes: Record<PlayerId, number> = {};
  for (const p of s.players) {
    choices[p.id] = G.picks[p.id]?.side ?? 'abstain';
    stakes[p.id] = spec.stake > 0 ? moveUpTo(l, `p:${p.id}`, POT, 'cr', spec.stake) || 0 : 0;
  }
  const A = s.players.filter((p) => choices[p.id] === 'A').map((p) => p.id);
  const B = s.players.filter((p) => choices[p.id] === 'B').map((p) => p.id);
  const a = A.length, b = B.length, margin = Math.abs(a - b);
  let bonus = spec.bonus;
  if (spec.mod === 'margin') bonus = margin * Math.max(1, Math.ceil(n / 4));
  if (bonus > 0) mint(l, POT, 'cr', bonus);
  let pot = l.accounts[POT]?.cr ?? 0;
  let outcome: RoundResult['outcome'];
  let winners: PlayerId[] = [];
  let minority: 'A' | 'B' | null = null;
  if (spec.mod === 'concord' && margin === 1) { outcome = 'concord'; winners = [...A, ...B]; }
  else if (a === 0 || b === 0) outcome = 'empty';
  else if (a === b) outcome = 'tie';
  else { outcome = 'minority'; minority = a < b ? 'A' : 'B'; winners = minority === 'A' ? A : B; }
  if (outcome === 'minority' && spec.mod === 'solitude' && winners.length <= G.solitudeMax) {
    mint(l, POT, 'cr', pot); bonus += pot; pot *= 2;
  }
  const payouts: Record<PlayerId, number> = {};
  let share = 0;
  if (winners.length > 0) {
    share = Math.floor(pot / winners.length);
    for (const w of winners) { if (share > 0) move(l, POT, `p:${w}`, 'cr', share); payouts[w] = share; }
  }
  const last = G.round === G.schedule.length;
  let carryOut = l.accounts[POT]?.cr ?? 0;
  if (last && carryOut > 0) { burn(l, POT, 'cr', carryOut); carryOut = 0; }
  G.carry = carryOut;
  const res: RoundResult = { round: G.round, choices, a, b, pot, outcome, minority, winners, share, carryOut, payouts, stakes, bonus };
  G.results.push(res);
  const text =
    outcome === 'minority' ? `Round ${G.round}: A ${a} — B ${b}. Minority ${minority} (${winners.map(ctx.name).join(', ')}) splits ${pot}: ${share} each.`
    : outcome === 'concord' ? `Round ${G.round}: A ${a} — B ${b}. Concord holds — all ${winners.length} participants receive ${share}.`
    : outcome === 'tie' ? `Round ${G.round}: A ${a} — B ${b}. A tie — nobody wins; ${carryOut} carries forward.`
    : `Round ${G.round}: A ${a} — B ${b}. No minority exists; ${carryOut} carries forward.`;
  ctx.log(text, 'public', 'reveal', { round: G.round });
  ctx.emit(`round_end:${G.round}`);
}

export const minority: GameModule = {
  id: 'minority',
  title: 'The Minority Paradox',
  chamber: 'The Divided Hall',
  tagline: 'The smaller side wins — so every successful coalition is digging its own grave.',
  minPlayers: 3, maxPlayers: 20, duration: '15–35 min',
  skills: ['Coalition formation', 'Game theory', 'Negotiation'],
  rulesShort: [
    'Each round, everyone pays the round’s stake into the pot and secretly picks A or B (or abstains).',
    'The smaller side splits the pot equally. If the sides tie or one is empty, the pot rolls into the next round.',
    'Each round has a public modifier (Lean, Heavy, Solitude, Concord, Margin) that changes what winning is worth. The full schedule is known from the start.',
    'Choices are revealed after every round. Contracts may depend on them — so commitments can be made binding.',
    'Finish at or above the qualification line to qualify. Qualified players rank above everyone else; ties in credits share a rank.',
  ],
  defaultConfig: { rounds: 8, startCredits: 20, negotiateSec: 120, submitSec: 45, revealSec: 12, timeScale: 1, anonChannel: true, allowDirectTransfer: true },
  configFields: [
    { key: 'rounds', label: 'Rounds', type: 'number', min: 4, max: 12 },
    { key: 'negotiateSec', label: 'Negotiation (s)', type: 'number', min: 30, max: 600, step: 15 },
    { key: 'submitSec', label: 'Decision (s)', type: 'number', min: 15, max: 180, step: 5 },
    { key: 'anonChannel', label: 'Anonymous bulletin', type: 'boolean' },
  ],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state, n = s.players.length, c = s.config;
    const schedule = buildSchedule(ctx, n, Math.max(4, Math.min(12, Number(c.rounds))));
    const Q = Math.ceil(guaranteedSupply(n, c.startCredits, schedule) / (0.6 * n));
    s.game = { schedule, round: 0, carry: 0, Q, solitudeMax: Math.max(1, Math.floor(n / 5)), picks: {}, results: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, c.startCredits));
    ctx.log(`Qualification line: ${Q} credits. ${schedule.length} rounds. The full schedule is public.`, 'public', 'setup');
    startRound(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s), k = s.phase.key;
    if (k === 'negotiate') {
      ctx.setPhase('submit', `Round ${G.round} — Decision`, s.config.submitSec, {
        round: G.round, readyAdvance: false, hint: 'Choose A, B or abstain. You may change your choice until you lock it or time runs out.',
      });
    } else if (k === 'submit') {
      resolve(ctx);
      ctx.setPhase('reveal', `Round ${G.round} — Revelation`, s.config.revealSec, { round: G.round });
    } else if (k === 'reveal') {
      if (G.round >= G.schedule.length) ctx.finish(); else startRound(ctx);
    }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type !== 'choose') throw new RuleError('Unknown action.');
    if (s.phase.key !== 'submit') throw new RuleError('Choices are made during the Decision phase.');
    const side = a.side as Side;
    if (!['A', 'B', 'abstain'].includes(side)) throw new RuleError('Choose A, B or abstain.');
    const cur = G.picks[by];
    if (cur?.locked) throw new RuleError('Your choice is locked.');
    G.picks[by] = { side, locked: !!a.lock };
  },
  phaseComplete(s) {
    if (s.phase.key !== 'submit') return false;
    const G = g(s);
    return activePlayers(s).every((p) => G.picks[p]?.locked);
  },
  view(s, viewer, reveal) {
    const G = g(s);
    return {
      schedule: G.schedule.map((r) => ({ ...r, modName: MODIFIERS[r.mod].name, modText: MODIFIERS[r.mod].text })),
      round: G.round, carry: G.carry, Q: G.Q, solitudeMax: G.solitudeMax,
      pot: s.ledger.accounts[POT]?.cr ?? 0,
      submitted: Object.fromEntries(s.players.map((p) => [p.id, G.picks[p.id] ? (G.picks[p.id].locked ? 'locked' : 'chosen') : 'none'])),
      myPick: viewer ? G.picks[viewer] ?? null : null,
      currentPicks: reveal ? G.picks : undefined,
      results: G.results,
    };
  },
  facts: {
    choice: {
      label: 'Choice of player in round', type: 'string',
      args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => g(s).results.find((r) => r.round === Number(a.round))?.choices[String(a.player)],
    },
    won: {
      label: 'Player received a payout in round', type: 'boolean',
      args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.winners.includes(String(a.player)) : undefined; },
    },
    sideCount: {
      label: 'Number choosing side in round', type: 'number',
      args: [{ name: 'side', type: 'side' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? (a.side === 'A' ? r.a : r.b) : undefined; },
    },
    minoritySide: {
      label: 'Winning minority side in round', type: 'string',
      args: [{ name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.minority ?? 'none' : undefined; },
    },
    payout: {
      label: 'Payout to player in round', type: 'number',
      args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }],
      knownAfter: (a) => `round_end:${a.round}`,
      eval: (s, a) => { const r = g(s).results.find((x) => x.round === Number(a.round)); return r ? r.payouts[String(a.player)] ?? 0 : undefined; },
    },
  },
  eventCatalog(s) {
    const G = g(s);
    return G.schedule.filter((r) => r.round >= G.round && !s.emitted.includes(`round_end:${r.round}`))
      .map((r) => ({ key: `round_end:${r.round}`, label: `End of round ${r.round} (${MODIFIERS[r.mod].name})` }));
  },
  scores(s) { return Object.fromEntries(s.players.map((p) => [p.id, s.ledger.accounts[`p:${p.id}`]?.cr ?? 0])); },
  finalize(s) {
    const G = g(s);
    const scores = minority.scores(s);
    const sorted = s.players.map((p) => ({ player: p.id, score: scores[p.id], qualified: scores[p.id] >= G.Q }))
      .sort((x, y) => Number(y.qualified) - Number(x.qualified) || y.score - x.score);
    const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => Number(o.qualified) > Number(r.qualified) || (o.qualified === r.qualified && o.score > r.score)).length }));
    const qualified = ranking.filter((r) => r.qualified).map((r) => r.player);
    const winners = qualified.length ? qualified : ranking.filter((r) => r.rank === 1).map((r) => r.player);
    const name = (p: string) => s.players.find((x) => x.id === p)!.name;
    const summary = qualified.length
      ? `${qualified.length} cleared the line of ${G.Q}: ${qualified.map(name).join(', ')}.`
      : `Nobody cleared the line of ${G.Q}; the highest balance takes the match: ${winners.map(name).join(', ')}.`;
    return { scores, ranking, winners, summary };
  },
  highlights(s) {
    const G = g(s), name = (p: string) => s.players.find((x) => x.id === p)?.name ?? p;
    const out: string[] = [];
    const best = G.results.filter((r) => r.outcome === 'minority').sort((a, b) => b.share - a.share)[0];
    if (best) out.push(`Largest single payout: round ${best.round} (${MODIFIERS[G.schedule[best.round - 1].mod].name}) — ${best.winners.map(name).join(', ')} took ${best.share} each from a pot of ${best.pot}.`);
    const ties = G.results.filter((r) => r.outcome === 'tie' || r.outcome === 'empty');
    if (ties.length) out.push(`${ties.length} round(s) produced no minority (rounds ${ties.map((r) => r.round).join(', ')}), carrying pots forward.`);
    const concord = G.results.filter((r) => r.outcome === 'concord');
    if (concord.length) out.push(`Concord held in round(s) ${concord.map((r) => r.round).join(', ')}: the sides were balanced to within one.`);
    for (const p of s.players) {
      const flips = G.results.slice(1).filter((r, i) => r.choices[p.id] !== G.results[i].choices[p.id]).length;
      if (G.results.length > 3 && flips === 0) out.push(`${name(p.id)} never changed side — perfectly predictable.`);
    }
    const defaults = s.contracts.flatMap((c) => c.defaults.map((d) => ({ c, d })));
    if (defaults.length) out.push(`${defaults.length} contractual default(s) occurred — uncollateralised promises that could not be met.`);
    return out;
  },
};
