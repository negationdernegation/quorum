// GAME II — THE SOVEREIGN AUCTION
//
// One asset per lot. Every asset has 10 shares, a sector and one property. At the end each
// asset is worth (base + guild bonuses) × its sector's hidden fundamental × the council's
// decree. Each player privately knows one sector's fundamental at the start; LENS assets
// reveal more; records can be disclosed or sold by contract. Highest total wealth wins.
//
// Interlocks that make "the most expensive asset is not the most valuable" true:
//  • SEAT assets decide the two council votes — the yield charter mid-game and the final
//    decree (one sector ×2, one ×½). Votes are weighted by shares, so a minority stake in a
//    seat can be the swing.
//  • GUILD assets raise the base of every other asset in their sector — a positive
//    externality that makes co-financing rational.
//  • TOLL assets skim 15% of every later winning bid in their sector.
//  • MANDATE assets let their controller choose the next lot's auction format.
//  • Prices are paid to the Treasury (destroyed), so cash is only worth what it can buy.
import type { Ctx } from '../engine/core';
import { activePlayers } from '../engine/core';
import { addResource, bal, burn, mint, move } from '../engine/ledger';
import { GameModule, MatchState, PlayerId, RuleError } from '../engine/types';
import { hasInsight, startWith } from './kit';

export type Sector = 'exchange' | 'archive' | 'forum' | 'foundry';
export const SECTORS: Record<Sector, { name: string; glyph: string }> = {
  exchange: { name: 'Exchange', glyph: '◇' }, archive: { name: 'Archive', glyph: '▢' },
  forum: { name: 'Forum', glyph: '△' }, foundry: { name: 'Foundry', glyph: '○' },
};
const SECTOR_KEYS = Object.keys(SECTORS) as Sector[];
type Format = 'english' | 'sealed' | 'vickrey';
export const FORMATS: Record<Format, string> = { english: 'Open ascending', sealed: 'Sealed first-price', vickrey: 'Sealed second-price' };
type Ability =
  | { kind: 'yield'; k: number } | { kind: 'seat'; k: number } | { kind: 'lens' }
  | { kind: 'guild'; k: number } | { kind: 'toll'; pct: number } | { kind: 'mandate' } | { kind: 'none' };
export interface Asset { id: string; name: string; sector: Sector; base: number; ability: Ability; lot: number }
interface Bid { player: PlayerId; amount: number; at: number }
interface Lot { n: number; asset: string; format: Format; result?: { winner: PlayerId | null; price: number; bids: Bid[]; forfeits: { player: PlayerId; fine: number }[]; tolls: Record<PlayerId, number> } }
interface Council { n: 1 | 2; afterLot: number; votes: Record<PlayerId, { a: Sector; b?: Sector }>; result?: { a: Sector | null; b: Sector | null; tally: Record<string, number>; weights: Record<PlayerId, number> } }
interface G {
  fundamentals: Record<Sector, number>;
  assets: Asset[]; lots: Lot[]; lot: number;
  high: Bid | null; history: Bid[];
  sealed: Record<PlayerId, Bid & { locked: boolean }>;
  councils: Council[]; charter: Sector | null; elevate: Sector | null; diminish: Sector | null;
  incomeLog: { round: number; paid: Record<PlayerId, number> }[];
}
const g = (s: MatchState) => s.game as G;
const HOLD = 'x:hold';
const shareKey = (a: string) => `a:${a}`;

const NAMES_A = ['Cobalt', 'Ivory', 'Meridian', 'Obsidian', 'Gilded', 'Vesper', 'Lantern', 'Granite', 'Sable', 'Halcyon', 'Argent', 'Umber', 'Cinder', 'Aurora', 'Basalt', 'Lumen'];
const NAMES_B: Record<Sector, string[]> = {
  exchange: ['Bourse', 'Counting House', 'Bank', 'Mint', 'Ledger Hall'],
  archive: ['Library', 'Scriptorium', 'Register', 'Index', 'Vault'],
  forum: ['Senate', 'Rostrum', 'Tribunal', 'Assembly', 'Chancery'],
  foundry: ['Forge', 'Works', 'Kiln', 'Mill', 'Arsenal'],
};

function genAssets(ctx: Ctx, n: number): Asset[] {
  const L = Math.max(8, Math.min(14, n + 5));
  const r = (lo: number, hi: number) => lo + ctx.int(hi - lo + 1);
  const abil: Ability[] = [
    { kind: 'lens' }, { kind: 'guild', k: 8 }, { kind: 'toll', pct: 15 }, { kind: 'mandate' },
    { kind: 'seat', k: 3 }, { kind: 'seat', k: 2 }, { kind: 'seat', k: 2 },
  ];
  while (abil.length < L) abil.push(abil.length % 2 ? { kind: 'yield', k: r(3, 6) } : abil.length % 3 ? { kind: 'none' } : { kind: 'yield', k: r(3, 6) });
  const sectors = ctx.shuffle(Array.from({ length: L }, (_, i) => SECTOR_KEYS[i % 4]));
  const order = ctx.shuffle(abil);
  // Keep the mandate away from the final lot and at least one seat before the first council.
  const mi = order.findIndex((a) => a.kind === 'mandate');
  if (mi >= L - 2) [order[mi], order[1]] = [order[1], order[mi]];
  const council1 = Math.ceil(L * 0.45);
  if (!order.slice(0, council1).some((a) => a.kind === 'seat')) {
    const si = order.findIndex((a) => a.kind === 'seat');
    [order[si], order[0]] = [order[0], order[si]];
  }
  const usedNames = new Set<string>();
  return order.map((ability, i) => {
    const sector = sectors[i];
    let name = '';
    do name = `The ${NAMES_A[ctx.int(NAMES_A.length)]} ${NAMES_B[sector][ctx.int(5)]}`; while (usedNames.has(name));
    usedNames.add(name);
    const base = ability.kind === 'none' ? r(26, 40) : ability.kind === 'yield' ? r(10, 18) : ability.kind === 'seat' ? r(8, 16)
      : ability.kind === 'guild' ? r(12, 18) : ability.kind === 'toll' ? r(10, 16) : r(8, 12);
    return { id: `A${i + 1}`, name, sector, base, ability, lot: i + 1 };
  });
}

/** Splits `amount` by share counts; the remainder goes to the largest holder (seat order breaks ties). */
function split(s: MatchState, assetId: string, amount: number): Record<PlayerId, number> {
  const holders = s.players.map((p) => ({ p: p.id, sh: bal(s.ledger, `p:${p.id}`, shareKey(assetId)) })).filter((h) => h.sh > 0);
  const total = holders.reduce((a, h) => a + h.sh, 0);
  const out: Record<PlayerId, number> = {};
  if (!total || amount <= 0) return out;
  let given = 0;
  for (const h of holders) { out[h.p] = Math.floor((amount * h.sh) / total); given += out[h.p]; }
  const top = holders.slice().sort((a, b) => b.sh - a.sh)[0];
  out[top.p] += amount - given;
  return out;
}

function owned(s: MatchState, a: Asset) { return (s.ledger.supply[shareKey(a.id)] ?? 0) > 0; }

export function bookValue(s: MatchState, a: Asset): number {
  const G = g(s);
  const guild = G.assets.filter((x) => x.id !== a.id && x.sector === a.sector && x.ability.kind === 'guild' && owned(s, x))
    .reduce((t, x) => t + (x.ability as any).k, 0);
  return a.base + guild;
}

export function trueValue(s: MatchState, a: Asset): number {
  const G = g(s);
  const D = G.elevate === a.sector ? 200 : G.diminish === a.sector ? 50 : 100;
  return Math.floor((bookValue(s, a) * G.fundamentals[a.sector] * D) / 1000);
}

function holdingsValue(s: MatchState, pid: PlayerId, valueFn: (a: Asset) => number) {
  return g(s).assets.reduce((t, a) => t + Math.floor((valueFn(a) * bal(s.ledger, `p:${pid}`, shareKey(a.id))) / 10), 0);
}

function weights(s: MatchState): Record<PlayerId, number> {
  const w: Record<PlayerId, number> = {};
  for (const a of g(s).assets) if (a.ability.kind === 'seat')
    for (const p of s.players) { const sh = bal(s.ledger, `p:${p.id}`, shareKey(a.id)); if (sh) w[p.id] = (w[p.id] ?? 0) + a.ability.k * sh; }
  return w; // in tenths of a vote
}

function controller(s: MatchState, assetId: string): PlayerId | null {
  const hs = s.players.map((p) => ({ p: p.id, sh: bal(s.ledger, `p:${p.id}`, shareKey(assetId)) })).filter((h) => h.sh > 0).sort((a, b) => b.sh - a.sh);
  return hs.length ? hs[0].p : null;
}

function curLot(s: MatchState) { const G = g(s); return G.lots[G.lot - 1]; }
function assetOf(s: MatchState, id: string) { return g(s).assets.find((a) => a.id === id)!; }

function startLot(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.lot += 1; G.high = null; G.history = []; G.sealed = {};
  const lot = curLot(s), a = assetOf(s, lot.asset);
  ctx.setPhase('negotiate', `Lot ${lot.n} — ${a.name}: Negotiation`, s.config.negotiateSec, {
    round: lot.n, hint: 'Arrange financing, syndicates or information deals before the bidding opens.',
  });
}

function openAuction(ctx: Ctx) {
  const s = ctx.state, lot = curLot(s), a = assetOf(s, lot.asset);
  const english = lot.format === 'english';
  ctx.setPhase('auction', `Lot ${lot.n} — ${a.name}: ${FORMATS[lot.format]}`, english ? s.config.auctionSec : s.config.sealedSec, {
    round: lot.n, readyAdvance: english,
    hint: english ? 'Bid openly. A late bid extends the clock. Mark ready when you are done bidding; any new bid reopens it for everyone else.' : 'Submit a sealed bid (0 to pass). Bids above your balance at the close are void and fined 10%.',
  });
}

function payPrice(ctx: Ctx, winner: PlayerId, price: number, fromAcct: string, lot: Lot): Record<PlayerId, number> {
  const s = ctx.state, a = assetOf(s, lot.asset);
  const tolls: Record<PlayerId, number> = {};
  let left = price;
  for (const t of g(s).assets) {
    if (t.id === a.id || t.ability.kind !== 'toll' || t.sector !== a.sector || !owned(s, t)) continue;
    const cut = Math.floor((price * t.ability.pct) / 100);
    if (cut <= 0 || cut > left) continue;
    for (const [p, n] of Object.entries(split(s, t.id, cut))) if (n > 0) { move(s.ledger, fromAcct, `p:${p}`, 'cr', n); tolls[p] = (tolls[p] ?? 0) + n; }
    left -= cut;
  }
  if (left > 0) burn(s.ledger, fromAcct, 'cr', left);
  return tolls;
}

function settle(ctx: Ctx) {
  const s = ctx.state, G = g(s), lot = curLot(s), a = assetOf(s, lot.asset);
  let winner: PlayerId | null = null, price = 0;
  const forfeits: { player: PlayerId; fine: number }[] = [];
  let tolls: Record<PlayerId, number> = {};
  let bids: Bid[];
  if (lot.format === 'english') {
    bids = G.history.slice();
    if (G.high) {
      winner = G.high.player; price = G.high.amount;
      tolls = payPrice(ctx, winner, price, HOLD, lot);
    }
  } else {
    bids = Object.values(G.sealed).filter((b) => b.amount > 0).map(({ player, amount, at }) => ({ player, amount, at }))
      .sort((x, y) => y.amount - x.amount || x.at - y.at);
    for (let i = 0; i < bids.length; i++) {
      const b = bids[i];
      const p = lot.format === 'sealed' ? b.amount : Math.max(1, bids[i + 1]?.amount ?? 1);
      if (bal(s.ledger, `p:${b.player}`, 'cr') >= p) {
        winner = b.player; price = p;
        tolls = payPrice(ctx, winner, price, `p:${winner}`, lot);
        break;
      }
      const fine = Math.min(bal(s.ledger, `p:${b.player}`, 'cr'), Math.ceil(b.amount / 10));
      if (fine > 0) burn(s.ledger, `p:${b.player}`, 'cr', fine);
      forfeits.push({ player: b.player, fine });
      ctx.log(`${ctx.name(b.player)}’s sealed bid of ${b.amount} exceeded their balance at the close — void, fined ${fine}.`, 'public', 'auction');
    }
  }
  lot.result = { winner, price, bids, forfeits, tolls };
  if (winner) {
    mint(s.ledger, `p:${winner}`, shareKey(a.id), 10);
    ctx.log(`${a.name} sold to ${ctx.name(winner)} for ${price}.${Object.keys(tolls).length ? ` Tolls paid: ${Object.entries(tolls).map(([p, n]) => `${ctx.name(p)} ${n}`).join(', ')}.` : ''}`, 'public', 'auction', { lot: lot.n });
    if (a.ability.kind === 'lens') {
      const known = new Set(s.evidence.filter((r) => r.kind === 'fundamental' && r.holders.includes(winner!)).map((r) => (r.data as any).sector));
      const unknown = SECTOR_KEYS.filter((k) => !known.has(k));
      if (unknown.length) {
        const sec = unknown[ctx.int(unknown.length)];
        fundamentalRecord(ctx, sec, winner);
        ctx.log(`${ctx.name(winner)}’s lens revealed one sector fundamental to them.`, 'public', 'auction');
      }
    }
  } else ctx.log(`${a.name} drew no valid bid and is retired to the Treasury.`, 'public', 'auction', { lot: lot.n });
  ctx.emit(`lot_settle:${lot.n}`);
  // Income for the round.
  const paid: Record<PlayerId, number> = {};
  for (const x of G.assets) {
    if (x.ability.kind !== 'yield' || !owned(s, x)) continue;
    const k = x.ability.k * (G.charter === x.sector ? 2 : 1);
    for (const [p, n] of Object.entries(split(s, x.id, k))) if (n > 0) { mint(s.ledger, `p:${p}`, 'cr', n); paid[p] = (paid[p] ?? 0) + n; }
  }
  G.incomeLog.push({ round: lot.n, paid });
  if (Object.keys(paid).length) ctx.log(`Income paid: ${Object.entries(paid).map(([p, n]) => `${ctx.name(p)} +${n}`).join(', ')}.`, 'public', 'income');
  ctx.emit(`round_end:${lot.n}`);
}

function fundamentalRecord(ctx: Ctx, sec: Sector, holder: PlayerId) {
  const F = g(ctx.state).fundamentals[sec];
  return ctx.record({
    kind: 'fundamental', title: `Sector fundamental — ${SECTORS[sec].name}`, catalog: `Fundamental · ${SECTORS[sec].name}`,
    body: `The ${SECTORS[sec].name} sector's fundamental multiplier is ×${(F / 10).toFixed(1)}.`,
    data: { sector: sec, value: F }, originalHolder: holder, holders: [holder], catalogPublic: true,
  });
}

function councilFor(s: MatchState, lotN: number) { return g(s).councils.find((c) => c.afterLot === lotN && !c.result); }

function resolveCouncil(ctx: Ctx, c: Council) {
  const s = ctx.state, G = g(s), w = weights(s);
  const tally = (key: 'a' | 'b') => {
    const t: Record<string, number> = {};
    for (const [p, v] of Object.entries(c.votes)) { const sec = v[key]; if (sec && w[p]) t[sec] = (t[sec] ?? 0) + w[p]; }
    const top = Math.max(0, ...Object.values(t));
    const leaders = Object.keys(t).filter((k) => t[k] === top);
    return { t, win: top > 0 && leaders.length === 1 ? (leaders[0] as Sector) : null };
  };
  const A = tally('a'), B = c.n === 2 ? tally('b') : { t: {}, win: null };
  const merged: Record<string, number> = {};
  for (const [k, v] of Object.entries(A.t)) merged[`a:${k}`] = v;
  for (const [k, v] of Object.entries(B.t)) merged[`b:${k}`] = v;
  c.result = { a: A.win, b: B.win, tally: merged, weights: w };
  if (c.n === 1) {
    G.charter = A.win;
    ctx.log(A.win ? `Council I grants the yield charter to ${SECTORS[A.win].name}: its yields double for the rest of the match.` : 'Council I is deadlocked — no charter is granted.', 'public', 'council');
  } else {
    G.elevate = A.win; G.diminish = B.win && B.win !== A.win ? B.win : null;
    ctx.log(`Council II decrees: ${G.elevate ? `${SECTORS[G.elevate].name} elevated ×2` : 'no elevation'}; ${G.diminish ? `${SECTORS[G.diminish].name} diminished ×½` : 'no diminution'}.`, 'public', 'council');
  }
  ctx.emit(`council:${c.n}`);
}

export const auction: GameModule = {
  id: 'auction',
  title: 'The Sovereign Auction',
  chamber: 'The Circular Exchange',
  tagline: 'Price is what you pay. Value is what the council decides — and you can buy the council.',
  minPlayers: 3, maxPlayers: 12, duration: '20–40 min',
  skills: ['Economic reasoning', 'Valuation', 'Negotiation'],
  rulesShort: [
    'One asset is auctioned per lot. Every asset has 10 shares, a sector and one property: Yield, Seat, Lens, Guild, Toll, Mandate, or none.',
    'Formats vary: open ascending, sealed first-price, or sealed second-price. Prices go to the Treasury.',
    'At the end, each asset is worth (base + guild bonuses) × its sector’s hidden fundamental × the council’s decree. Your score is your credits plus the value of your shares.',
    'Each player starts knowing one sector’s fundamental. Seats vote in two councils: a mid-game yield charter, and the final decree (one sector ×2, one ×½).',
    'Shares, credits and records can be traded through contracts at any time. Highest total wealth wins.',
  ],
  defaultConfig: { startCredits: 100, negotiateSec: 75, auctionSec: 40, softCloseSec: 10, sealedSec: 35, councilSec: 60, timeScale: 1, allowDirectTransfer: true },
  configFields: [
    { key: 'startCredits', label: 'Starting credits', type: 'number', min: 50, max: 300, step: 10 },
    { key: 'negotiateSec', label: 'Negotiation (s)', type: 'number', min: 20, max: 300, step: 5 },
    { key: 'auctionSec', label: 'Open auction (s)', type: 'number', min: 15, max: 120, step: 5 },
    { key: 'sealedSec', label: 'Sealed bidding (s)', type: 'number', min: 15, max: 120, step: 5 },
  ],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state, n = s.players.length;
    const assets = genAssets(ctx, n);
    for (const a of assets) addResource(s.ledger, { key: shareKey(a.id), label: `${a.id} shares`, kind: 'share', visibility: 'public', transferable: true });
    const fv = ctx.shuffle([5, 10, 15, 20]);
    const fundamentals = Object.fromEntries(SECTOR_KEYS.map((k, i) => [k, fv[i]])) as Record<Sector, number>;
    const formats: Format[] = assets.map((_, i) => (i === 0 ? 'english' : (['english', 'sealed', 'vickrey'] as Format[])[ctx.int(3)]));
    const L = assets.length;
    s.game = {
      fundamentals, assets, lot: 0, high: null, history: [], sealed: {},
      lots: assets.map((a, i) => ({ n: i + 1, asset: a.id, format: formats[i] })),
      councils: [{ n: 1, afterLot: Math.ceil(L * 0.45), votes: {} }, { n: 2, afterLot: L, votes: {} }],
      charter: null, elevate: null, diminish: null, incomeLog: [],
    } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
    const order = ctx.shuffle(s.players.map((p) => p.id));
    const secOrder = ctx.shuffle(SECTOR_KEYS);
    order.forEach((p, i) => { fundamentalRecord(ctx, secOrder[i % 4], p); if (hasInsight(s, p)) fundamentalRecord(ctx, secOrder[(i + 1) % 4], p); });
    ctx.log(`${L} lots will be offered. Council I sits after lot ${Math.ceil(L * 0.45)}; Council II after the final lot.`, 'public', 'setup');
    startLot(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s), k = s.phase.key;
    if (k === 'negotiate') openAuction(ctx);
    else if (k === 'auction') {
      settle(ctx);
      const c = councilFor(s, G.lot);
      if (c) {
        ctx.setPhase('council', c.n === 1 ? 'Council I — The Yield Charter' : 'Council II — The Final Decree', s.config.councilSec, {
          round: G.lot, readyAdvance: false, hint: c.n === 1 ? 'Seat holders vote for the sector whose yields double.' : 'Seat holders vote one sector to elevate (×2) and one to diminish (×½).',
        });
        if (Object.keys(weights(s)).length === 0) { s.phase.endsAt = s.now; }
      } else if (G.lot >= G.lots.length) ctx.finish();
      else startLot(ctx);
    } else if (k === 'council') {
      const c = councilFor(s, G.lot)!;
      resolveCouncil(ctx, c);
      if (G.lot >= G.lots.length) ctx.finish(); else startLot(ctx);
    }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s), lot = curLot(s);
    if (a?.type === 'bid') {
      if (s.phase.key !== 'auction') throw new RuleError('Bidding is closed.');
      const amount = Number(a.amount);
      if (!Number.isSafeInteger(amount) || amount < 0) throw new RuleError('Bids are whole numbers.');
      if (lot.format === 'english') {
        const min = G.high ? G.high.amount + Math.max(1, Math.ceil(G.high.amount * 0.05)) : 1;
        if (amount < min) throw new RuleError(`The minimum bid is ${min}.`);
        const own = G.high?.player === by ? G.high.amount : 0;
        if (amount > bal(s.ledger, `p:${by}`, 'cr') + own) throw new RuleError('You cannot bid more than your credits.');
        if (G.high && G.high.player !== by) move(s.ledger, HOLD, `p:${G.high.player}`, 'cr', G.high.amount);
        move(s.ledger, `p:${by}`, HOLD, 'cr', amount - own);
        G.high = { player: by, amount, at: s.now };
        G.history.push(G.high);
        s.phase.ready = [by]; // a new bid reopens the decision for everyone else
        const soft = Math.round(Number(s.config.softCloseSec) * Number(s.config.timeScale ?? 1) * 1000);
        if (s.phase.endsAt != null && s.phase.endsAt - s.now < soft) s.phase.endsAt = s.now + soft;
        ctx.log(`${ctx.name(by)} bids ${amount}.`, 'public', 'bid', undefined, [by]);
      } else {
        if (G.sealed[by]?.locked) throw new RuleError('Your sealed bid is locked.');
        if (amount > bal(s.ledger, `p:${by}`, 'cr')) throw new RuleError('You cannot bid more than your current credits.');
        G.sealed[by] = { player: by, amount, at: s.now, locked: !!a.lock };
      }
      return;
    }
    if (a?.type === 'mandate') {
      if (s.phase.key !== 'negotiate') throw new RuleError('A mandate is exercised during negotiation.');
      const ctrl = G.assets.filter((x) => x.ability.kind === 'mandate' && controller(s, x.id) === by);
      if (!ctrl.length) throw new RuleError('You do not control a mandate asset.');
      if (!(a.format in FORMATS)) throw new RuleError('Unknown format.');
      lot.format = a.format;
      ctx.log(`${ctx.name(by)} exercises the mandate: lot ${lot.n} will be ${FORMATS[lot.format as Format]}.`, 'public', 'mandate');
      return;
    }
    if (a?.type === 'vote') {
      if (s.phase.key !== 'council') throw new RuleError('The council is not in session.');
      const c = councilFor(s, G.lot)!;
      if (!weights(s)[by]) throw new RuleError('You hold no seat shares.');
      if (!SECTOR_KEYS.includes(a.a)) throw new RuleError('Choose a sector.');
      if (c.n === 2 && (!SECTOR_KEYS.includes(a.b) || a.b === a.a)) throw new RuleError('Choose two different sectors.');
      c.votes[by] = { a: a.a, b: c.n === 2 ? a.b : undefined };
      return;
    }
    throw new RuleError('Unknown action.');
  },
  phaseComplete(s) {
    const G = g(s);
    if (s.phase.key === 'auction' && curLot(s).format !== 'english') return activePlayers(s).every((p) => G.sealed[p]?.locked);
    if (s.phase.key === 'council') {
      const c = councilFor(s, G.lot); const w = weights(s);
      return !!c && Object.keys(w).filter((p) => activePlayers(s).includes(p)).every((p) => c.votes[p]);
    }
    return false;
  },
  view(s, viewer, reveal) {
    const G = g(s);
    const known: Partial<Record<Sector, number>> = {};
    for (const r of s.evidence) if (r.kind === 'fundamental' && (reveal || r.public || (viewer && r.holders.includes(viewer)))) known[(r.data as any).sector as Sector] = (r.data as any).value;
    const lot = G.lots[G.lot - 1];
    return {
      sectors: SECTORS, formats: FORMATS, fundamentals: reveal ? G.fundamentals : known,
      assets: G.assets.map((a) => ({ ...a, book: bookValue(s, a), value: reveal ? trueValue(s, a) : undefined, owned: owned(s, a), controller: controller(s, a.id) })),
      lots: G.lots, lot: G.lot, current: lot ? { ...lot, asset: assetOf(s, lot.asset) } : null,
      high: G.high, history: G.history,
      sealedStatus: Object.fromEntries(s.players.map((p) => [p.id, G.sealed[p.id] ? (G.sealed[p.id].locked ? 'locked' : 'bid') : 'none'])),
      mySealed: viewer ? G.sealed[viewer] ?? null : null,
      councils: G.councils.map((c) => ({ n: c.n, afterLot: c.afterLot, result: c.result, voted: Object.keys(c.votes), myVote: viewer ? c.votes[viewer] : undefined, votes: c.result || reveal ? c.votes : undefined })),
      weights: weights(s), charter: G.charter, elevate: G.elevate, diminish: G.diminish,
      book: Object.fromEntries(s.players.map((p) => [p.id, bal(s.ledger, `p:${p.id}`, 'cr') + holdingsValue(s, p.id, (a) => bookValue(s, a))])),
      held: G.high ? { [G.high.player]: G.high.amount } : {},
      incomeLog: G.incomeLog,
    };
  },
  facts: {
    lotWinner: {
      label: 'Winner of lot', type: 'string', args: [{ name: 'lot', type: 'lot' }],
      knownAfter: (a) => `lot_settle:${a.lot}`,
      eval: (s, a) => { const r = g(s).lots[Number(a.lot) - 1]?.result; return r ? r.winner ?? 'none' : undefined; },
    },
    lotPrice: {
      label: 'Price paid for lot', type: 'number', args: [{ name: 'lot', type: 'lot' }],
      knownAfter: (a) => `lot_settle:${a.lot}`,
      eval: (s, a) => g(s).lots[Number(a.lot) - 1]?.result?.price,
    },
    charterVote: {
      label: 'Council I vote of player', type: 'string', args: [{ name: 'player', type: 'player' }],
      knownAfter: () => 'council:1',
      eval: (s, a) => { const c = g(s).councils[0]; return c.result ? c.votes[String(a.player)]?.a ?? 'none' : undefined; },
    },
    elevateVote: {
      label: 'Council II elevate vote of player', type: 'string', args: [{ name: 'player', type: 'player' }],
      knownAfter: () => 'council:2',
      eval: (s, a) => { const c = g(s).councils[1]; return c.result ? c.votes[String(a.player)]?.a ?? 'none' : undefined; },
    },
    diminishVote: {
      label: 'Council II diminish vote of player', type: 'string', args: [{ name: 'player', type: 'player' }],
      knownAfter: () => 'council:2',
      eval: (s, a) => { const c = g(s).councils[1]; return c.result ? c.votes[String(a.player)]?.b ?? 'none' : undefined; },
    },
    charter: { label: 'Chartered sector', type: 'string', args: [], knownAfter: () => 'council:1', eval: (s) => (g(s).councils[0].result ? g(s).charter ?? 'none' : undefined) },
    elevated: { label: 'Elevated sector', type: 'string', args: [], knownAfter: () => 'council:2', eval: (s) => (g(s).councils[1].result ? g(s).elevate ?? 'none' : undefined) },
    diminished: { label: 'Diminished sector', type: 'string', args: [], knownAfter: () => 'council:2', eval: (s) => (g(s).councils[1].result ? g(s).diminish ?? 'none' : undefined) },
  },
  eventCatalog(s) {
    const G = g(s), out: { key: string; label: string }[] = [];
    for (const l of G.lots) {
      if (l.n < G.lot) continue;
      const a = assetOf(s, l.asset);
      if (!s.emitted.includes(`lot_settle:${l.n}`)) out.push({ key: `lot_settle:${l.n}`, label: `Lot ${l.n} settles (${a.name})` });
      if (!s.emitted.includes(`round_end:${l.n}`)) out.push({ key: `round_end:${l.n}`, label: `After lot ${l.n} income` });
      for (const c of G.councils) if (c.afterLot === l.n && !s.emitted.includes(`council:${c.n}`)) out.push({ key: `council:${c.n}`, label: `Council ${c.n === 1 ? 'I' : 'II'} resolves` });
    }
    return out;
  },
  scoresPublic: false,
  scores(s) {
    return Object.fromEntries(s.players.map((p) => [p.id, bal(s.ledger, `p:${p.id}`, 'cr') + holdingsValue(s, p.id, (a) => trueValue(s, a))]));
  },
  finalize(s) {
    const scores = auction.scores(s);
    const sorted = s.players.map((p) => ({ player: p.id, score: scores[p.id] })).sort((a, b) => b.score - a.score);
    const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => o.score > r.score).length }));
    const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
    const name = (p: string) => s.players.find((x) => x.id === p)!.name;
    return { scores, ranking, winners, summary: `${winners.map(name).join(' and ')} ${winners.length > 1 ? 'share' : 'takes'} the Exchange with total wealth ${ranking[0].score}.` };
  },
  highlights(s) {
    const G = g(s), name = (p: string) => s.players.find((x) => x.id === p)?.name ?? p;
    const out: string[] = [];
    const ratio = G.assets.filter((a) => G.lots[a.lot - 1].result?.winner).map((a) => ({ a, price: G.lots[a.lot - 1].result!.price, v: trueValue(s, a) }));
    const best = ratio.slice().sort((x, y) => y.v - y.price - (x.v - x.price))[0];
    const worst = ratio.slice().sort((x, y) => x.v - x.price - (y.v - y.price))[0];
    if (best) out.push(`Best purchase: ${best.a.name} bought for ${best.price}, finally worth ${best.v}.`);
    if (worst && worst !== best) out.push(`Costliest purchase: ${worst.a.name} bought for ${worst.price}, finally worth ${worst.v}.`);
    out.push(`Hidden fundamentals: ${SECTOR_KEYS.map((k) => `${SECTORS[k].name} ×${(G.fundamentals[k] / 10).toFixed(1)}`).join(', ')}.`);
    const c2 = G.councils[1].result;
    if (c2) out.push(`The final decree (${G.elevate ? SECTORS[G.elevate].name + ' ×2' : 'none'} / ${G.diminish ? SECTORS[G.diminish].name + ' ×½' : 'none'}) was decided by ${Object.keys(c2.weights).length} seat-holder(s).`);
    const income = G.incomeLog.reduce((m, r) => { for (const [p, n] of Object.entries(r.paid)) m[p] = (m[p] ?? 0) + n; return m; }, {} as Record<string, number>);
    const topInc = Object.entries(income).sort((a, b) => b[1] - a[1])[0];
    if (topInc) out.push(`Most yield income: ${name(topInc[0])} (${topInc[1]}).`);
    return out;
  },
};
