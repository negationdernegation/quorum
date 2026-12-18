// Procedural logic-grid generator and solver for The Blind Archive.
// A puzzle is K scholars, each with one value in every category. Clues relate values.
// The generator only emits puzzles whose full clue set has exactly one solution
// (verified by exhaustive search), then prunes redundant clues.

export interface Category { key: string; name: string; values: string[]; ordered?: boolean; phrase?: string; ask?: string; cmp?: { earlier: string; immediately: string; adjacent: string } }
export interface Ref { c: number; v: number }
export type Clue =
  | { t: 'same' | 'diff'; a: Ref; b: Ref }
  | { t: 'before' | 'adjacent' | 'immediately'; a: Ref; b: Ref }
  | { t: 'either'; a: Ref; b: Ref; c: Ref };
export interface Question { id: string; a: Ref; target: number }
/** sol[c][e] = value index of entity e in category c; sol[0] is the identity (scholars). */
export type Solution = number[][];

const ALL_CATS: Category[] = [
  { key: 'scholar', name: 'Scholar', values: ['Aldous', 'Berenice', 'Casimir', 'Delphine', 'Evander'] },
  { key: 'wing', name: 'Wing', values: ['North', 'East', 'South', 'West', 'Crypt'] },
  { key: 'manuscript', name: 'Manuscript', values: ['Codex', 'Herbal', 'Atlas', 'Psalter', 'Bestiary'] },
  { key: 'century', name: 'Century', values: ['12th', '13th', '14th', '15th', '16th'], ordered: true },
];

export function categories(K: number): Category[] {
  return ALL_CATS.map((c) => ({ ...c, values: c.values.slice(0, K) }));
}

function perms(K: number): number[][] {
  const out: number[][] = [];
  const rec = (a: number[], rest: number[]) => {
    if (!rest.length) { out.push(a); return; }
    for (let i = 0; i < rest.length; i++) rec([...a, rest[i]], [...rest.slice(0, i), ...rest.slice(i + 1)]);
  };
  rec([], Array.from({ length: K }, (_, i) => i));
  return out;
}
const PERMS: Record<number, number[][]> = {};
const permsOf = (K: number) => (PERMS[K] ??= perms(K));

const ORD = 3; // index of the ordered category (century)

function clueCats(cl: Clue): number[] {
  const s = new Set<number>([cl.a.c, cl.b.c]);
  if (cl.t === 'either') s.add(cl.c.c);
  if (cl.t === 'before' || cl.t === 'adjacent' || cl.t === 'immediately') s.add(ORD);
  return [...s];
}

/** inv[c][v] = entity holding value v in category c. */
function holds(cl: Clue, sol: Solution, inv: number[][]): boolean {
  const ent = (r: Ref) => inv[r.c][r.v];
  switch (cl.t) {
    case 'same': return ent(cl.a) === ent(cl.b);
    case 'diff': return ent(cl.a) !== ent(cl.b);
    case 'before': return sol[ORD][ent(cl.a)] < sol[ORD][ent(cl.b)];
    case 'immediately': return sol[ORD][ent(cl.a)] === sol[ORD][ent(cl.b)] - 1;
    case 'adjacent': return Math.abs(sol[ORD][ent(cl.a)] - sol[ORD][ent(cl.b)]) === 1;
    case 'either': { const e = ent(cl.a); return (ent(cl.b) === e) !== (ent(cl.c) === e); }
  }
}

/** Counts solutions consistent with the clues, stopping at `limit`.
 * Categories are assigned most-constrained-first (the ordered category first, since every
 * comparative clue involves it), and each clue is checked as soon as all its categories
 * are assigned. */
export function countSolutions(K: number, M: number, clues: Clue[], limit = 2, onSolution?: (s: Solution) => void): number {
  const P = permsOf(K);
  const weight = new Array(M).fill(0);
  for (const cl of clues) for (const c of clueCats(cl)) weight[c]++;
  const order = Array.from({ length: M - 1 }, (_, i) => i + 1).sort((a, b) => weight[b] - weight[a] || a - b);
  const pos = new Array(M).fill(0);
  order.forEach((c, i) => (pos[c] = i + 1));
  const byLevel: Clue[][] = Array.from({ length: M }, () => []);
  for (const cl of clues) byLevel[Math.max(...clueCats(cl).map((c) => pos[c]))].push(cl);
  const id = Array.from({ length: K }, (_, i) => i);
  const sol: Solution = new Array(M);
  const inv: number[][] = new Array(M);
  sol[0] = id; inv[0] = id;
  let count = 0;
  const rec = (lvl: number) => {
    if (count >= limit) return;
    if (lvl === M) { count++; onSolution?.(sol.map((r) => r.slice())); return; }
    const c = order[lvl - 1];
    const clv = byLevel[lvl];
    for (const p of P) {
      sol[c] = p;
      const iv = inv[c] ?? (inv[c] = new Array(K));
      for (let e = 0; e < K; e++) iv[p[e]] = e;
      let ok = true;
      for (let i = 0; i < clv.length; i++) if (!holds(clv[i], sol, inv)) { ok = false; break; }
      if (ok) rec(lvl + 1);
      if (count >= limit) return;
    }
  };
  for (const cl of byLevel[0]) if (!holds(cl, sol, inv)) return 0;
  rec(1);
  return count;
}

export function answerOf(sol: Solution, q: Question): number {
  const e = sol[q.a.c].indexOf(q.a.v);
  return sol[q.target][e];
}

/** Values of the question's target that remain possible under `clues`. */
export function possibleAnswers(K: number, M: number, clues: Clue[], q: Question): number[] {
  const out: number[] = [];
  for (let v = 0; v < K; v++) {
    const forced: Clue = { t: 'same', a: q.a, b: { c: q.target, v } };
    if (countSolutions(K, M, [...clues, forced], 1) > 0) out.push(v);
  }
  return out;
}

const phrase = (cats: Category[], r: Ref) => {
  const v = cats[r.c].values[r.v];
  if (cats[r.c].phrase) return cats[r.c].phrase!.replace('{v}', v);
  switch (cats[r.c].key) {
    case 'scholar': return v;
    case 'wing': return `the scholar of the ${v} wing`;
    case 'manuscript': return `the keeper of the ${v}`;
    default: return `the scholar of the ${v} century`;
  }
};
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function clueText(cats: Category[], cl: Clue): string {
  const A = cap(phrase(cats, cl.a)), B = phrase(cats, cl.b);
  const cmp = cats[ORD].cmp;
  if (cmp && (cl.t === 'before' || cl.t === 'immediately' || cl.t === 'adjacent')) {
    if (cl.t === 'before') return `${A} ${cmp.earlier} ${B}.`;
    if (cl.t === 'immediately') return `${A} ${cmp.immediately} ${B}.`;
    return `${A} and ${B} ${cmp.adjacent}.`;
  }
  switch (cl.t) {
    case 'same': return `${A} is ${B}.`;
    case 'diff': return `${A} is not ${B}.`;
    case 'before': return `${A} studies an earlier century than ${B}.`;
    case 'immediately': return `${A} studies the century immediately before ${B}’s.`;
    case 'adjacent': return `${A} and ${B} study adjacent centuries.`;
    case 'either': return `${A} is either ${B} or ${phrase(cats, cl.c)} — but not both.`;
  }
}

export function clueCatalog(cats: Category[], cl: Clue): string {
  return 'Concerns: ' + clueCats(cl).sort().map((c) => cats[c].name).join(' · ');
}

export function questionText(cats: Category[], q: Question): string {
  const p = phrase(cats, q.a);
  if (cats[q.target].ask) return cats[q.target].ask!.replace('{p}', p);
  switch (cats[q.target].key) {
    case 'scholar': return `Who is ${p}?`;
    case 'wing': return `In which wing does ${p} work?`;
    case 'manuscript': return `Which manuscript does ${p} keep?`;
    default: return `Which century does ${p} study?`;
  }
}

export interface Puzzle { K: number; M: number; cats: Category[]; solution: Solution; clues: Clue[]; questions: Question[]; hands: number[][] }

export function generatePuzzle(rand: () => number, K: number, players: number, nQuestions: number, custom?: Category[]): Puzzle {
  const M = 4;
  const cats = custom ? custom.map((c) => ({ ...c, values: c.values.slice(0, K) })) : categories(K);
  const int = (n: number) => Math.floor(rand() * n);
  const shuffle = <T,>(a: T[]) => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = int(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  const P = permsOf(K);
  const solution: Solution = [P[0], P[int(P.length)], P[int(P.length)], P[int(P.length)]];
  const inv = solution.map((row) => { const iv = new Array(K); row.forEach((v, e) => (iv[v] = e)); return iv; });
  const valAt = (c: number, e: number): Ref => ({ c, v: solution[c][e] });

  // Candidate pool of TRUE clues, weighted toward indirect ones.
  const pool: { cl: Clue; w: number }[] = [];
  for (let c1 = 0; c1 < M; c1++) for (let c2 = c1 + 1; c2 < M; c2++) for (let e1 = 0; e1 < K; e1++) for (let e2 = 0; e2 < K; e2++) {
    const a = valAt(c1, e1), b = valAt(c2, e2);
    pool.push(e1 === e2 ? { cl: { t: 'same', a, b }, w: 1.6 } : { cl: { t: 'diff', a, b }, w: 0.8 });
  }
  const nonOrd = [0, 1, 2];
  for (const c1 of nonOrd) for (const c2 of nonOrd) for (let e1 = 0; e1 < K; e1++) for (let e2 = 0; e2 < K; e2++) {
    if (e1 === e2 || (c1 === c2 && e1 > e2) || c1 > c2) continue;
    const a = valAt(c1, e1), b = valAt(c2, e2);
    const ca = solution[ORD][e1], cb = solution[ORD][e2];
    pool.push({ cl: ca < cb ? { t: 'before', a, b } : { t: 'before', a: b, b: a }, w: 1.6 });
    if (Math.abs(ca - cb) === 1) {
      pool.push({ cl: { t: 'adjacent', a, b }, w: 1.2 });
      pool.push({ cl: ca < cb ? { t: 'immediately', a, b } : { t: 'immediately', a: b, b: a }, w: 1.4 });
    }
  }
  for (let k = 0; k < K * 10; k++) {
    const e = int(K), c1 = nonOrd[int(3)];
    const others = [0, 1, 2, 3].filter((c) => c !== c1);
    const cb = others[int(others.length)], cc = others[int(others.length)];
    const e2 = (e + 1 + int(K - 1)) % K;
    const b = valAt(cb, e), c = valAt(cc, e2);
    if (cb === cc && b.v === c.v) continue;
    pool.push({ cl: rand() < 0.5 ? { t: 'either', a: valAt(c1, e), b, c } : { t: 'either', a: valAt(c1, e), b: c, c: b }, w: 1.5 });
  }
  const keyed = pool.map((p) => ({ cl: p.cl, k: Math.pow(rand(), 1 / p.w) })).sort((x, y) => y.k - x.k).map((p) => p.cl);

  const clues: Clue[] = [];
  for (const cl of keyed) {
    clues.push(cl);
    if (clues.length >= 6 && countSolutions(K, M, clues, 2) === 1) break;
  }
  // Prune only part of the redundancy: a fully minimal set makes every clue indispensable,
  // so no partial coalition learns anything; leaving some overlap lets partial cooperation pay.
  let pruned = 0;
  const maxPrune = Math.floor(clues.length / 3);
  for (const cl of shuffle(clues.slice())) {
    if (pruned >= maxPrune) break;
    const without = clues.filter((x) => x !== cl);
    if (countSolutions(K, M, without, 2) === 1) { clues.splice(clues.indexOf(cl), 1); pruned++; }
  }
  // Add a few redundant true clues so information overlaps between players.
  const target = Math.max(clues.length, Math.min(clues.length + Math.ceil(players / 2), 2 * players));
  for (const cl of keyed) { if (clues.length >= target) break; if (!clues.includes(cl)) clues.push(cl); }

  // Questions: varied (source category, target category) pairs, none stated verbatim by a 'same' clue.
  const direct = (q: Question) => clues.some((cl) => cl.t === 'same' &&
    ((cl.a.c === q.a.c && cl.a.v === q.a.v && cl.b.c === q.target) || (cl.b.c === q.a.c && cl.b.v === q.a.v && cl.a.c === q.target)));
  const qs: Question[] = [];
  const pairs = shuffle(Array.from({ length: M * M }, (_, i) => [Math.floor(i / M), i % M]).filter(([a, b]) => a !== b));
  for (let pass = 0; pass < 3 && qs.length < nQuestions; pass++) {
    for (const [c1, c2] of pairs) {
      if (qs.length >= nQuestions) break;
      const q: Question = { id: `Q${qs.length + 1}`, a: { c: c1, v: int(K) }, target: c2 };
      if (qs.some((x) => x.a.c === q.a.c && x.a.v === q.a.v && x.target === q.target)) continue;
      if (pass < 2 && direct(q)) continue;
      if (pass === 0 && qs.some((x) => x.a.c === c1 && x.target === c2)) continue;
      qs.push(q);
    }
  }

  // Distribute clues: nobody should be able to answer more than one question alone.
  let best: { hands: number[][]; score: number } | null = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const order = shuffle(clues.map((_, i) => i));
    const hands: number[][] = Array.from({ length: players }, () => []);
    order.forEach((ci, i) => hands[i % players].push(ci));
    for (const h of hands) if (h.length < 2) h.push(order[int(order.length)]);
    let score = 0;
    for (const h of hands) {
      const sub = h.map((i) => clues[i]);
      const solo = qs.filter((q) => possibleAnswers(K, M, sub, q).length === 1).length;
      score += Math.max(0, solo - 1) * 10 + solo;
    }
    if (!best || score < best.score) best = { hands, score };
    if (score <= players) break;
  }
  return { K, M, cats, solution, clues, questions: qs, hands: best!.hands };
}

export function inverse(sol: Solution) { return sol.map((row) => { const iv = new Array(row.length); row.forEach((v, e) => (iv[v] = e)); return iv; }); }
