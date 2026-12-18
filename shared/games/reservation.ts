// GAME VII — THE LAST RESERVATION
// Three departures. Each has four routes with too few seats for everyone, rising prices, and
// cheaper block fares. Your itinerary (what each route is worth to you) is private. Seats are
// transferable tokens, so whoever holds a seat someone else needs holds leverage. Missing a
// departure costs only points.
import type { Ctx } from '../engine/core';
import { addResource, bal, burn, mint, move } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { allLocked, cr, fail, int, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

const ROUTES = ['A', 'B', 'C', 'D'];
const NAMES: Record<string, string> = { A: 'The Northern Express', B: 'The Coastal Line', C: 'The Mountain Pass', D: 'The Night Ferry' };
interface Trip { n: number; cap: Record<string, number>; base: Record<string, number>; sold: Record<string, number>; values: Record<PlayerId, Record<string, number>> }
interface Order { route: string; qty: number; max: number; locked: boolean }
interface G { trip: number; trips: number; tripsData: Trip[]; orders: Record<PlayerId, Order>; depart: Record<PlayerId, { route: string; locked: boolean }>; results: { n: number; traveled: Record<PlayerId, string | null>; value: Record<PlayerId, number> }[] }
const g = (s: MatchState) => s.game as G;
const seat = (t: number, r: string) => `seat:${t}:${r}`;
const cur = (s: MatchState) => g(s).tripsData[g(s).trip - 1];
const price = (t: Trip, r: string) => t.base[r] + 2 * t.sold[r];

function startTrip(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.trip++; G.orders = {}; G.depart = {};
  const t = cur(s);
  for (const r of ROUTES) addResource(s.ledger, { key: seat(t.n, r), label: `Trip ${t.n} seat ${r}`, kind: 'token', visibility: 'public', transferable: true });
  for (const p of s.players) ctx.record({ kind: 'itinerary', title: `Itinerary — departure ${t.n}`, catalog: `Itinerary · trip ${t.n}`, body: `What each route is worth to you on departure ${t.n}: ${ROUTES.map((r) => `${r} ${t.values[p.id][r]}`).join(' · ')}.`, data: t.values[p.id], originalHolder: p.id, holders: [p.id], catalogPublic: true });
  ctx.setPhase('booking', `Departure ${t.n} — Booking window`, s.config.bookSec, { round: t.n, readyAdvance: false, hint: 'Place a sealed booking order. Blocks of three or more seats cost 20% less per seat.' });
}

function processOrders(ctx: Ctx) {
  const s = ctx.state, G = g(s), t = cur(s), l = s.ledger;
  // Orders are processed seat by seat in a random round-robin, so nobody wins by clicking first.
  const queue = ctx.shuffle(s.players.map((p) => p.id).filter((p) => G.orders[p]?.qty));
  const filled: Record<string, number> = {};
  let progress = true;
  while (progress) {
    progress = false;
    for (const p of queue) {
      const o = G.orders[p];
      if ((filled[p] ?? 0) >= o.qty || t.sold[o.route] >= t.cap[o.route]) continue;
      const unit = Math.ceil(price(t, o.route) * (o.qty >= 3 ? 0.8 : 1));
      if (unit > o.max || bal(l, `p:${p}`, 'cr') < unit) continue;
      burn(l, `p:${p}`, 'cr', unit); mint(l, `p:${p}`, seat(t.n, o.route), 1);
      t.sold[o.route]++; filled[p] = (filled[p] ?? 0) + 1; progress = true;
    }
  }
  ctx.log(`Departure ${t.n} bookings: ${ROUTES.map((r) => `${r} ${t.sold[r]}/${t.cap[r]}`).join(', ')}.`, 'public', 'reveal');
  ctx.emit(`booking_end:${t.n}`);
}

function departure(ctx: Ctx) {
  const s = ctx.state, G = g(s), t = cur(s), l = s.ledger;
  const traveled: Record<PlayerId, string | null> = {}, value: Record<PlayerId, number> = {};
  for (const p of s.players) {
    const want = G.depart[p.id]?.route;
    if (want && want !== 'none' && bal(l, `p:${p.id}`, seat(t.n, want)) > 0) { burn(l, `p:${p.id}`, seat(t.n, want), 1); traveled[p.id] = want; value[p.id] = t.values[p.id][want]; }
    else { traveled[p.id] = null; value[p.id] = -Number(s.config.missPenalty); }
    // Unused seats: refunded at 30% of their base fare.
    for (const r of ROUTES) { const n = bal(l, `p:${p.id}`, seat(t.n, r)); if (n > 0) { burn(l, `p:${p.id}`, seat(t.n, r), n); mint(l, `p:${p.id}`, 'cr', Math.floor(n * t.base[r] * 0.3)); } }
  }
  G.results.push({ n: t.n, traveled, value });
  ctx.log(`Departure ${t.n}: ${s.players.filter((p) => traveled[p.id]).length} of ${s.players.length} travelled.`, 'public', 'reveal');
  ctx.emit(`depart:${t.n}`);
}

export const reservation: GameModule = {
  id: 'reservation', title: 'The Last Reservation', chamber: 'The Departures Hall',
  tagline: 'There are not enough seats. There were never going to be enough seats.',
  minPlayers: 4, maxPlayers: 16, duration: '20–40 min', ideal: 7,
  skills: ['Resource allocation', 'Bargaining', 'Coalition formation'],
  rulesShort: [
    'There are three departures, each with four routes. The routes together have fewer seats than there are players. Each player privately learns what each route is worth to them.',
    'Booking: submit one sealed order (route, quantity, highest price per seat). Orders are filled one seat at a time in a random rotation; each seat sold raises that route’s price by 2. Orders of three or more seats get 20% off.',
    'Exchange: seats are transferable tokens. Sell them, swap them, or bundle them with credits through contracts or direct transfers.',
    'Departure: choose which seat to use. You score that route’s value to you; missing the departure costs 5 points. Unused seats are refunded at 30% of the base fare.',
    'Score: credits plus the value of the journeys you took. Highest wins.',
  ],
  defaultConfig: { trips: 3, startCredits: 50, missPenalty: 5, bookSec: 75, exchangeSec: 120, departSec: 40, timeScale: 1, allowDirectTransfer: true },
  configFields: [{ key: 'trips', label: 'Departures', type: 'number', min: 1, max: 5 }, { key: 'exchangeSec', label: 'Exchange (s)', type: 'number', min: 30, max: 600, step: 15 }],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state, n = s.players.length, trips: Trip[] = [];
    for (let t = 1; t <= s.config.trips; t++) {
      const total = Math.max(ROUTES.length, n - 2);
      const cap: Record<string, number> = Object.fromEntries(ROUTES.map((r) => [r, 1]));
      for (let k = ROUTES.length; k < total; k++) cap[ROUTES[ctx.int(ROUTES.length)]]++;
      const base = Object.fromEntries(ROUTES.map((r) => [r, 4 + ctx.int(7)]));
      // Shared popularity makes preferences collide; personal noise makes them differ.
      const pop = Object.fromEntries(ROUTES.map((r) => [r, ctx.int(9)]));
      const values: Record<string, Record<string, number>> = {};
      for (const p of s.players) values[p.id] = Object.fromEntries(ROUTES.map((r) => [r, Math.max(0, pop[r] + ctx.int(9) + 2)]));
      trips.push({ n: t, cap, base, sold: Object.fromEntries(ROUTES.map((r) => [r, 0])), values });
    }
    s.game = { trip: 0, trips: s.config.trips, tripsData: trips, orders: {}, depart: {}, results: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
    startTrip(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, t = cur(s);
    if (s.phase.key === 'booking') { processOrders(ctx); ctx.setPhase('exchange', `Departure ${t.n} — Exchange`, s.config.exchangeSec, { round: t.n, hint: 'Trade seats and credits. Mark ready when you are done.' }); }
    else if (s.phase.key === 'exchange') ctx.setPhase('depart', `Departure ${t.n} — Boarding`, s.config.departSec, { round: t.n, readyAdvance: false, hint: 'Choose which seat to use.' });
    else if (s.phase.key === 'depart') { departure(ctx); if (g(s).trip >= g(s).trips) ctx.finish(); else startTrip(ctx); }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type === 'order') {
      phaseGuard(s, 'booking');
      if (G.orders[by]?.locked) fail('Your order is locked.');
      if (!ROUTES.includes(a.route)) fail('Choose a route.');
      G.orders[by] = { route: a.route, qty: int(a.qty, 0, 4, 'Quantity'), max: int(a.max, 1, 200, 'Maximum price'), locked: a.lock !== false };
      return;
    }
    if (a?.type === 'board') {
      phaseGuard(s, 'depart');
      if (G.depart[by]?.locked) fail('Already boarded.');
      if (a.route !== 'none' && !ROUTES.includes(a.route)) fail('Choose a route.');
      G.depart[by] = { route: a.route, locked: true };
      return;
    }
    fail('Unknown action.');
  },
  phaseComplete: (s) => (s.phase.key === 'booking' && allLocked(s, g(s).orders)) || (s.phase.key === 'depart' && allLocked(s, g(s).depart)),
  view(s, viewer, reveal) {
    const G = g(s), t = cur(s);
    return { trip: G.trip, routes: ROUTES.map((r) => ({ r, name: NAMES[r], cap: t.cap[r], sold: t.sold[r], price: price(t, r) })), results: G.results, submitted: s.phase.key === 'booking' ? submittedMap(s, G.orders) : s.phase.key === 'depart' ? submittedMap(s, G.depart) : {}, mine: viewer ? t.values[viewer] : undefined, values: reveal ? G.tripsData.map((x) => x.values) : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), t = cur(s);
    const blocks: Board['blocks'] = [
      { t: 'stats', items: [{ label: 'Departure', value: `${t.n} / ${G.trips}` }, { label: 'Seats this departure', value: ROUTES.reduce((a, r) => a + t.cap[r], 0), sub: `for ${s.players.length} travellers` }, ...(viewer ? [{ label: 'Your credits', value: cr(s, viewer), accent: true }] : [])] },
      { t: 'table', title: 'Routes', columns: ['Route', 'Line', 'Seats', 'Sold', 'Next seat', 'Block fare', ...(viewer ? ['Worth to you'] : []), 'Holders'], rows: ROUTES.map((r) => [r, NAMES[r], t.cap[r], t.sold[r], price(t, r), Math.ceil(price(t, r) * 0.8), ...(viewer ? [t.values[viewer][r]] : []), s.players.filter((p) => bal(s.ledger, `p:${p.id}`, seat(t.n, r)) > 0).map((p) => `${p.name}×${bal(s.ledger, `p:${p.id}`, seat(t.n, r))}`).join(', ') || '—']) },
    ];
    if (viewer && !reveal && s.phase.key === 'booking') blocks.push({ t: 'form', id: `o${t.n}`, title: 'Sealed booking order', note: 'Seats are filled one at a time in a random rotation among all orders. Your highest price applies to each seat.', submit: 'Lock order', action: { type: 'order', lock: true }, disabled: !!G.orders[viewer]?.locked,
      fields: [{ name: 'route', label: 'Route', type: 'choice', options: ROUTES.map((r) => ({ value: r, label: r })), default: G.orders[viewer]?.route }, { name: 'qty', label: 'Seats (0–4)', type: 'number', min: 0, max: 4, default: G.orders[viewer]?.qty ?? 1 }, { name: 'max', label: 'Highest price per seat', type: 'number', min: 1, default: G.orders[viewer]?.max ?? 12 }] });
    if (viewer && !reveal && s.phase.key === 'depart') blocks.push({ t: 'form', id: `b${t.n}`, title: 'Boarding', submit: 'Board', action: { type: 'board' }, disabled: !!G.depart[viewer]?.locked,
      fields: [{ name: 'route', label: 'Use your seat on', type: 'choice', options: [...ROUTES.filter((r) => bal(s.ledger, `p:${viewer}`, seat(t.n, r)) > 0).map((r) => ({ value: r, label: `${r} (${t.values[viewer][r]})` })), { value: 'none', label: 'Do not travel' }] }] });
    if (G.results.length) blocks.push({ t: 'table', title: 'Departures record', columns: ['Traveller', ...G.results.map((r) => `Trip ${r.n}`)], rows: s.players.map((p) => [p.name, ...G.results.map((r) => (r.traveled[p.id] ? `${r.traveled[p.id]} (+${r.value[p.id]})` : `missed (${r.value[p.id]})`))]) });
    return { blocks };
  },
  facts: {
    traveled: { label: 'Route taken by player on departure', type: 'string', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => { const r = g(s).results.find((x) => x.n === Number(a.round)); return r ? r.traveled[String(a.player)] ?? 'none' : undefined; } },
    seatsSold: { label: 'Seats sold on route in departure', type: 'number', args: [{ name: 'side', type: 'side' }, { name: 'round', type: 'round' }], eval: (s, a) => { const t = g(s).tripsData[Number(a.round) - 1]; return t && s.emitted.includes(`booking_end:${t.n}`) ? t.sold[String(a.side)] : undefined; } },
  },
  eventCatalog(s) {
    const G = g(s), out: { key: string; label: string }[] = [];
    for (let n = G.trip; n <= G.trips; n++) for (const [k, l] of [[`booking_end:${n}`, `Bookings close, departure ${n}`], [`depart:${n}`, `Departure ${n}`]]) if (!s.emitted.includes(k)) out.push({ key: k, label: l });
    return out;
  },
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, cr(s, p.id) + g(s).results.reduce((a, r) => a + r.value[p.id], 0)])),
  finalize: (s) => rankScores(s, reservation.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'finish' : 'finishes'} the timetable ahead with ${top}.`),
  highlights(s) {
    const G = g(s), out: string[] = [];
    for (const r of G.results) { const missed = s.players.filter((p) => !r.traveled[p.id]); out.push(`Departure ${r.n}: ${missed.length ? `${missed.map((p) => p.name).join(', ')} stayed behind` : 'everyone travelled'}.`); }
    const resale = s.timeline.filter((t) => t.kind === 'contract' && /seat/.test(t.text)).length + s.timeline.filter((t) => t.kind === 'transfer' && /seat/.test(t.text)).length;
    if (resale) out.push(`${resale} seat transfers took place in the exchange.`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s), t = cur(s);
    if (s.phase.key === 'booking' && !G.orders[me]?.locked) { const best = ROUTES.slice().sort((a, b) => t.values[me][b] - t.values[me][a])[rand() < 0.7 ? 0 : 1]; return [{ type: 'order', route: best, qty: rand() < 0.2 ? 3 : 1, max: 6 + Math.floor(rand() * 14), lock: true }]; }
    if (s.phase.key === 'depart' && !G.depart[me]?.locked) { const held = ROUTES.filter((r) => bal(s.ledger, `p:${me}`, seat(t.n, r)) > 0).sort((a, b) => t.values[me][b] - t.values[me][a]); return [{ type: 'board', route: held[0] ?? 'none' }]; }
    if (s.phase.key === 'exchange' && rand() < 0.1) { const held = ROUTES.filter((r) => bal(s.ledger, `p:${me}`, seat(t.n, r)) > 1); const other = s.players.find((p) => p.id !== me); if (held[0] && other) void move; }
    return [];
  },
};
