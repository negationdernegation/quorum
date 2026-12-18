// THE GAME ARCHITECT — declarative custom games compiled onto the same engine.
// A definition is data, never code: it is validated statically (structure, names, scopes,
// acyclic `let`s, bounds), explained in plain language, and simulated before publication.
// At runtime every expression runs under a step budget inside the authoritative server.
import type { Ctx } from '../../engine/core';
import { applyCommand, createMatch, invariantErrors, nextDeadline } from '../../engine/core';
import { bal, burn, mint, moveUpTo } from '../../engine/ledger';
import { Board, Command, GameModule, MatchState, PlayerId, RuleError } from '../../engine/types';
import { next as rnext, seedRng } from '../../rng';
import { analyse, evaluate, ExprError, Node, parse, Scope, Val } from './expr';

export interface Field { name: string; label?: string; type: 'choice' | 'number'; options?: string[]; min?: number | string; max?: number | string; pay?: string }
export interface CustomDef {
  title: string; tagline?: string; description?: string;
  players: { min: number; max: number }; rounds: number;
  resources: { key: string; label: string; visibility?: 'public' | 'private'; start: number | string; transferable?: boolean }[];
  roundStart?: { resource: string; amount: string; to?: string }[];
  negotiateSec?: number;
  submit: { seconds: number; fields: Field[] };
  reveal?: 'all' | 'aggregate' | 'none';
  lets?: { name: string; expr: string }[];
  payouts: { resource: string; amount: string; where?: string; source?: 'pot' | 'bank' }[];
  remainder?: 'carry' | 'burn' | 'split';
  score: string;
  win?: { type: 'highest' } | { type: 'threshold'; expr: string };
  contracts?: boolean; transfers?: boolean;
}
export interface Report { errors: string[]; warnings: string[]; info: string[]; rules?: string[]; simulation?: any }

const NAME = /^[a-z][a-z0-9_]{0,15}$/;
const RESERVED = new Set(['n', 'round', 'rounds', 'pot', 'true', 'false', 'my', 'p', 'score']);

/** Plain-language rules. Expressions are wrapped in backticks; `plain` turns them into quotes for players. */
export function explain(d: CustomDef, plain = false): string[] {
  if (plain) return explain(d).map((x) => x.replace(/`([^`]*)`/g, '“$1”'));
  const res = (k: string) => d.resources.find((r) => r.key === k)?.label ?? k;
  const out: string[] = [];
  out.push(`${d.players.min}–${d.players.max} players, ${d.rounds} round${d.rounds > 1 ? 's' : ''}. Everyone starts with ${d.resources.map((r) => `${r.start} ${r.label}${r.visibility === 'private' ? ' (private)' : ''}`).join(', ')}.`);
  for (const g of d.roundStart ?? []) out.push(`At the start of each round, ${g.to ? `each player for whom \`${g.to}\` holds` : 'each player'} receives \`${g.amount}\` ${res(g.resource)} from the bank.`);
  if (d.negotiateSec) out.push(`Each round opens with ${d.negotiateSec}s of negotiation${d.contracts === false ? '' : '; contracts are available'}.`);
  out.push(`Then, within ${d.submit.seconds}s, every player secretly submits: ${d.submit.fields.map((f) => f.type === 'choice' ? `${f.label ?? f.name} (one of ${f.options?.join(', ')})` : `${f.label ?? f.name} (a number from \`${f.min ?? 0}\` to \`${f.max ?? 100}\`${f.pay ? `, paid into the ${res(f.pay)} pot` : ''})`).join('; ')}.`);
  for (const l of d.lets ?? []) out.push(`Define ${l.name} = \`${l.expr}\`.`);
  for (const p of d.payouts) out.push(`${p.where ? `Each player for whom \`${p.where}\`` : 'Each player'} receives \`${p.amount}\` ${res(p.resource)}${(p.source ?? 'pot') === 'pot' ? ' from the pot (while it lasts, in seat order)' : ' from the bank (newly created)'}.`);
  if (d.submit.fields.some((f) => f.pay)) out.push(`Anything left in the pot is ${d.remainder === 'burn' ? 'destroyed' : d.remainder === 'split' ? 'shared equally among all players' : 'carried into the next round'}.`);
  out.push(d.reveal === 'none' ? 'Submissions are never revealed.' : d.reveal === 'aggregate' ? 'After each round only totals are revealed (counts per option, sums per number).' : 'After each round every submission is revealed.');
  out.push(`Final score: \`${d.score}\`. ${d.win?.type === 'threshold' ? `Everyone for whom \`${d.win.expr}\` wins; if nobody does, the highest score wins.` : 'Highest score wins.'}`);
  return out;
}

export function validateDef(raw: any, opts: { simulate: boolean } = { simulate: false }): Report {
  const errors: string[] = [], warnings: string[] = [], info: string[] = [];
  const d = raw as CustomDef;
  const req = (c: boolean, m: string) => { if (!c) errors.push(m); return c; };
  if (!req(!!d && typeof d === 'object', 'The definition must be an object.')) return { errors, warnings, info };
  req(typeof d.title === 'string' && d.title.trim().length >= 3 && d.title.length <= 60, 'Title: 3–60 characters.');
  req(!!d.players && Number.isInteger(d.players.min) && Number.isInteger(d.players.max) && d.players.min >= 2 && d.players.max <= 20 && d.players.min <= d.players.max, 'Players: whole numbers with 2 ≤ min ≤ max ≤ 20.');
  req(Number.isInteger(d.rounds) && d.rounds >= 1 && d.rounds <= 30, 'Rounds: 1 to 30.');
  req(Array.isArray(d.resources) && d.resources.length >= 1 && d.resources.length <= 4, 'Define 1 to 4 resources.');
  req(!!d.submit && Array.isArray(d.submit.fields) && d.submit.fields.length >= 1 && d.submit.fields.length <= 6, 'Define 1 to 6 submission fields.');
  req(!!d.submit && Number.isInteger(d.submit.seconds) && d.submit.seconds >= 10 && d.submit.seconds <= 900, 'Submission time: 10–900 seconds.');
  req(d.negotiateSec === undefined || (Number.isInteger(d.negotiateSec) && d.negotiateSec >= 0 && d.negotiateSec <= 900), 'Negotiation time: 0–900 seconds.');
  req(Array.isArray(d.payouts) && d.payouts.length >= 1 && d.payouts.length <= 12, 'Define 1 to 12 payout rules.');
  req(typeof d.score === 'string', 'Define a score expression.');
  if (errors.length) return { errors, warnings, info };
  const resKeys = new Set<string>(), fieldNames = new Set<string>(), letNames: string[] = [];
  for (const r of d.resources) { if (req(NAME.test(r.key ?? '') && !RESERVED.has(r.key) && !resKeys.has(r.key), `Resource key “${r.key}” must be unique, lower-case, and not reserved.`)) resKeys.add(r.key); req(typeof r.label === 'string' && r.label.length <= 24, `Resource “${r.key}” needs a label of at most 24 characters.`); }
  const options: Record<string, string[]> = {};
  for (const f of d.submit.fields) {
    req(NAME.test(f.name ?? '') && !RESERVED.has(f.name) && !fieldNames.has(f.name), `Field name “${f.name}” must be unique, lower-case, and not reserved.`); fieldNames.add(f.name);
    if (f.type === 'choice') { req(Array.isArray(f.options) && f.options.length >= 2 && f.options.length <= 8 && new Set(f.options).size === f.options.length && f.options.every((o) => typeof o === 'string' && o.length <= 24), `Field “${f.name}” needs 2–8 distinct options.`); options[f.name] = f.options ?? []; }
    else if (f.type !== 'number') errors.push(`Field “${f.name}” must be a choice or a number.`);
    if (f.pay) req(resKeys.has(f.pay) && f.type === 'number', `Field “${f.name}” can only pay into a defined resource, and only if it is a number.`);
  }
  const exprs: { where: string; src: string; scope: 'player' | 'global' }[] = [];
  for (const r of d.resources) if (typeof r.start === 'string') exprs.push({ where: `start of ${r.key}`, src: r.start, scope: 'global' }); else req(Number.isInteger(r.start) && r.start >= 0 && r.start <= 100000, `Start amount of “${r.key}” must be a whole number from 0 to 100,000.`);
  for (const [i, g] of (d.roundStart ?? []).entries()) { req(resKeys.has(g.resource), `Round grant ${i + 1}: unknown resource.`); exprs.push({ where: `round grant ${i + 1}`, src: g.amount, scope: 'player' }); if (g.to) exprs.push({ where: `round grant ${i + 1} condition`, src: g.to, scope: 'player' }); }
  for (const f of d.submit.fields) for (const k of ['min', 'max'] as const) if (typeof f[k] === 'string') exprs.push({ where: `${f.name}.${k}`, src: f[k] as string, scope: 'player' });
  for (const [i, l] of (d.lets ?? []).entries()) { req(NAME.test(l.name ?? '') && !RESERVED.has(l.name) && !fieldNames.has(l.name) && !letNames.includes(l.name), `Definition ${i + 1}: invalid or duplicate name “${l.name}”.`); exprs.push({ where: `definition ${l.name}`, src: l.expr, scope: 'global' }); letNames.push(l.name); }
  if ((d.lets ?? []).length > 10) errors.push('At most 10 definitions.');
  for (const [i, p] of d.payouts.entries()) { req(resKeys.has(p.resource), `Payout ${i + 1}: unknown resource.`); exprs.push({ where: `payout ${i + 1} amount`, src: p.amount, scope: 'player' }); if (p.where) exprs.push({ where: `payout ${i + 1} condition`, src: p.where, scope: 'player' }); }
  exprs.push({ where: 'score', src: d.score, scope: 'player' });
  if (d.win?.type === 'threshold') exprs.push({ where: 'win condition', src: d.win.expr, scope: 'player' });
  // Names and scopes; definitions may only refer to EARLIER definitions (no cycles, no loops).
  for (const e of exprs) {
    let n: Node;
    try { n = parse(e.src); } catch (x: any) { errors.push(`${e.where}: ${x.message}`); continue; }
    const a = analyse(n);
    for (const m of a.errors) errors.push(`${e.where}: ${m}`);
    const letIdx = e.where.startsWith('definition ') ? letNames.indexOf(e.where.slice(11)) : letNames.length;
    for (const id of a.ids) {
      if (['N', 'round', 'rounds', '$', 'true', 'false'].includes(id)) continue;
      if (id === 'score') { if (e.where !== 'win condition') errors.push(`${e.where}: “score” is only available in the win condition.`); continue; }
      if (id.startsWith('my.')) { if (e.scope === 'global') errors.push(`${e.where}: “${id}” refers to one player, but this expression is evaluated once for everyone.`); else if (!fieldNames.has(id.slice(3)) && id !== 'my.balance') errors.push(`${e.where}: unknown field “${id.slice(3)}”.`); continue; }
      if (id.startsWith('p.')) { if (!fieldNames.has(id.slice(2))) errors.push(`${e.where}: unknown field “${id.slice(2)}”.`); continue; }
      const li = letNames.indexOf(id);
      if (li >= 0) { if (li >= letIdx) errors.push(`${e.where}: “${id}” is defined later — definitions may only use earlier ones (this rules out cycles).`); continue; }
      errors.push(`${e.where}: unknown name “${id}”.`);
    }
    if (a.calls.has('rank') && e.scope === 'global') errors.push(`${e.where}: rank() needs a player.`);
    for (const m of e.src.matchAll(/(?:p?balance|pot)\(\s*['"]([^'"]*)['"]\s*\)/g)) if (!resKeys.has(m[1])) errors.push(`${e.where}: unknown resource “${m[1]}”.`);
    for (const m of e.src.matchAll(/(?:best|worst)\(\s*['"]([^'"]*)['"]/g)) if (!options[m[1]]) errors.push(`${e.where}: “${m[1]}” is not a choice field.`);
  }
  if (errors.length) return { errors, warnings, info, rules: [] };
  // Resource flows (conservation report).
  const pays = d.submit.fields.filter((f) => f.pay).map((f) => f.pay!);
  for (const r of d.resources) {
    const minted = (d.roundStart ?? []).some((g) => g.resource === r.key) || d.payouts.some((p) => p.resource === r.key && p.source === 'bank');
    const potted = pays.includes(r.key);
    info.push(`${r.label}: ${minted ? 'the bank creates new units (round grants or bank payouts)' : 'no units are ever created after the start'}; ${potted ? `submissions move units into a pot; leftovers are ${d.remainder ?? 'carried'}` : 'no pot'}${d.payouts.some((p) => p.resource === r.key && (p.source ?? 'pot') === 'pot') ? '; pot payouts can never exceed the pot' : ''}.`);
    if (!potted && d.payouts.some((p) => p.resource === r.key && (p.source ?? 'pot') === 'pot')) warnings.push(`Payouts of ${r.label} draw on a pot that nothing ever pays into — they will always be zero.`);
  }
  const maxMin = d.rounds * ((d.negotiateSec ?? 0) + d.submit.seconds + 10) / 60;
  info.push(`Termination: the match ends after exactly ${d.rounds} round(s); at full timers it lasts at most about ${Math.ceil(maxMin)} minutes. The language has no loops or recursion, and every evaluation stops after 20,000 steps.`);
  info.push(d.reveal === 'none' ? 'Visibility: submissions stay hidden for good, but public balances still show what each player received.' : d.reveal === 'aggregate' ? 'Visibility: only totals are published after each round.' : 'Visibility: every submission is published after each round, so contracts can depend on them.');
  if (d.reveal === 'none' && d.resources.every((r) => r.visibility !== 'private')) warnings.push('Submissions are hidden but balances are public, so payouts may reveal what people chose.');
  const report: Report = { errors, warnings, info, rules: explain(d) };
  if (opts.simulate) report.simulation = simulate(d, report);
  return report;
}

function simulate(d: CustomDef, rep: Report) {
  const sizes = Array.from(new Set([d.players.min, Math.round((d.players.min + d.players.max) / 2), d.players.max]));
  const out: any = { matches: 0, completed: 0, errors: [] as string[], uniqueWinner: 0, thresholdReached: 0, spread: 0 };
  let spreadSum = 0;
  for (const n of sizes) for (let seed = 1; seed <= 8; seed++) {
    out.matches++;
    try {
      const mod = compileCustom(d, 'custom:preview@0');
      const players = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, seat: i, active: true }));
      const s = createMatch({ id: 'sim', gameId: mod.id, config: {}, seed: seed * 977 + n, players, createdAt: 1e6 }, mod);
      const r = seedRng(seed), rand = () => rnext(r);
      let t = 1e6;
      for (let guard = 0; s.status === 'running' && guard < 2000; guard++) {
        for (const p of players) for (const a of mod.qa!(s, p.id, rand)) { try { const c = structuredClone(s); applyCommand(c, { kind: 'game', by: p.id, at: ++t, action: a } as Command, mod); Object.assign(s, c); } catch (e) { if (!(e instanceof RuleError)) throw e; } }
        const dl = nextDeadline(s); if (dl == null) break; t = Math.max(t + 1, dl); applyCommand(s, { kind: 'tick', by: 'server', at: t }, mod);
        const inv = invariantErrors(s); if (inv.length) throw new Error('Conservation violated: ' + inv[0]);
      }
      if (s.status !== 'finished') throw new Error('did not finish');
      out.completed++;
      const sc = Object.values(s.result!.scores);
      const mean = sc.reduce((a, b) => a + b, 0) / sc.length;
      spreadSum += Math.sqrt(sc.reduce((a, b) => a + (b - mean) ** 2, 0) / sc.length);
      if (s.result!.winners.length === 1) out.uniqueWinner++;
      if (d.win?.type === 'threshold' && (s.game as any).thresholdMet?.length) out.thresholdReached++;
    } catch (e: any) { if (out.errors.length < 3) out.errors.push(`${n} players, seed ${seed}: ${e.message}`); }
  }
  out.spread = out.completed ? Math.round((spreadSum / out.completed) * 10) / 10 : 0;
  if (out.errors.length) rep.errors.push(`Simulation failed: ${out.errors[0]}`);
  if (out.completed && out.spread === 0) rep.warnings.push('In simulation every player always finished with the same score — the rules may not differentiate between players at all.');
  if (d.win?.type === 'threshold' && out.completed && out.thresholdReached === 0) rep.errors.push('In simulation the win threshold was never reached by anyone (impossible victory condition?).');
  rep.info.push(`Simulation: ${out.completed}/${out.matches} random-play matches completed at ${sizes.join(', ')} players; average score spread ${out.spread}; unique winner in ${out.uniqueWinner}.`);
  return out;
}

interface CG { round: number; subs: Record<PlayerId, Record<string, any> & { __locked?: boolean }>; results: { round: number; subs?: Record<PlayerId, Record<string, any>>; totals?: Record<string, any>; lets: Record<string, Val>; received: Record<PlayerId, Record<string, number>> }[]; thresholdMet?: PlayerId[] }

export function compileCustom(d: CustomDef, id: string): GameModule {
  const ast = new Map<string, Node>();
  const P = (src: string) => { let n = ast.get(src); if (!n) { n = parse(src); ast.set(src, n); } return n; };
  const fields = d.submit.fields, options = Object.fromEntries(fields.filter((f) => f.type === 'choice').map((f) => [f.name, f.options!]));
  const g = (s: MatchState) => s.game as CG;
  const potKey = (r: string) => `x:pot:${r}`;
  const scope = (s: MatchState, me?: PlayerId, extraVars: Record<string, Val> = {}, subs?: CG['subs']): Scope => ({
    vars: { N: s.players.length, round: g(s)?.round ?? 0, rounds: d.rounds, ...extraVars },
    me, my: me ? { ...(subs ?? g(s)?.subs ?? {})[me], balance: bal(s.ledger, `p:${me}`, d.resources[0].key) } : undefined,
    myBal: me ? Object.fromEntries(d.resources.map((r) => [r.key, bal(s.ledger, `p:${me}`, r.key)])) : undefined,
    players: s.players.map((p) => ({ id: p.id, sub: (subs ?? g(s)?.subs ?? {})[p.id] ?? {}, bal: Object.fromEntries(d.resources.map((r) => [r.key, bal(s.ledger, `p:${p.id}`, r.key)])) })),
    pot: Object.fromEntries(d.resources.map((r) => [r.key, bal(s.ledger, potKey(r.key), r.key)])), options,
  });
  const ev = (s: MatchState, src: string, me?: PlayerId, vars: Record<string, Val> = {}, subs?: CG['subs']) => {
    try { return evaluate(P(src), scope(s, me, vars, subs)); } catch (e) { if (e instanceof ExprError) throw new RuleError(`Rule error: ${e.message}`); throw e; }
  };
  const num = (v: Val) => Math.max(0, Math.floor(typeof v === 'number' ? v : Number(v) || 0));

  function startRound(ctx: Ctx) {
    const s = ctx.state, G = g(s);
    G.round++; G.subs = {};
    for (const gr of d.roundStart ?? []) for (const p of s.players) if (!gr.to || ev(s, gr.to, p.id)) { const n = Math.min(1e6, num(ev(s, gr.amount, p.id))); if (n > 0) mint(s.ledger, `p:${p.id}`, gr.resource, n); }
    if (d.negotiateSec) ctx.setPhase('negotiate', `Round ${G.round} — Negotiation`, d.negotiateSec, { round: G.round });
    else ctx.setPhase('submit', `Round ${G.round} — Submission`, d.submit.seconds, { round: G.round, readyAdvance: false });
  }
  function resolve(ctx: Ctx) {
    const s = ctx.state, G = g(s), l = s.ledger;
    const subs: CG['subs'] = {};
    for (const p of s.players) {
      const raw = G.subs[p.id] ?? {}, sub: Record<string, any> = {};
      for (const f of fields) {
        if (f.type === 'choice') sub[f.name] = f.options!.includes(raw[f.name]) ? raw[f.name] : f.options![0];
        else {
          let v = Number.isFinite(Number(raw[f.name])) ? Math.floor(Number(raw[f.name])) : num(ev(s, String(f.min ?? 0), p.id));
          v = Math.max(num(ev(s, String(f.min ?? 0), p.id)), Math.min(v, num(ev(s, String(f.max ?? 100), p.id))));
          if (f.pay) v = v > 0 ? moveUpTo(l, `p:${p.id}`, potKey(f.pay), f.pay, v) : 0;
          sub[f.name] = v;
        }
      }
      subs[p.id] = sub;
    }
    const lets: Record<string, Val> = {};
    for (const x of d.lets ?? []) lets[x.name] = ev(s, x.expr, undefined, lets, subs);
    const received: Record<PlayerId, Record<string, number>> = {};
    for (const rule of d.payouts) for (const p of s.players) {
      if (rule.where && !ev(s, rule.where, p.id, lets, subs)) continue;
      let n = Math.min(1e6, num(ev(s, rule.amount, p.id, lets, subs)));
      if (n <= 0) continue;
      if ((rule.source ?? 'pot') === 'pot') { n = Math.min(n, bal(l, potKey(rule.resource), rule.resource)); if (n > 0) moveUpTo(l, potKey(rule.resource), `p:${p.id}`, rule.resource, n); }
      else mint(l, `p:${p.id}`, rule.resource, n);
      if (n > 0) (received[p.id] ??= {})[rule.resource] = (received[p.id]?.[rule.resource] ?? 0) + n;
    }
    for (const r of d.resources) {
      const left = bal(l, potKey(r.key), r.key);
      if (!left) continue;
      if (d.remainder === 'burn' || (G.round >= d.rounds && d.remainder !== 'split')) burn(l, potKey(r.key), r.key, left);
      else if (d.remainder === 'split') { const each = Math.floor(left / s.players.length); if (each) for (const p of s.players) moveUpTo(l, potKey(r.key), `p:${p.id}`, r.key, each); if (G.round >= d.rounds) { const rest = bal(l, potKey(r.key), r.key); if (rest) burn(l, potKey(r.key), r.key, rest); } }
    }
    const totals: Record<string, any> = {};
    for (const f of fields) totals[f.name] = f.type === 'choice' ? Object.fromEntries(f.options!.map((o) => [o, Object.values(subs).filter((x) => x[f.name] === o).length])) : Object.values(subs).reduce((a, x) => a + (x[f.name] ?? 0), 0);
    G.results.push({ round: G.round, subs: d.reveal === 'all' || d.reveal === undefined ? subs : undefined, totals: d.reveal !== 'none' ? totals : undefined, lets, received });
    (G as any).__allSubs = { ...((G as any).__allSubs ?? {}), [G.round]: subs };
    ctx.log(`Round ${G.round} resolved.${Object.keys(lets).length && d.reveal !== 'none' ? ' ' + Object.entries(lets).map(([k, v]) => `${k} = ${typeof v === 'number' ? Math.round(v * 100) / 100 : v}`).join(', ') + '.' : ''}`, 'public', 'reveal');
    ctx.emit(`round_end:${G.round}`);
  }
  const scores = (s: MatchState) => Object.fromEntries(s.players.map((p) => [p.id, Math.round(Number(ev(s, d.score, p.id)) || 0)]));

  const mod: GameModule = {
    id, title: d.title, chamber: 'A Community Chamber', tagline: d.tagline ?? '', minPlayers: d.players.min, maxPlayers: d.players.max,
    duration: `${Math.max(1, Math.round((d.rounds * ((d.negotiateSec ?? 0) + d.submit.seconds)) / 60))} min`, skills: ['Community design'],
    rulesShort: explain(d, true), defaultConfig: { timeScale: 1, allowDirectTransfer: d.transfers !== false, contracts: d.contracts !== false }, configFields: [],
    resources: () => d.resources.map((r) => ({ key: r.key, label: r.label, kind: 'currency' as const, visibility: r.visibility === 'private' ? 'private' as const : 'public' as const, transferable: r.transferable !== false })),
    scoresPublic: d.resources.every((r) => r.visibility !== 'private'),
    setup(ctx) {
      const s = ctx.state;
      s.game = { round: 0, subs: {}, results: [] } as CG;
      for (const r of d.resources) for (const p of s.players) { const n = typeof r.start === 'number' ? r.start : num(ev(s, r.start)); if (n > 0) ctx.mint(p.id, r.key, Math.min(1e6, n)); }
      startRound(ctx);
    },
    onPhaseEnd(ctx) {
      const s = ctx.state, G = g(s);
      if (s.phase.key === 'negotiate') ctx.setPhase('submit', `Round ${G.round} — Submission`, d.submit.seconds, { round: G.round, readyAdvance: false });
      else if (s.phase.key === 'submit') { resolve(ctx); ctx.setPhase('reveal', `Round ${G.round} — Results`, 8, { round: G.round }); }
      else if (G.round >= d.rounds) {
        if (d.win?.type === 'threshold') { const sc = scores(s); const expr = (d.win as { expr: string }).expr; G.thresholdMet = s.players.filter((p) => ev(s, expr, p.id, { score: sc[p.id] })).map((p) => p.id); }
        ctx.finish();
      } else startRound(ctx);
    },
    action(ctx, by, a) {
      const s = ctx.state, G = g(s);
      if (a?.type !== 'submit') throw new RuleError('Unknown action.');
      if (s.phase.key !== 'submit') throw new RuleError('Submissions open in the submission phase.');
      if (G.subs[by]?.__locked) throw new RuleError('Your submission is locked.');
      const sub: Record<string, any> = { __locked: a.lock !== false };
      for (const f of fields) {
        const v = a[f.name];
        if (f.type === 'choice') { if (!f.options!.includes(v)) throw new RuleError(`Choose one of: ${f.options!.join(', ')}.`); sub[f.name] = v; }
        else {
          const n = Number(v), lo = num(ev(s, String(f.min ?? 0), by)), hi = num(ev(s, String(f.max ?? 100), by));
          if (!Number.isInteger(n) || n < lo || n > hi) throw new RuleError(`${f.label ?? f.name} must be a whole number from ${lo} to ${hi}.`);
          if (f.pay && n > bal(s.ledger, `p:${by}`, f.pay)) throw new RuleError(`You do not hold ${n} ${f.pay}.`);
          sub[f.name] = n;
        }
      }
      G.subs[by] = sub;
    },
    phaseComplete: (s) => s.phase.key === 'submit' && s.players.filter((p) => p.active).every((p) => g(s).subs[p.id]?.__locked),
    view: (s, viewer, reveal) => ({ round: g(s).round, rounds: d.rounds, results: g(s).results, mine: viewer ? g(s).subs[viewer] : undefined, all: reveal ? (g(s) as any).__allSubs : undefined, submitted: Object.fromEntries(s.players.map((p) => [p.id, g(s).subs[p.id] ? 'locked' : 'none'])) }),
    ui(s, viewer, reveal): Board {
      const G = g(s), blocks: Board['blocks'] = [];
      blocks.push({ t: 'stats', items: [{ label: 'Round', value: `${G.round} / ${d.rounds}` }, ...d.resources.map((r) => ({ label: `Pot · ${r.label}`, value: bal(s.ledger, potKey(r.key), r.key) })), ...(viewer ? d.resources.map((r) => ({ label: `Your ${r.label}`, value: bal(s.ledger, `p:${viewer}`, r.key), accent: true })) : [])] });
      if (viewer && !reveal && s.phase.key === 'submit') blocks.push({ t: 'form', id: `s${G.round}`, title: 'Your secret submission', submit: 'Submit and lock', action: { type: 'submit', lock: true }, disabled: !!G.subs[viewer]?.__locked,
        fields: fields.map((f) => f.type === 'choice' ? { name: f.name, label: f.label ?? f.name, type: 'choice' as const, options: f.options!.map((o) => ({ value: o, label: o })) } : { name: f.name, label: `${f.label ?? f.name}${f.pay ? ` (paid into the pot)` : ''}`, type: 'number' as const, min: num(ev(s, String(f.min ?? 0), viewer)), max: num(ev(s, String(f.max ?? 100), viewer)), default: num(ev(s, String(f.min ?? 0), viewer)) }) });
      const R = G.results;
      if (R.length) blocks.push({ t: 'table', title: 'Results', columns: ['Round', ...(d.reveal === 'all' || d.reveal === undefined ? s.players.map((p) => p.name) : ['Totals']), 'Definitions'],
        rows: R.map((r) => [r.round, ...(r.subs ? s.players.map((p) => fields.map((f) => r.subs![p.id]?.[f.name]).join(' / ') + (r.received[p.id] ? ` (+${Object.values(r.received[p.id]).join('/')})` : '')) : [r.totals ? JSON.stringify(r.totals).replace(/["{}]/g, '').slice(0, 120) : 'hidden']), Object.entries(r.lets).map(([k, v]) => `${k}=${typeof v === 'number' ? Math.round(v * 100) / 100 : v}`).join(', ')]) });
      blocks.push({ t: 'text', title: 'The rules of this chamber', tone: 'dim', text: explain(d, true).map((x, i) => `${i + 1}. ${x}`).join('\n') });
      return { blocks };
    },
    facts: {
      ...Object.fromEntries(fields.map((f) => [`f_${f.name}`, { label: `${f.label ?? f.name} submitted by player in round`, type: f.type === 'choice' ? 'string' as const : 'number' as const, args: [{ name: 'player', type: 'player' as const }, { name: 'round', type: 'round' as const }], eval: (s: MatchState, a: any) => ((s.game as any).__allSubs?.[a.round]?.[a.player]?.[f.name]) }])),
    },
    eventCatalog: (s) => Array.from({ length: d.rounds }, (_, i) => i + 1).filter((n) => n >= g(s).round && !s.emitted.includes(`round_end:${n}`)).map((n) => ({ key: `round_end:${n}`, label: `End of round ${n}` })),
    scores,
    finalize(s) {
      const sc = scores(s), met = g(s).thresholdMet ?? [];
      const sorted = s.players.map((p) => ({ player: p.id, score: sc[p.id], qualified: d.win?.type === 'threshold' ? met.includes(p.id) : undefined })).sort((a, b) => Number(!!b.qualified) - Number(!!a.qualified) || b.score - a.score);
      const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => Number(!!o.qualified) > Number(!!r.qualified) || (!!o.qualified === !!r.qualified && o.score > r.score)).length }));
      const winners = met.length ? met : ranking.filter((r) => r.rank === 1).map((r) => r.player);
      return { scores: sc, ranking, winners, summary: `${winners.map((p) => s.players.find((x) => x.id === p)!.name).join(' and ')} ${winners.length > 1 ? 'win' : 'wins'} ${d.title}.` };
    },
    qa(s, me, rand) {
      if (s.phase.key !== 'submit' || g(s).subs[me]?.__locked) return [];
      const a: any = { type: 'submit', lock: true };
      for (const f of fields) {
        if (f.type === 'choice') a[f.name] = f.options![Math.floor(rand() * f.options!.length)];
        else { const lo = num(ev(s, String(f.min ?? 0), me)); let hi = num(ev(s, String(f.max ?? 100), me)); if (f.pay) hi = Math.min(hi, bal(s.ledger, `p:${me}`, f.pay)); a[f.name] = hi >= lo ? lo + Math.floor(rand() * (hi - lo + 1)) : lo; }
      }
      return [a];
    },
  };
  return mod;
}

// ───────────── Featured examples (seeded into the community index) ─────────────
export const TEMPLATES: Record<string, CustomDef> = {
  proposalMarket: {
    title: 'The Proposal Market', tagline: 'Back a proposal with credits. The heaviest proposal pays its backers.',
    players: { min: 3, max: 10 }, rounds: 5,
    resources: [{ key: 'cr', label: 'Credits', start: 0 }],
    roundStart: [{ resource: 'cr', amount: '100 / N' }],
    negotiateSec: 180, submit: { seconds: 60, fields: [{ name: 'proposal', type: 'choice', options: ['North', 'South', 'East'] }, { name: 'commit', label: 'Credits committed', type: 'number', min: 0, max: "balance('cr')", pay: 'cr' }] },
    reveal: 'all',
    lets: [{ name: 'top', expr: "best('proposal', sum(p.commit, p.proposal == $))" }, { name: 'weight', expr: 'sum(p.commit, p.proposal == top)' }],
    payouts: [{ resource: 'cr', where: 'my.proposal == top && weight > 0', amount: "pot('cr') * my.commit / weight" }],
    remainder: 'carry', score: "balance('cr')", win: { type: 'highest' },
  },
  publicGoods: {
    title: 'The Common Purse', tagline: 'Contributions are doubled and shared. Keeping yours is always tempting.',
    players: { min: 3, max: 12 }, rounds: 6,
    resources: [{ key: 'cr', label: 'Credits', start: 20 }],
    negotiateSec: 90, submit: { seconds: 45, fields: [{ name: 'give', label: 'Contribution', type: 'number', min: 0, max: "min(10, balance('cr'))", pay: 'cr' }] },
    reveal: 'aggregate',
    payouts: [{ resource: 'cr', amount: "floor(2 * pot('cr') / N)", source: 'bank' }],
    remainder: 'burn', score: "balance('cr')", win: { type: 'highest' },
  },
  beautyContest: {
    title: 'Two Thirds of the Average', tagline: 'Guess two thirds of what everyone else guesses.',
    players: { min: 2, max: 20 }, rounds: 5,
    resources: [{ key: 'pt', label: 'Points', start: 0 }],
    submit: { seconds: 40, fields: [{ name: 'guess', label: 'Your guess', type: 'number', min: 0, max: 100 }] },
    reveal: 'all',
    lets: [{ name: 'target', expr: '2 / 3 * avg(p.guess)' }, { name: 'closest', expr: 'minof(abs(p.guess - target))' }],
    payouts: [{ resource: 'pt', where: 'abs(my.guess - target) == closest', amount: '10', source: 'bank' }],
    score: "balance('pt')", win: { type: 'highest' },
  },
};
