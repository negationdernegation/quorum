// Server-enforced contracts.
//
// Model: a contract is proposed with parties, deposits and clauses. Each party's signature
// immediately locks that party's deposits in the contract's escrow account (so a signature
// is itself a costly, credible signal). When every party has signed, the contract becomes
// active: `onActive` clauses execute at once, event clauses execute when the game emits the
// event. A clause may carry a condition over objectively verifiable facts; `then` effects
// run if it holds, `else` effects otherwise.
//
// Guarantees: escrow-sourced transfers are validated at proposal time so they can never
// exceed what escrow will hold (no impossible obligations). Transfers sourced from a party's
// own balance are *not* guaranteed: they execute up to the party's balance at that moment
// (bounded liability) and any shortfall is recorded as a default, visible to everyone who
// can see the contract. Collateralised and uncollateralised promises are therefore
// strategically different objects.
import type { Ctx } from './core';
import { discloseRecord } from './core';
import { acct, bal, escrowAcct, move, moveUpTo } from './ledger';
import { Clause, Cond, Contract, ContractDraft, Effect, MatchState, PlayerId, RuleError, Visibility } from './types';

const LIMITS = { clauses: 10, effects: 8, deposits: 8, openPerPlayer: 24, minExpiry: 15, maxExpiry: 1800, condDepth: 4 };

export const GENERIC_FACTS = {
  balance: {
    label: 'Balance of a player',
    args: [{ name: 'player', type: 'player' as const }, { name: 'resource', type: 'resource' as const }],
    type: 'number' as const,
    eval: (s: MatchState, a: Record<string, any>) => bal(s.ledger, acct(String(a.player)), String(a.resource)),
  },
};

function factSpec(ctx: Ctx, name: string) {
  return (GENERIC_FACTS as any)[name] ?? ctx.game.facts[name];
}

function contractVis(c: Contract): Visibility { return c.visibility === 'public' ? 'public' : c.parties; }

function hist(ctx: Ctx, c: Contract, text: string) {
  c.history.push({ at: ctx.state.now, text });
  ctx.log(`Contract ${c.id} “${c.title}”: ${text}`, contractVis(c), 'contract', { contract: c.id }, c.parties);
}

function isPlayer(s: MatchState, p: unknown): p is string {
  return typeof p === 'string' && s.players.some((x) => x.id === p);
}

function intAmount(v: unknown): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0 || n > 1_000_000) throw new RuleError('Amounts must be whole numbers between 1 and 1,000,000.');
  return n;
}

function validateCond(ctx: Ctx, c: any, depth = 0): Cond {
  if (depth > LIMITS.condDepth) throw new RuleError('Condition is nested too deeply.');
  if (!c || typeof c !== 'object') throw new RuleError('Malformed condition.');
  if (c.kind === 'and' || c.kind === 'or') {
    if (!Array.isArray(c.of) || c.of.length < 1 || c.of.length > 6) throw new RuleError('AND/OR needs 1–6 sub-conditions.');
    return { kind: c.kind, of: c.of.map((x: any) => validateCond(ctx, x, depth + 1)) };
  }
  if (c.kind === 'not') return { kind: 'not', of: validateCond(ctx, c.of, depth + 1) };
  if (c.kind !== 'fact') throw new RuleError('Malformed condition.');
  const spec = factSpec(ctx, String(c.fact));
  if (!spec) throw new RuleError(`Unknown fact "${c.fact}".`);
  const args: Record<string, string | number> = {};
  for (const a of spec.args) {
    const v = c.args?.[a.name];
    if (v === undefined || v === '') throw new RuleError(`Condition "${spec.label}" is missing “${a.name}”.`);
    if (a.type === 'player' && !isPlayer(ctx.state, v)) throw new RuleError(`“${a.name}” must be a participant.`);
    if (a.type === 'resource' && !ctx.state.ledger.resources[String(v)]) throw new RuleError('Unknown resource in condition.');
    if ((a.type === 'round' || a.type === 'number') && !Number.isFinite(Number(v))) throw new RuleError(`“${a.name}” must be a number.`);
    args[a.name] = a.type === 'round' || a.type === 'number' ? Number(v) : String(v);
  }
  const ops = ['<', '<=', '==', '!=', '>=', '>'];
  if (!ops.includes(c.op)) throw new RuleError('Unknown comparison.');
  if (spec.type !== 'number' && !['==', '!='].includes(c.op)) throw new RuleError('Only = and ≠ apply to non-numeric facts.');
  let value = c.value;
  if (spec.type === 'number') { value = Number(value); if (!Number.isFinite(value)) throw new RuleError('Comparison value must be a number.'); }
  if (spec.type === 'boolean') value = value === true || value === 'true';
  if (spec.type === 'string') value = String(value);
  return { kind: 'fact', fact: String(c.fact), args, op: c.op, value };
}

function validateEffect(ctx: Ctx, e: any, parties: PlayerId[]): Effect {
  const s = ctx.state;
  if (e?.kind === 'transfer') {
    const from = e.from === 'escrow' ? 'escrow' : String(e.from);
    if (from !== 'escrow' && !parties.includes(from)) throw new RuleError('Only a signing party (or escrow) can be the source of a transfer.');
    if (!isPlayer(s, e.to)) throw new RuleError('Transfer recipient must be a participant.');
    const res = String(e.resource);
    if (!s.ledger.resources[res]?.transferable) throw new RuleError(`Resource "${res}" is not transferable.`);
    return { kind: 'transfer', from, to: e.to, resource: res, amount: intAmount(e.amount) };
  }
  if (e?.kind === 'disclose') {
    const rec = s.evidence.find((r) => r.id === e.record);
    if (!rec) throw new RuleError('Unknown record.');
    const from = String(e.from);
    if (!parties.includes(from)) throw new RuleError('The disclosing player must be a signing party.');
    if (!rec.holders.includes(from)) throw new RuleError(`${ctx.name(from)} does not hold record ${rec.id}.`);
    if (e.to !== 'public' && !isPlayer(s, e.to)) throw new RuleError('Disclosure recipient must be a participant or public.');
    return { kind: 'disclose', record: rec.id, from, to: e.to };
  }
  throw new RuleError('Unknown effect.');
}

export function validateDraft(ctx: Ctx, by: PlayerId, d: any): ContractDraft {
  const s = ctx.state;
  if (!d || typeof d !== 'object') throw new RuleError('Malformed contract.');
  const title = String(d.title ?? '').trim().slice(0, 80) || 'Untitled agreement';
  const parties = Array.from(new Set([by, ...(Array.isArray(d.parties) ? d.parties : [])].map(String)));
  for (const p of parties) if (!isPlayer(s, p)) throw new RuleError('Every party must be a participant.');
  const deposits = (Array.isArray(d.deposits) ? d.deposits : []).map((x: any) => {
    const from = String(x.from);
    if (!parties.includes(from)) throw new RuleError('Only parties can deposit.');
    const res = String(x.resource);
    if (!s.ledger.resources[res]?.transferable) throw new RuleError(`Resource "${res}" cannot be escrowed.`);
    return { from, resource: res, amount: intAmount(x.amount) };
  });
  if (deposits.length > LIMITS.deposits) throw new RuleError('Too many deposits.');
  const rawClauses = Array.isArray(d.clauses) ? d.clauses : [];
  if (rawClauses.length < 1 || rawClauses.length > LIMITS.clauses) throw new RuleError(`A contract needs 1–${LIMITS.clauses} clauses.`);
  const future = new Set(ctx.game.eventCatalog(s).map((e) => e.key).concat('match_end'));
  const clauses = rawClauses.map((c: any) => {
    let trigger: Clause['trigger'];
    if (c?.trigger?.kind === 'onActive') trigger = { kind: 'onActive' };
    else if (c?.trigger?.kind === 'event' && future.has(String(c.trigger.event))) trigger = { kind: 'event', event: String(c.trigger.event) };
    else throw new RuleError('Each clause needs a trigger: on signing, or a future game event.');
    const then = (Array.isArray(c.then) ? c.then : []).map((e: any) => validateEffect(ctx, e, parties));
    const els = (Array.isArray(c.else) ? c.else : []).map((e: any) => validateEffect(ctx, e, parties));
    if (then.length + els.length < 1 || then.length > LIMITS.effects || els.length > LIMITS.effects) throw new RuleError('Each clause needs 1–8 effects.');
    const condition = c.condition ? validateCond(ctx, c.condition) : undefined;
    if (!condition && els.length) throw new RuleError('An “otherwise” branch needs a condition.');
    return { trigger, condition, then, else: els.length ? els : undefined };
  });
  // No impossible obligations: worst-case escrow outflow per resource ≤ escrow inflow.
  const inflow: Record<string, number> = {};
  for (const dp of deposits) inflow[dp.resource] = (inflow[dp.resource] ?? 0) + dp.amount;
  const worst: Record<string, number> = {};
  for (const c of clauses) {
    const branch = (effs: Effect[] = []) => {
      const o: Record<string, number> = {};
      for (const e of effs) if (e.kind === 'transfer' && e.from === 'escrow') o[e.resource] = (o[e.resource] ?? 0) + e.amount;
      return o;
    };
    const t = branch(c.then), el = branch(c.else);
    for (const r of new Set([...Object.keys(t), ...Object.keys(el)])) worst[r] = (worst[r] ?? 0) + Math.max(t[r] ?? 0, el[r] ?? 0);
  }
  for (const [r, w] of Object.entries(worst)) {
    if (w > (inflow[r] ?? 0)) throw new RuleError(`Escrow could be asked to pay ${w} ${s.ledger.resources[r].label} but only ${inflow[r] ?? 0} will be deposited. Increase deposits or reduce escrow payouts.`);
  }
  const expiresIn = Math.min(LIMITS.maxExpiry, Math.max(LIMITS.minExpiry, Number(d.expiresIn) || 120));
  const remainderTo = d.remainderTo && isPlayer(s, d.remainderTo) ? d.remainderTo : 'depositors';
  return {
    title, parties, visibility: d.visibility === 'parties' ? 'parties' : 'public',
    deposits, clauses, expiresIn, remainderTo, note: d.note ? String(d.note).slice(0, 400) : undefined,
  };
}

export function propose(ctx: Ctx, by: PlayerId, raw: any) {
  const s = ctx.state;
  if (s.config.contracts === false) throw new RuleError('Contracts are disabled in this game.');
  const open = s.contracts.filter((c) => c.author === by && c.status === 'proposed').length;
  if (open >= LIMITS.openPerPlayer) throw new RuleError('You have too many open proposals.');
  const d = validateDraft(ctx, by, raw);
  const c: Contract = {
    id: ctx.nextId('K'), author: by, createdAt: s.now, expiresAt: s.now + d.expiresIn * 1000,
    title: d.title, parties: d.parties, visibility: d.visibility, deposits: d.deposits,
    remainderTo: d.remainderTo, note: d.note, status: 'proposed', signatures: {}, locked: {},
    clauses: d.clauses.map((cl, i) => ({ ...cl, id: `${i + 1}`, state: 'pending' as const })),
    history: [], defaults: [],
  };
  s.contracts.push(c);
  hist(ctx, c, `proposed by ${ctx.name(by)} to ${c.parties.map(ctx.name).join(', ')}.`);
  sign(ctx, by, c.id);
}

function getOpen(ctx: Ctx, by: PlayerId, id: string) {
  const c = ctx.state.contracts.find((x) => x.id === id);
  if (!c || !c.parties.includes(by)) throw new RuleError('You are not a party to that contract.');
  if (c.status !== 'proposed') throw new RuleError('That contract is no longer open for signature.');
  return c;
}

export function sign(ctx: Ctx, by: PlayerId, id: string) {
  const c = getOpen(ctx, by, id);
  if (c.signatures[by]) throw new RuleError('Already signed.');
  const l = ctx.state.ledger;
  const mine = c.deposits.filter((d) => d.from === by);
  const need: Record<string, number> = {};
  for (const d of mine) need[d.resource] = (need[d.resource] ?? 0) + d.amount;
  for (const [r, n] of Object.entries(need))
    if (bal(l, acct(by), r) < n) throw new RuleError(`Signing requires depositing ${n} ${l.resources[r].label}; you hold ${bal(l, acct(by), r)}.`);
  for (const [r, n] of Object.entries(need)) {
    move(l, acct(by), escrowAcct(c.id), r, n);
    (c.locked[by] ??= {})[r] = n;
  }
  c.signatures[by] = ctx.state.now;
  const depText = Object.entries(need).map(([r, n]) => `${n} ${l.resources[r].label}`).join(', ');
  hist(ctx, c, `signed by ${ctx.name(by)}${depText ? ` (locked ${depText} in escrow)` : ''}.`);
  if (c.visibility === 'parties' && depText && Object.keys(need).some((r) => l.resources[r].visibility === 'public'))
    ctx.log(`${ctx.name(by)} locked ${depText} in escrow for a private agreement.`, 'public', 'escrow', undefined, [by]);
  if (c.parties.every((p) => c.signatures[p])) activate(ctx, c);
}

function returnLocked(ctx: Ctx, c: Contract, who?: PlayerId) {
  const l = ctx.state.ledger;
  for (const [p, m] of Object.entries(c.locked)) {
    if (who && p !== who) continue;
    for (const [r, n] of Object.entries(m)) if (n > 0) moveUpTo(l, escrowAcct(c.id), acct(p), r, n);
    delete c.locked[p];
  }
}

export function unsign(ctx: Ctx, by: PlayerId, id: string) {
  const c = getOpen(ctx, by, id);
  if (!c.signatures[by]) throw new RuleError('You have not signed.');
  returnLocked(ctx, c, by);
  delete c.signatures[by];
  hist(ctx, c, `${ctx.name(by)} withdrew their signature; deposits returned.`);
}

function voidContract(ctx: Ctx, c: Contract, reason: string) {
  returnLocked(ctx, c);
  c.status = 'void'; c.voidReason = reason;
  hist(ctx, c, `void — ${reason}. All deposits returned.`);
}

export function withdraw(ctx: Ctx, by: PlayerId, id: string) {
  const c = getOpen(ctx, by, id);
  if (c.author !== by) throw new RuleError('Only the author can withdraw a proposal.');
  voidContract(ctx, c, `withdrawn by ${ctx.name(by)}`);
}

export function reject(ctx: Ctx, by: PlayerId, id: string) {
  const c = getOpen(ctx, by, id);
  voidContract(ctx, c, `rejected by ${ctx.name(by)}`);
}

export function expireOffers(ctx: Ctx) {
  for (const c of ctx.state.contracts)
    if (c.status === 'proposed' && ctx.state.now >= c.expiresAt) voidContract(ctx, c, 'signing deadline passed');
}

function activate(ctx: Ctx, c: Contract) {
  c.status = 'active';
  hist(ctx, c, 'fully signed — now binding.');
  for (const cl of c.clauses) {
    if (cl.trigger.kind === 'event' && ctx.state.emitted.includes(cl.trigger.event)) {
      cl.state = 'lapsed';
      hist(ctx, c, `clause ${cl.id} lapsed: its event had already occurred before activation.`);
    }
  }
  for (const cl of c.clauses) if (cl.trigger.kind === 'onActive' && cl.state === 'pending') runClause(ctx, c, cl);
  maybeComplete(ctx, c);
}

export function evalCond(s: MatchState, factLookup: (n: string) => any, c: Cond): { value: boolean; unknown: boolean } {
  if (c.kind === 'and' || c.kind === 'or') {
    const rs = c.of.map((x) => evalCond(s, factLookup, x));
    const unknown = rs.some((r) => r.unknown);
    return { value: c.kind === 'and' ? rs.every((r) => r.value) : rs.some((r) => r.value), unknown };
  }
  if (c.kind === 'not') { const r = evalCond(s, factLookup, c.of); return { value: !r.value, unknown: r.unknown }; }
  const f = c as Extract<Cond, { kind: 'fact' }>;
  const spec = factLookup(f.fact);
  const v = spec?.eval(s, f.args);
  if (v === undefined) return { value: false, unknown: true };
  const a = v, b = f.value;
  switch (f.op) {
    case '<': return { value: a < b, unknown: false };
    case '<=': return { value: a <= b, unknown: false };
    case '==': return { value: a === b, unknown: false };
    case '!=': return { value: a !== b, unknown: false };
    case '>=': return { value: a >= b, unknown: false };
    case '>': return { value: a > b, unknown: false };
    default: return { value: false, unknown: true };
  }
}

export function describeCond(s: MatchState, factLookup: (n: string) => any, c: Cond, name: (p: string) => string): string {
  if (c.kind === 'and' || c.kind === 'or') return '(' + c.of.map((x) => describeCond(s, factLookup, x, name)).join(c.kind === 'and' ? ' AND ' : ' OR ') + ')';
  if (c.kind === 'not') return 'NOT ' + describeCond(s, factLookup, c.of, name);
  const f = c as Extract<Cond, { kind: 'fact' }>;
  const spec = factLookup(f.fact);
  const args = Object.entries(f.args).map(([k, v]) => (spec?.args.find((a: any) => a.name === k)?.type === 'player' ? name(String(v)) : String(v))).join(', ');
  return `${spec?.label ?? f.fact}(${args}) ${f.op} ${f.value}`;
}

function runClause(ctx: Ctx, c: Contract, cl: Clause) {
  let branch: 'then' | 'else' = 'then';
  if (cl.condition) {
    const r = evalCond(ctx.state, (n) => factSpec(ctx, n), cl.condition);
    branch = r.value ? 'then' : 'else';
    hist(ctx, c, `clause ${cl.id}: condition ${describeCond(ctx.state, (n) => factSpec(ctx, n), cl.condition, ctx.name)} evaluated ${r.value ? 'TRUE' : 'FALSE'}${r.unknown ? ' (a fact was not yet determinable and counted as false)' : ''}.`);
  }
  const effs = (branch === 'then' ? cl.then : cl.else) ?? [];
  const l = ctx.state.ledger;
  for (const e of effs) {
    if (e.kind === 'transfer') {
      const from = e.from === 'escrow' ? escrowAcct(c.id) : acct(e.from);
      const paid = moveUpTo(l, from, acct(e.to), e.resource, e.amount);
      const label = l.resources[e.resource].label;
      const src = e.from === 'escrow' ? 'escrow' : ctx.name(e.from);
      if (paid > 0) {
        hist(ctx, c, `${src} → ${ctx.name(e.to)}: ${paid} ${label}.`);
        if (c.visibility === 'parties' && l.resources[e.resource].visibility === 'public')
          ctx.log(`${ctx.name(e.to)} received ${paid} ${label} under a private agreement.`, 'public', 'transfer', undefined, [e.to]);
      }
      if (paid < e.amount && e.from !== 'escrow') {
        c.defaults.push({ at: ctx.state.now, party: e.from, resource: e.resource, owed: e.amount, paid, clause: cl.id });
        hist(ctx, c, `DEFAULT: ${ctx.name(e.from)} owed ${e.amount} ${label} but held only ${paid}.`);
      }
    } else if (e.kind === 'disclose') {
      const rec = ctx.state.evidence.find((r) => r.id === e.record);
      if (rec && rec.holders.includes(e.from)) {
        discloseRecord(ctx, rec, e.from, e.to);
        hist(ctx, c, `record ${rec.id} delivered to ${e.to === 'public' ? 'the public' : ctx.name(e.to)}.`);
      }
    }
  }
  cl.state = branch === 'then' ? 'executed-then' : 'executed-else';
}

function releaseEscrow(ctx: Ctx, c: Contract) {
  const l = ctx.state.ledger;
  const esc = l.accounts[escrowAcct(c.id)] ?? {};
  for (const [r, left] of Object.entries({ ...esc })) {
    if (left <= 0) continue;
    if (c.remainderTo && c.remainderTo !== 'depositors') {
      move(l, escrowAcct(c.id), acct(c.remainderTo), r, left);
      hist(ctx, c, `unspent escrow (${left} ${l.resources[r].label}) released to ${ctx.name(c.remainderTo)}.`);
      continue;
    }
    const contributors = c.parties.filter((p) => (c.locked[p]?.[r] ?? 0) > 0);
    const total = contributors.reduce((a, p) => a + c.locked[p][r], 0);
    let given = 0;
    const shares = contributors.map((p) => { const n = total ? Math.floor((left * c.locked[p][r]) / total) : 0; given += n; return [p, n] as const; });
    const top = contributors.slice().sort((a, b) => c.locked[b][r] - c.locked[a][r])[0] ?? c.author;
    for (const [p, n] of shares) if (n > 0) move(l, escrowAcct(c.id), acct(p), r, n);
    if (left - given > 0) move(l, escrowAcct(c.id), acct(top), r, left - given);
    hist(ctx, c, `unspent escrow (${left} ${l.resources[r].label}) returned to depositors pro rata.`);
  }
}

function maybeComplete(ctx: Ctx, c: Contract) {
  if (c.status === 'active' && c.clauses.every((cl) => cl.state !== 'pending')) {
    releaseEscrow(ctx, c);
    c.status = 'completed';
    hist(ctx, c, 'all clauses resolved — completed.');
  }
}

export function onEvent(ctx: Ctx, event: string) {
  for (const c of ctx.state.contracts) {
    if (c.status !== 'active') continue;
    for (const cl of c.clauses) if (cl.state === 'pending' && cl.trigger.kind === 'event' && cl.trigger.event === event) runClause(ctx, c, cl);
    maybeComplete(ctx, c);
  }
}

/** Match end: any clause still pending lapses, open offers void, all escrow is released. */
export function settleAll(ctx: Ctx) {
  for (const c of ctx.state.contracts) {
    if (c.status === 'proposed') voidContract(ctx, c, 'match ended before all parties signed');
    else if (c.status === 'active') {
      for (const cl of c.clauses) if (cl.state === 'pending') cl.state = 'lapsed';
      maybeComplete(ctx, c);
    }
  }
}
