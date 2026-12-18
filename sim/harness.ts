// Headless match driver used by the automated tests and balance simulations.
// Simulated agents exist ONLY here, for quality assurance — never in live matches.
import { applyCommand, createMatch, invariantErrors, nextDeadline } from '../shared/engine/core';
import { Command, MatchState, RuleError } from '../shared/engine/types';
import { GAMES } from '../shared/games';
import { next, seedRng } from '../shared/rng';

export interface Agent { act(view: { s: MatchState; me: string; rand: () => number }): Omit<Command, 'by' | 'at'>[] }

export interface RunOpts { gameId: string; players: number; seed: number; agents: (i: number) => Agent; config?: Record<string, any>; maxSteps?: number; checkInvariants?: boolean }

export function runMatch(o: RunOpts) {
  const game = GAMES[o.gameId];
  const players = Array.from({ length: o.players }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, seat: i, active: true }));
  let t = 1_000_000;
  let s: MatchState = createMatch({ id: 'm', gameId: o.gameId, config: { timeScale: 1, ...o.config }, seed: o.seed, players, createdAt: t }, game);
  const r = seedRng(o.seed ^ 0x5bd1e995);
  const rand = () => next(r);
  const agents = players.map((_, i) => o.agents(i));
  const log: Command[] = [];
  let rejected = 0, steps = 0;
  const apply = (cmd: Command) => {
    const draft = structuredClone(s);
    try { applyCommand(draft, cmd, game); s = draft; log.push(cmd); return true; }
    catch (e) { if (e instanceof RuleError) { rejected++; return false; } throw e; }
  };
  let quietRounds = 0;
  while (s.status === 'running' && steps++ < (o.maxSteps ?? 5000)) {
    let changed = false;
    for (let i = 0; i < players.length; i++) {
      for (const c of agents[i].act({ s, me: players[i].id, rand })) { t += 1 + Math.floor(rand() * 50); if (apply({ ...c, by: players[i].id, at: t } as Command)) changed = true; }
    }
    // Let agents keep responding while the table is active; advance the clock once it goes quiet.
    if (changed && quietRounds++ < 30) continue;
    quietRounds = 0;
    const d = nextDeadline(s);
    if (d == null) break;
    t = Math.max(t + 1, d);
    apply({ kind: 'tick', by: 'server', at: t });
    if (o.checkInvariants) { const errs = invariantErrors(s); if (errs.length) throw new Error('Conservation violated: ' + errs.join('; ')); }
  }
  return { state: s, log, rejected, steps };
}

/** Re-runs a command log from scratch; used to prove deterministic replay. */
export function replay(gameId: string, seed: number, players: number, config: Record<string, any>, log: Command[]) {
  const game = GAMES[gameId];
  const ps = Array.from({ length: players }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, seat: i, active: true }));
  const s = createMatch({ id: 'm', gameId, config: { timeScale: 1, ...config }, seed, players: ps, createdAt: 1_000_000 }, game);
  for (const c of log) applyCommand(s, c, game);
  return s;
}

const pick = <T,>(rand: () => number, a: T[]) => a[Math.floor(rand() * a.length)];

// ─── Generic QA agents (random but legal-ish behaviour, including contracts) ───
export const randomAgent = (contractRate = 0.15): Agent => ({
  act({ s, me, rand }) {
    const out: Omit<Command, 'by' | 'at'>[] = [];
    const G: any = s.game, ph = s.phase.key;
    const others = s.players.filter((p) => p.id !== me).map((p) => p.id);
    // Occasionally propose or sign contracts to exercise the engine.
    if (rand() < contractRate && Object.keys(GAMES[s.gameId].facts).length) {
      const ev = GAMES[s.gameId].eventCatalog(s);
      if (ev.length && others.length) {
        const other = pick(rand, others);
        const facts = Object.keys(GAMES[s.gameId].facts);
        const fact = pick(rand, facts);
        const spec = GAMES[s.gameId].facts[fact];
        const args: Record<string, any> = {};
        for (const a of spec.args) args[a.name] = a.type === 'player' ? pick(rand, s.players).id : a.type === 'round' || a.type === 'lot' ? Math.max(1, s.phase.round) : a.type === 'side' ? 'A' : a.type === 'question' ? 'Q1' : 1;
        out.push({ kind: 'contract.propose', draft: {
          title: 'QA wager', parties: [other], visibility: rand() < 0.5 ? 'public' : 'parties',
          deposits: [{ from: me, resource: 'cr', amount: 1 + Math.floor(rand() * 3) }],
          clauses: [{ trigger: { kind: 'event', event: pick(rand, ev).key }, condition: { kind: 'fact', fact, args, op: spec.type === 'number' ? '>=' : '==', value: spec.type === 'number' ? 1 : spec.type === 'boolean' ? true : 'A' },
            then: [{ kind: 'transfer', from: 'escrow', to: other, resource: 'cr', amount: 1 }], else: [{ kind: 'transfer', from: other, to: me, resource: 'cr', amount: 2 }] }],
          expiresIn: 60,
        } });
      }
    }
    for (const c of s.contracts) if (c.status === 'proposed' && c.parties.includes(me) && !c.signatures[me] && rand() < 0.5) out.push({ kind: 'contract.sign', id: c.id });
    if (s.gameId === 'minority' && ph === 'submit' && !G.picks[me]?.locked) out.push({ kind: 'game', action: { type: 'choose', side: rand() < 0.5 ? 'A' : 'B', lock: true } });
    if (s.gameId === 'mirror' && ph === 'submit' && !G.subs[me]?.locked) out.push({ kind: 'game', action: { type: 'submit', choice: 1 + Math.floor(rand() * 5), predict: 1 + Math.floor(rand() * 5), meta: 1 + Math.floor(rand() * 5), lock: true } });
    if (s.gameId === 'auction') {
      const lot = G.lots[G.lot - 1];
      const credits = s.ledger.accounts[`p:${me}`]?.cr ?? 0;
      if (ph === 'auction' && lot.format === 'english' && G.high?.player !== me && rand() < 0.4) {
        const min = G.high ? G.high.amount + Math.max(1, Math.ceil(G.high.amount * 0.05)) : 1;
        if (min <= Math.min(credits, 45)) out.push({ kind: 'game', action: { type: 'bid', amount: min } });
      }
      if (ph === 'auction' && lot.format !== 'english' && !G.sealed[me]?.locked) out.push({ kind: 'game', action: { type: 'bid', amount: Math.floor(rand() * Math.min(credits, 40)), lock: true } });
      if (ph === 'council') out.push({ kind: 'game', action: { type: 'vote', a: pick(rand, ['exchange', 'archive']), b: pick(rand, ['forum', 'foundry']) } });
    }
    if (s.gameId === 'archive' && (ph === 'archive' || ph === 'lastcall')) {
      for (const q of G.puzzle.questions) {
        if ((G.answers[q.id] ?? []).some((a: any) => a.player === me)) continue;
        if (rand() < 0.2) out.push({ kind: 'game', action: { type: 'answer', question: q.id, value: Math.floor(rand() * G.puzzle.K) } });
      }
      if (rand() < 0.1) out.push({ kind: 'game', action: { type: 'inquire', a: { c: 0, v: 0 }, b: { c: 1, v: Math.floor(rand() * G.puzzle.K) } } });
      if (rand() < 0.2) {
        const mine = s.evidence.filter((r) => r.holders.includes(me));
        if (mine.length && others.length) out.push({ kind: 'evidence.disclose', record: pick(rand, mine).id, to: pick(rand, others) });
      }
    }
    const qa = GAMES[s.gameId].qa;
    if (qa && !['minority', 'mirror', 'auction', 'archive'].includes(s.gameId))
      for (const a of qa(s, me, rand)) out.push(a?.__engine ? a.__engine : { kind: 'game', action: a });
    if (rand() < 0.1) out.push({ kind: 'chat', channel: 'public', text: 'qa message' });
    if (rand() < 0.3) out.push({ kind: 'ready' });
    return out;
  },
});
