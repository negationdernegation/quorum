// Glicko-2 (Glickman 2012) with a multiplayer adaptation: a match with N players is
// decomposed into N−1 pairwise outcomes per player, each weighted 1/(N−1), so a large
// match moves a rating about as much as one duel. One rating period = one match.
export interface Rating { r: number; rd: number; vol: number; n: number; season: string; wins: number }
export const fresh = (season: string): Rating => ({ r: 1500, rd: 350, vol: 0.06, n: 0, season, wins: 0 });
export const season = (t = Date.now()) => { const d = new Date(t); return `${d.getUTCFullYear()}-S${Math.floor(d.getUTCMonth() / 3) + 1}`; };

const SCALE = 173.7178, TAU = 0.5;
const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muj: number, phij: number) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

export function update(me: Rating, opps: { r: Rating; s: number; w: number }[]): Rating {
  const mu = (me.r - 1500) / SCALE, phi = me.rd / SCALE;
  if (!opps.length) return { ...me, rd: Math.min(350, Math.sqrt(phi * phi + me.vol * me.vol) * SCALE) };
  let vinv = 0, dsum = 0;
  for (const o of opps) {
    const muj = (o.r.r - 1500) / SCALE, phij = o.r.rd / SCALE, e = E(mu, muj, phij), gj = g(phij);
    vinv += o.w * gj * gj * e * (1 - e);
    dsum += o.w * gj * (o.s - e);
  }
  const v = 1 / vinv, delta = v * dsum;
  // Volatility via the Illinois algorithm.
  const a = Math.log(me.vol * me.vol);
  const f = (x: number) => (Math.exp(x) * (delta * delta - phi * phi - v - Math.exp(x))) / (2 * (phi * phi + v + Math.exp(x)) ** 2) - (x - a) / (TAU * TAU);
  let A = a, B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else { let k = 1; while (f(a - k * TAU) < 0) k++; B = a - k * TAU; }
  let fA = f(A), fB = f(B);
  for (let i = 0; i < 100 && Math.abs(B - A) > 1e-6; i++) {
    const C = A + ((A - B) * fA) / (fB - fA), fC = f(C);
    if (fC * fB <= 0) { A = B; fA = fB; } else fA /= 2;
    B = C; fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * dsum;
  return { ...me, r: muNew * SCALE + 1500, rd: Math.max(30, Math.min(350, phiNew * SCALE)), vol, n: me.n + 1 };
}

/** Ranking → new ratings for everyone in the match. */
export function rateMatch(ranking: { id: string; rank: number }[], cur: Record<string, Rating>, seasonNow: string): Record<string, Rating> {
  const N = ranking.length, out: Record<string, Rating> = {};
  for (const p of ranking) {
    let me = cur[p.id];
    // Soft season reset: uncertainty is re-inflated at the first match of a new season.
    if (me.season !== seasonNow) me = { ...me, season: seasonNow, rd: Math.max(me.rd, 200) };
    const opps = ranking.filter((q) => q.id !== p.id).map((q) => ({ r: cur[q.id], s: p.rank < q.rank ? 1 : p.rank === q.rank ? 0.5 : 0, w: 1 / (N - 1) }));
    out[p.id] = { ...update(me, opps), wins: me.wins + (p.rank === 1 ? 1 : 0) };
  }
  return out;
}

export const RANKS = ['Initiate', 'Observer', 'Analyst', 'Strategist', 'Architect', 'Arbiter', 'Sovereign', 'Paradox'];
/** Rank from the conservative estimate r − 2·RD, so a hot streak of three games is not a title. */
export function rankName(x: Rating | undefined) {
  if (!x || x.n < 3) return 'Initiate';
  const c = x.r - 2 * x.rd;
  const cuts = [-Infinity, 1150, 1300, 1450, 1600, 1750, 1900, 2050];
  let i = 0; for (let k = 0; k < cuts.length; k++) if (c >= cuts[k]) i = k;
  return RANKS[i];
}
