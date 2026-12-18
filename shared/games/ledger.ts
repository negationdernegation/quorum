// GAME V — THE DOUBLE LEDGER
// Firms produce and sell into a shared market over six quarters. Cash, inventory, capacity and
// unit costs are private; only aggregate reports are published. Each firm receives a private,
// noisy forecast of the next quarter's demand — a verified record that can be sold or shared.
// Visible activity, productive capacity, obligations and final score are deliberately distinct:
// score = cash + 2 × inventory + 12 × capacity.
import type { Ctx } from '../engine/core';
import { bal, burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { allLocked, fail, hasInsight, int, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

interface Firm { capacity: number; building: number; cost: number }
interface Dec { produce: number; price: number; invest: boolean; locked: boolean }
interface Report { q: number; demand: number; produced: number; sold: number; avgPrice: number; sellers: number; hhi: number; cap: number }
interface Mine { q: number; produced: number; sold: number; price: number; revenue: number; storage: number }
interface G { q: number; quarters: number; demand: number[]; cap: number[]; firms: Record<PlayerId, Firm>; dec: Record<PlayerId, Dec>; reports: Report[]; mine: Record<PlayerId, Mine[]> }
const g = (s: MatchState) => s.game as G;
const CAPACITY_COST = 25;

function forecast(ctx: Ctx, q: number) {
  const s = ctx.state, G = g(s);
  for (const p of s.players) {
    const noise = hasInsight(s, p.id) ? 0 : ctx.int(5) - 2;
    const est = Math.max(0, G.demand[q - 1] + noise);
    ctx.record({ kind: 'forecast', title: `Demand forecast — quarter ${q}`, catalog: `Forecast · Q${q}`, body: `Your analysts expect quarter ${q} demand of about ${est} units (accurate to within ±2).`, data: { q, est }, originalHolder: p.id, holders: [p.id], catalogPublic: true });
  }
}

function startQuarter(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.q++; G.dec = {};
  forecast(ctx, G.q);
  ctx.setPhase('market', `Quarter ${G.q} — Market negotiations`, s.config.negotiateSec, { round: G.q, hint: `Price cap this quarter: ${G.cap[G.q - 1]}. Contracts can move cash and inventory between firms.` });
}

function resolve(ctx: Ctx) {
  const s = ctx.state, G = g(s), q = G.q, l = s.ledger, D = G.demand[q - 1], cap = G.cap[q - 1];
  const offers: { p: PlayerId; price: number; units: number; tie: number }[] = [];
  let produced = 0;
  for (const p of s.players) {
    const f = G.firms[p.id], d = G.dec[p.id] ?? { produce: 0, price: cap, invest: false, locked: true };
    let units = Math.min(d.produce, f.capacity);
    units = Math.min(units, Math.floor(bal(l, `p:${p.id}`, 'cr') / f.cost));
    if (units > 0) { burn(l, `p:${p.id}`, 'cr', units * f.cost); mint(l, `p:${p.id}`, 'inv', units); }
    produced += units;
    if (d.invest && bal(l, `p:${p.id}`, 'cr') >= CAPACITY_COST) { burn(l, `p:${p.id}`, 'cr', CAPACITY_COST); f.building++; }
    offers.push({ p: p.id, price: d.price, units: bal(l, `p:${p.id}`, 'inv'), tie: ctx.rand() });
    (G.mine[p.id] ??= []).push({ q, produced: units, sold: 0, price: d.price, revenue: 0, storage: 0 });
  }
  let left = D, sold = 0, revenue = 0;
  const shares: number[] = [];
  for (const o of offers.filter((o) => o.price <= cap).sort((a, b) => a.price - b.price || a.tie - b.tie)) {
    const n = Math.min(o.units, left);
    if (n <= 0) continue;
    burn(l, `p:${o.p}`, 'inv', n); mint(l, `p:${o.p}`, 'cr', n * o.price);
    left -= n; sold += n; revenue += n * o.price; shares.push(n);
    const m = G.mine[o.p].at(-1)!; m.sold = n; m.revenue = n * o.price;
  }
  for (const p of s.players) {
    const inv = bal(l, `p:${p.id}`, 'inv'), fee = Math.min(inv, bal(l, `p:${p.id}`, 'cr'));
    if (fee > 0) burn(l, `p:${p.id}`, 'cr', fee);
    G.mine[p.id].at(-1)!.storage = fee;
    G.firms[p.id].capacity += G.firms[p.id].building; G.firms[p.id].building = 0;
  }
  const hhi = sold ? Math.round(shares.reduce((a, x) => a + (100 * x / sold) ** 2, 0)) : 0;
  G.reports.push({ q, demand: D, produced, sold, avgPrice: sold ? Math.round((revenue / sold) * 10) / 10 : 0, sellers: shares.length, hhi, cap });
  ctx.log(`Quarter ${q} report: demand ${D}, produced ${produced}, sold ${sold} at an average of ${sold ? (revenue / sold).toFixed(1) : '—'} by ${shares.length} firm(s). Concentration index ${hhi}.`, 'public', 'reveal');
  ctx.emit(`quarter_end:${q}`);
}

export const ledger: GameModule = {
  id: 'ledger', title: 'The Double Ledger', chamber: 'The Counting House',
  tagline: 'Everyone publishes the totals. Nobody publishes the books.',
  minPlayers: 3, maxPlayers: 12, duration: '20–40 min', ideal: 5,
  skills: ['Economic reasoning', 'Deduction', 'Strategic planning'],
  rulesShort: [
    'You run a firm. Your cash, inventory, capacity and unit cost are private. Each quarter, secretly choose how much to produce (up to capacity, paid at your unit cost), your sale price, and whether to build one more unit of capacity (25 credits, ready next quarter).',
    'Buyers purchase from the cheapest offers first, up to that quarter’s demand, and never above the public price cap. Unsold goods carry over and cost 1 credit each per quarter to store.',
    'You get a private demand forecast, accurate to ±2, as a verified record. Only aggregates are published: total demand, production, sales, average price, number of sellers, and concentration.',
    'Contracts can move cash and inventory between firms — supply deals, loans, cartels, information sales.',
    'Score: cash + 2 per unit of inventory + 12 per unit of capacity. Highest score wins.',
  ],
  defaultConfig: { quarters: 6, startCash: 60, negotiateSec: 90, decideSec: 60, reportSec: 12, timeScale: 1, allowDirectTransfer: true },
  configFields: [{ key: 'quarters', label: 'Quarters', type: 'number', min: 4, max: 10 }, { key: 'negotiateSec', label: 'Negotiation (s)', type: 'number', min: 30, max: 600, step: 15 }],
  resources: () => [
    { key: 'cr', label: 'Credits', kind: 'currency', visibility: 'private', transferable: true },
    { key: 'inv', label: 'Inventory', kind: 'token', visibility: 'private', transferable: true },
  ],
  scoresPublic: false,
  setup(ctx) {
    const s = ctx.state, n = s.players.length, Q = s.config.quarters;
    // Demand follows a public-shaped but privately-forecast path (boom and bust).
    const shape = ctx.shuffle([1.4, 1.8, 2.2, 2.6, 3.0, 2.0, 1.6, 2.8, 2.4, 1.2]).slice(0, Q);
    const demand = shape.map((x) => Math.round(x * n + ctx.int(3) - 1));
    const cap = shape.map(() => 9 + ctx.int(5));
    const firms: Record<string, Firm> = {};
    const costs = ctx.shuffle(s.players.map((_, i) => [3, 4, 5][i % 3]));
    s.players.forEach((p, i) => {
      firms[p.id] = { capacity: 3, building: 0, cost: costs[i] };
      // Cheaper producers start with less cash, so firms are equally valued at the start.
      ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCash + (costs[i] - 4) * 8));
      ctx.record({ kind: 'charter', title: 'Your firm’s charter', catalog: 'Firm charter', body: `Unit cost ${costs[i]} · capacity 3 · starting cash ${s.config.startCash + (costs[i] - 4) * 8}.`, data: { cost: costs[i] }, originalHolder: p.id, holders: [p.id], catalogPublic: false });
    });
    s.game = { q: 0, quarters: Q, demand, cap, firms, dec: {}, reports: [], mine: {} } as G;
    ctx.log(`${Q} quarters. Price caps by quarter: ${cap.join(', ')}. Demand is announced only after each quarter.`, 'public', 'setup');
    startQuarter(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'market') ctx.setPhase('decide', `Quarter ${G.q} — Sealed decisions`, s.config.decideSec, { round: G.q, readyAdvance: false, hint: 'Choose production, price and investment, then lock.' });
    else if (s.phase.key === 'decide') { resolve(ctx); ctx.setPhase('report', `Quarter ${G.q} — Aggregate report`, s.config.reportSec, { round: G.q }); }
    else if (G.q >= G.quarters) ctx.finish(); else startQuarter(ctx);
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type !== 'decide') fail('Unknown action.');
    phaseGuard(s, 'decide', 'Decisions are made in the sealed decision phase.');
    if (G.dec[by]?.locked) fail('Your decisions are locked.');
    G.dec[by] = { produce: int(a.produce, 0, G.firms[by].capacity, 'Production'), price: int(a.price, 1, 30, 'Price'), invest: a.invest === true || a.invest === 'yes', locked: a.lock !== false };
  },
  phaseComplete: (s) => s.phase.key === 'decide' && allLocked(s, g(s).dec),
  view(s, viewer, reveal) {
    const G = g(s);
    return { q: G.q, quarters: G.quarters, cap: G.cap, reports: G.reports, submitted: s.phase.key === 'decide' ? submittedMap(s, G.dec) : {}, firm: viewer ? G.firms[viewer] : undefined, mine: viewer ? G.mine[viewer] : undefined, firms: reveal ? G.firms : undefined, demand: reveal ? G.demand : undefined, all: reveal ? G.mine : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), f = viewer ? G.firms[viewer] : null;
    const blocks: Board['blocks'] = [{ t: 'strip', title: 'Quarters — public price caps', items: G.cap.map((c, i) => ({ label: `Q${i + 1}`, title: `cap ${c}`, sub: G.reports[i] ? `demand ${G.reports[i].demand}` : '', state: i + 1 === G.q ? 'cur' : i + 1 < G.q ? 'past' : '' })) }];
    if (f && viewer) {
      blocks.push({ t: 'stats', items: [{ label: 'Cash (private)', value: bal(s.ledger, `p:${viewer}`, 'cr'), accent: true }, { label: 'Inventory', value: bal(s.ledger, `p:${viewer}`, 'inv') }, { label: 'Capacity', value: f.capacity, sub: f.building ? `+${f.building} building` : undefined }, { label: 'Unit cost', value: f.cost }, { label: 'Book score', value: bal(s.ledger, `p:${viewer}`, 'cr') + 2 * bal(s.ledger, `p:${viewer}`, 'inv') + 12 * f.capacity }] });
      if (s.phase.key === 'decide' && !reveal) blocks.push({ t: 'form', id: `d${G.q}`, title: `Quarter ${G.q} decisions`, note: `Producing costs ${f.cost} per unit now. Price cap ${G.cap[G.q - 1]} — offers above it sell nothing.`, submit: 'Lock decisions', action: { type: 'decide', lock: true }, disabled: !!G.dec[viewer]?.locked,
        fields: [{ name: 'produce', label: `Produce (0–${f.capacity})`, type: 'number', min: 0, max: f.capacity, default: G.dec[viewer]?.produce ?? Math.min(2, f.capacity) }, { name: 'price', label: 'Sale price', type: 'number', min: 1, max: 30, default: G.dec[viewer]?.price ?? 8 }, { name: 'invest', label: `Build capacity (${CAPACITY_COST})`, type: 'choice', options: [{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }], default: 'no' }] });
      if (G.mine[viewer]?.length) blocks.push({ t: 'table', title: 'Your books (private)', columns: ['Quarter', 'Produced', 'Price', 'Sold', 'Revenue', 'Storage'], rows: G.mine[viewer].map((m) => [m.q, m.produced, m.price, m.sold, m.revenue, m.storage]) });
    }
    blocks.push({ t: 'table', title: 'Aggregate reports (public)', columns: ['Quarter', 'Demand', 'Produced', 'Sold', 'Avg price', 'Sellers', 'Concentration'], rows: G.reports.map((r) => [r.q, r.demand, r.produced, r.sold, r.avgPrice, r.sellers, r.hhi]), note: 'Concentration is the Herfindahl index of sales shares (10,000 = one firm sold everything).' });
    if (reveal) blocks.push({ t: 'table', title: 'All books (revealed)', columns: ['Firm', 'Cost', 'Capacity', ...G.reports.map((r) => `Q${r.q} sold@price`)], rows: s.players.map((p) => [p.name, G.firms[p.id].cost, G.firms[p.id].capacity, ...(G.mine[p.id] ?? []).map((m) => `${m.sold}@${m.price}`)]) });
    return { blocks };
  },
  facts: {
    demand: { label: 'Realised demand in quarter', type: 'number', args: [{ name: 'round', type: 'round' }], eval: (s, a) => g(s).reports.find((r) => r.q === Number(a.round))?.demand },
    avgPrice: { label: 'Average sale price in quarter', type: 'number', args: [{ name: 'round', type: 'round' }], eval: (s, a) => g(s).reports.find((r) => r.q === Number(a.round))?.avgPrice },
    sold: { label: 'Units sold by firm in quarter (private fact)', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => g(s).mine[String(a.player)]?.find((m) => m.q === Number(a.round))?.sold },
    priced: { label: 'Price set by firm in quarter (private fact)', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => g(s).mine[String(a.player)]?.find((m) => m.q === Number(a.round))?.price },
  },
  eventCatalog: (s) => Array.from({ length: g(s).quarters }, (_, i) => i + 1).filter((n) => n >= g(s).q && !s.emitted.includes(`quarter_end:${n}`)).map((n) => ({ key: `quarter_end:${n}`, label: `End of quarter ${n}` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, bal(s.ledger, `p:${p.id}`, 'cr') + 2 * bal(s.ledger, `p:${p.id}`, 'inv') + 12 * (g(s).firms[p.id]?.capacity ?? 0)])),
  finalize: (s) => rankScores(s, ledger.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'close' : 'closes'} the books on top with ${top}.`),
  highlights(s) {
    const G = g(s), out: string[] = [];
    const glut = G.reports.filter((r) => r.produced > r.demand + 2).map((r) => r.q);
    if (glut.length) out.push(`Overproduction in quarter(s) ${glut.join(', ')}: supply exceeded demand by more than two units.`);
    const cartel = G.reports.filter((r) => r.avgPrice >= r.cap - 1 && r.sold > 0).map((r) => r.q);
    if (cartel.length) out.push(`Prices held at the cap in quarter(s) ${cartel.join(', ')} — tacit or contracted coordination.`);
    for (const p of s.players) out.push(`${nm(s, p.id)}: unit cost ${G.firms[p.id].cost}, final capacity ${G.firms[p.id].capacity}, sold ${G.mine[p.id]?.reduce((a, m) => a + m.sold, 0) ?? 0} units.`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s);
    if (s.phase.key === 'decide' && !G.dec[me]?.locked) return [{ type: 'decide', produce: Math.floor(rand() * (G.firms[me].capacity + 1)), price: 4 + Math.floor(rand() * 9), invest: rand() < 0.2, lock: true }];
    return [];
  },
};
