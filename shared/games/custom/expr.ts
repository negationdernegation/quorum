// QRL expressions: a small, total, side-effect-free language for custom games.
// No loops, no recursion, no assignment; every evaluation has a step budget.
export type Node =
  | { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 'id'; v: string }
  | { k: 'un'; op: string; a: Node } | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'tern'; c: Node; a: Node; b: Node } | { k: 'call'; f: string; args: Node[] };

export class ExprError extends Error {}
const OPS: [string, number][] = [['||', 1], ['&&', 2], ['==', 3], ['!=', 3], ['<=', 4], ['>=', 4], ['<', 4], ['>', 4], ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6], ['^', 7]];
export const FUNCS = ['min', 'max', 'floor', 'ceil', 'round', 'abs', 'if', 'count', 'sum', 'avg', 'maxof', 'minof', 'best', 'worst', 'rank', 'balance', 'pbalance', 'pot'];
export const AGG = new Set(['count', 'sum', 'avg', 'maxof', 'minof', 'rank']);

export function parse(src: string): Node {
  if (typeof src !== 'string' || src.length > 400) throw new ExprError('Expressions must be text of at most 400 characters.');
  const toks = src.match(/\s*(\d+(?:\.\d+)?|'[^']*'|"[^"]*"|[A-Za-z_$][A-Za-z0-9_.]*|\|\||&&|==|!=|<=|>=|[-+*/%^<>()!?:,])/g);
  if (!toks || toks.join('').replace(/\s/g, '') !== src.replace(/\s/g, '')) throw new ExprError(`Unrecognised character in “${src}”.`);
  const T = toks.map((t) => t.trim());
  let i = 0;
  const peek = () => T[i], eat = (x?: string) => { const t = T[i++]; if (x && t !== x) throw new ExprError(`Expected “${x}” in “${src}”.`); return t; };
  const primary = (): Node => {
    const t = eat();
    if (t === undefined) throw new ExprError(`Unexpected end of “${src}”.`);
    if (t === '(') { const n = ternary(); eat(')'); return n; }
    if (t === '-' || t === '!') return { k: 'un', op: t, a: primary() };
    if (/^\d/.test(t)) return { k: 'num', v: Number(t) };
    if (/^['"]/.test(t)) return { k: 'str', v: t.slice(1, -1) };
    if (/^[A-Za-z_$]/.test(t)) {
      if (peek() === '(') {
        eat('(');
        const args: Node[] = [];
        if (peek() !== ')') { args.push(ternary()); while (peek() === ',') { eat(','); args.push(ternary()); } }
        eat(')');
        if (!FUNCS.includes(t)) throw new ExprError(`Unknown function “${t}”.`);
        return { k: 'call', f: t, args };
      }
      return { k: 'id', v: t };
    }
    throw new ExprError(`Unexpected “${t}” in “${src}”.`);
  };
  const bin = (minP: number): Node => {
    let a = primary();
    for (;;) {
      const op = peek(), p = OPS.find((o) => o[0] === op)?.[1];
      if (!p || p < minP) return a;
      eat();
      const b = bin(op === '^' ? p : p + 1);
      a = { k: 'bin', op: op!, a, b };
    }
  };
  const ternary = (): Node => { const c = bin(1); if (peek() === '?') { eat('?'); const a = ternary(); eat(':'); const b = ternary(); return { k: 'tern', c, a, b }; } return c; };
  const n = ternary();
  if (i !== T.length) throw new ExprError(`Unexpected “${T[i]}” in “${src}”.`);
  return n;
}

export interface Scope {
  vars: Record<string, number | string | boolean>;
  my?: Record<string, any>;
  players: { id: string; sub: Record<string, any>; bal: Record<string, number> }[];
  myBal?: Record<string, number>;
  pot: Record<string, number>;
  options: Record<string, string[]>;
  me?: string;
}
export type Val = number | string | boolean;

export function evaluate(n: Node, sc: Scope, budget = { steps: 20_000 }, p?: Scope['players'][number], dollar?: Val): Val {
  if (--budget.steps < 0) throw new ExprError('Execution limit exceeded.');
  const E = (x: Node, pp = p, d = dollar) => evaluate(x, sc, budget, pp, d);
  const num = (v: Val) => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : Number(v) || 0);
  switch (n.k) {
    case 'num': return n.v;
    case 'str': return n.v;
    case 'id': {
      if (n.v === '$') { if (dollar === undefined) throw new ExprError('“$” is only meaningful inside best() or worst().'); return dollar; }
      if (n.v === 'true') return true; if (n.v === 'false') return false;
      if (n.v.startsWith('my.')) { const f = n.v.slice(3); if (!sc.my) throw new ExprError(`“${n.v}” needs a player.`); return sc.my[f] ?? 0; }
      if (n.v.startsWith('p.')) { const f = n.v.slice(2); if (!p) throw new ExprError(`“${n.v}” is only meaningful inside count/sum/avg/maxof/minof.`); return p.sub[f] ?? 0; }
      if (n.v in sc.vars) return sc.vars[n.v];
      throw new ExprError(`Unknown name “${n.v}”.`);
    }
    case 'un': return n.op === '-' ? -num(E(n.a)) : !E(n.a);
    case 'tern': return E(n.c) ? E(n.a) : E(n.b);
    case 'bin': {
      if (n.op === '&&') return !!E(n.a) && !!E(n.b);
      if (n.op === '||') return !!E(n.a) || !!E(n.b);
      const a = E(n.a), b = E(n.b);
      switch (n.op) {
        case '==': return a === b || (typeof a !== 'string' && typeof b !== 'string' && num(a) === num(b));
        case '!=': return !(a === b || (typeof a !== 'string' && typeof b !== 'string' && num(a) === num(b)));
        case '<': return num(a) < num(b); case '<=': return num(a) <= num(b); case '>': return num(a) > num(b); case '>=': return num(a) >= num(b);
        case '+': return num(a) + num(b); case '-': return num(a) - num(b); case '*': return num(a) * num(b);
        case '/': return num(b) === 0 ? 0 : num(a) / num(b);
        case '%': return num(b) === 0 ? 0 : num(a) % num(b);
        case '^': return Math.pow(num(a), Math.min(8, num(b)));
      }
      throw new ExprError('Bad operator.');
    }
    case 'call': {
      const A = n.args;
      const each = (fn: (pp: Scope['players'][number]) => void) => { for (const pp of sc.players) fn(pp); };
      switch (n.f) {
        case 'min': return Math.min(...A.map((x) => num(E(x))));
        case 'max': return Math.max(...A.map((x) => num(E(x))));
        case 'floor': return Math.floor(num(E(A[0]))); case 'ceil': return Math.ceil(num(E(A[0])));
        case 'round': return Math.round(num(E(A[0]))); case 'abs': return Math.abs(num(E(A[0])));
        case 'if': return E(A[0]) ? E(A[1]) : E(A[2]);
        case 'balance': return (p ? p.bal : sc.myBal ?? {})[String(E(A[0]))] ?? 0;
        case 'pbalance': if (!p) throw new ExprError('pbalance() is only meaningful inside an aggregate.'); return p.bal[String(E(A[0]))] ?? 0;
        case 'pot': return sc.pot[String(A[0] ? E(A[0]) : Object.keys(sc.pot)[0])] ?? 0;
        case 'count': { let c = 0; each((pp) => { if (E(A[0], pp)) c++; }); return c; }
        case 'sum': case 'avg': case 'maxof': case 'minof': {
          const xs: number[] = [];
          each((pp) => { if (!A[1] || E(A[1], pp)) xs.push(num(E(A[0], pp))); });
          if (n.f === 'sum') return xs.reduce((a, b) => a + b, 0);
          if (!xs.length) return 0;
          return n.f === 'avg' ? xs.reduce((a, b) => a + b, 0) / xs.length : n.f === 'maxof' ? Math.max(...xs) : Math.min(...xs);
        }
        case 'rank': {
          if (!sc.me) throw new ExprError('rank() needs a player.');
          const mine = num(E(A[0], sc.players.find((x) => x.id === sc.me)));
          let better = 0; each((pp) => { if (num(E(A[0], pp)) > mine) better++; }); return better + 1;
        }
        case 'best': case 'worst': {
          const field = String(E(A[0]));
          const opts = sc.options[field];
          if (!opts) throw new ExprError(`best()/worst() need the name of a choice field, not “${field}”.`);
          let pick: string | null = null, bv = 0;
          for (const o of opts) { const v = num(E(A[1], p, o)); if (pick === null || (n.f === 'best' ? v > bv : v < bv)) { pick = o; bv = v; } }
          return pick ?? '';
        }
      }
      throw new ExprError(`Unknown function ${n.f}.`);
    }
  }
}

/** Static analysis: names used, whether p./$ appear outside the constructs that bind them. */
export function analyse(n: Node, ctx: { inAgg?: boolean; inBest?: boolean } = {}, out = { ids: new Set<string>(), errors: [] as string[], calls: new Set<string>() }) {
  const go = (x: Node, c = ctx) => analyse(x, c, out);
  switch (n.k) {
    case 'id':
      out.ids.add(n.v);
      if (n.v.startsWith('p.') && !ctx.inAgg) out.errors.push(`“${n.v}” is used outside count/sum/avg/maxof/minof/rank.`);
      if (n.v === '$' && !ctx.inBest) out.errors.push('“$” is used outside best()/worst().');
      break;
    case 'un': go(n.a); break;
    case 'bin': go(n.a); go(n.b); break;
    case 'tern': go(n.c); go(n.a); go(n.b); break;
    case 'call':
      out.calls.add(n.f);
      if (n.f === 'best' || n.f === 'worst') { if (n.args.length !== 2 || n.args[0].k !== 'str') out.errors.push(`${n.f}() takes a quoted field name and an expression.`); else go(n.args[1], { ...ctx, inBest: true }); }
      else n.args.forEach((a) => go(a, AGG.has(n.f) ? { ...ctx, inAgg: true } : ctx));
      if (n.f === 'pbalance' && !ctx.inAgg) out.errors.push('pbalance() is used outside an aggregate.');
      break;
  }
  return out;
}
