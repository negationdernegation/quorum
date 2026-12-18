// Small helpers shared by the newer game modules.
import type { Ctx } from '../engine/core';
import { activePlayers } from '../engine/core';
import { bal } from '../engine/ledger';
import { MatchResult, MatchState, PlayerId, RuleError } from '../engine/types';

export const nm = (s: MatchState, p: string) => s.players.find((x) => x.id === p)?.name ?? p;
export const cr = (s: MatchState, p: string, res = 'cr') => bal(s.ledger, `p:${p}`, res);
export const fail = (m: string): never => { throw new RuleError(m); };
export const playerOpts = (s: MatchState, exclude: string[] = []) => s.players.filter((p) => !exclude.includes(p.id)).map((p) => ({ value: p.id, label: p.name }));
export const allLocked = (s: MatchState, subs: Record<string, { locked?: boolean } | undefined>) => activePlayers(s).every((p) => subs[p]?.locked);
export const submittedMap = (s: MatchState, subs: Record<string, { locked?: boolean } | undefined>) =>
  Object.fromEntries(s.players.map((p) => [p.id, subs[p.id] ? (subs[p.id]!.locked ? 'locked' : 'chosen') : 'none']));

/** Starting amount after Grand Circuit privileges (Endowment: +n%). */
export function startWith(s: MatchState, pid: PlayerId, base: number) {
  const adj = Number(s.config.startAdjust?.[pid] ?? 0);
  return Math.max(0, Math.round(base * (1 + adj / 100)));
}
export const hasInsight = (s: MatchState, pid: PlayerId) => Array.isArray(s.config.insight) && s.config.insight.includes(pid);

export function rankScores(s: MatchState, scores: Record<string, number>, summary: (winners: string[], top: number) => string): MatchResult {
  const sorted = s.players.map((p) => ({ player: p.id, score: scores[p.id] })).sort((a, b) => b.score - a.score);
  const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => o.score > r.score).length }));
  const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
  return { scores, ranking, winners, summary: summary(winners, ranking[0]?.score ?? 0) };
}
export const joinNames = (s: MatchState, ps: string[]) => ps.map((p) => nm(s, p)).join(' and ');

export function int(v: unknown, lo: number, hi: number, what = 'Value') {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`${what} must be a whole number from ${lo} to ${hi}.`);
  return n;
}

export function phaseGuard(s: MatchState, key: string | string[], msg = 'That action is not available in this phase.') {
  if (!(Array.isArray(key) ? key : [key]).includes(s.phase.key)) fail(msg);
}

export function setRound(ctx: Ctx, key: string, label: string, sec: number, round: number, opts: { readyAdvance?: boolean; hint?: string; comms?: any } = {}) {
  ctx.setPhase(key, label, sec, { round, ...opts });
}
