// GAME IX — THE IMPOSSIBLE PARTNERSHIP
// Everyone holds materials and a private project nobody can finish alone. Two public Grand
// Works need far more than any one player — and pay far more than the materials are worth
// anywhere else. Building one creates value that did not exist before; the fight is over how
// it is shared. A player can win through exceptional cooperation, with no deception at all.
import type { Ctx } from '../engine/core';
import { bal, burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { allLocked, cr, fail, hasInsight, int, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

const MATS = ['ore', 'glass', 'silk', 'salt', 'ink'] as const;
type Mat = (typeof MATS)[number];
const LABEL: Record<Mat, string> = { ore: 'Ore', glass: 'Glass', silk: 'Silk', salt: 'Salt', ink: 'Ink' };
type Recipe = Partial<Record<Mat, number>>;
interface Work { id: string; name: string; recipe: Recipe; value: number; done: boolean; contrib: Record<PlayerId, number> }
interface G { round: number; rounds: number; projects: Record<PlayerId, { recipe: Recipe; value: number; built: boolean }>; works: Work[]; plans: Record<PlayerId, { build: boolean; pledge: Record<string, Recipe>; locked: boolean }>; log: { round: number; built: PlayerId[]; works: string[] }[] }
const g = (s: MatchState) => s.game as G;
const has = (s: MatchState, p: string, r: Recipe) => MATS.every((m) => bal(s.ledger, `p:${p}`, m) >= (r[m] ?? 0));
const fmt = (r: Recipe) => MATS.filter((m) => r[m]).map((m) => `${r[m]} ${LABEL[m]}`).join(', ');

function resolve(ctx: Ctx) {
  const s = ctx.state, G = g(s), l = s.ledger, built: PlayerId[] = [], done: string[] = [];
  // 1. Personal projects (consume exactly the recipe).
  for (const p of s.players) {
    const pr = G.projects[p.id], plan = G.plans[p.id];
    if (plan?.build && !pr.built && has(s, p.id, pr.recipe)) { for (const m of MATS) if (pr.recipe[m]) burn(l, `p:${p.id}`, m, pr.recipe[m]!); pr.built = true; built.push(p.id); }
  }
  // 2. Grand Works: pledges are consumed only if the recipe is fully met this round.
  for (const w of G.works.filter((x) => !x.done)) {
    const pledged: Record<PlayerId, Recipe> = {};
    for (const p of s.players) { const r = G.plans[p.id]?.pledge?.[w.id]; if (r) pledged[p.id] = Object.fromEntries(MATS.map((m) => [m, Math.min(r[m] ?? 0, bal(l, `p:${p.id}`, m))])); }
    const total = (m: Mat) => Object.values(pledged).reduce((a, r) => a + (r[m] ?? 0), 0);
    if (!MATS.every((m) => total(m) >= (w.recipe[m] ?? 0))) continue;
    // Consume only what is needed, pro rata to what each player pledged (largest remainder; ties broken by
    // the match's seeded shuffle, never by seat order). Contributions are recorded per unit.
    for (const m of MATS) {
      const need = w.recipe[m] ?? 0, T = total(m);
      if (!need) continue;
      const order = ctx.shuffle(s.players.map((p) => p.id));
      const give: Record<PlayerId, number> = {};
      let left = need;
      for (const p of order) { const a = pledged[p]?.[m] ?? 0; give[p] = Math.floor((need * a) / T); left -= give[p]; }
      const frac = order.map((p) => ({ p, f: ((need * (pledged[p]?.[m] ?? 0)) / T) % 1 })).filter((x) => x.f > 0).sort((a, b) => b.f - a.f);
      for (const x of frac) { if (left <= 0) break; give[x.p]++; left--; }
      for (const p of order) if (give[p] > 0) { burn(l, `p:${p}`, m, give[p]); w.contrib[p] = (w.contrib[p] ?? 0) + give[p]; }
    }
    w.done = true; done.push(w.id);
    const units = Object.values(w.contrib).reduce((a, b) => a + b, 0);
    let paid = 0; const shares = Object.entries(w.contrib).map(([p, u]) => { const v = Math.floor((w.value * u) / units); paid += v; return [p, v] as const; });
    for (const [p, v] of shares) if (v > 0) mint(l, `p:${p}`, 'cr', v);
    const top = ctx.shuffle(shares.slice()).sort((a, b) => b[1] - a[1])[0];
    if (top && w.value - paid > 0) mint(l, `p:${top[0]}`, 'cr', w.value - paid);
    ctx.log(`${w.name} is complete. Its ${w.value} credits are paid to contributors in proportion to the units they gave (${shares.map(([p, v]) => `${nm(s, p)} ${v}`).join(', ')}). Contracts may redistribute them.`, 'public', 'reveal');
  }
  for (const p of built) ctx.log(`${nm(s, p)} completed their project.`, 'public', 'reveal');
  G.log.push({ round: G.round, built, works: done });
  ctx.emit(`round_end:${G.round}`);
}

export const partnership: GameModule = {
  id: 'partnership', title: 'The Impossible Partnership', chamber: 'The Guild Workshops',
  tagline: 'Nobody can finish alone. Everyone can finish richer.',
  minPlayers: 3, maxPlayers: 12, duration: '25–40 min', ideal: 6,
  skills: ['Cooperation', 'Negotiation', 'Incentive alignment'],
  rulesShort: [
    'There are five materials, and everyone’s holdings are public. Your project recipe is private: build it once, for 20 points. Nobody starts with what their own recipe needs.',
    'Two public Grand Works need many materials from many players and pay 60 or more. When a Work is finished, the units it needs are drawn from the pledges in proportion to what each player pledged, and its value goes to contributors in proportion to the units used. Contracts can arrange any other split.',
    'Each of four rounds has a trade phase (contracts and direct transfers of materials and credits), then a sealed build phase: build your project, and/or pledge materials to a Work. A pledge is used only if the Work’s whole recipe is covered that round; otherwise it is returned.',
    'Score: project points + credits + 1 per leftover material unit. Highest wins.',
  ],
  defaultConfig: { rounds: 4, startCredits: 10, tradeSec: 150, buildSec: 45, timeScale: 1, allowDirectTransfer: true },
  configFields: [{ key: 'rounds', label: 'Rounds', type: 'number', min: 2, max: 8 }, { key: 'tradeSec', label: 'Trade (s)', type: 'number', min: 30, max: 600, step: 15 }],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }, ...MATS.map((m) => ({ key: m, label: LABEL[m], kind: 'token' as const, visibility: 'public' as const, transferable: true }))],
  setup(ctx) {
    const s = ctx.state, n = s.players.length;
    const projects: G['projects'] = {};
    for (const p of s.players) {
      const mats = ctx.shuffle([...MATS]).slice(0, 3) as Mat[];
      const recipe: Recipe = {}; mats.forEach((m, i) => (recipe[m] = [3, 2, 1][i]));
      projects[p.id] = { recipe, value: 20, built: false };
      // Endowment: 9 units, deliberately away from your own needs.
      const away = MATS.filter((m) => !recipe[m]).concat(MATS.filter((m) => recipe[m]));
      for (let k = 0; k < 9; k++) { const m = away[Math.min(away.length - 1, Math.floor(ctx.rand() * ctx.rand() * away.length))]; ctx.mint(p.id, m, 1); }
      ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
      ctx.record({ kind: 'project', title: 'Your project', catalog: 'Private project', body: `Your project needs ${fmt(recipe)}. Built once, it is worth 20.`, data: recipe, originalHolder: p.id, holders: [p.id], catalogPublic: false });
      if (hasInsight(s, p.id)) { const other = s.players.find((q) => q.id !== p.id); if (other) ctx.record({ kind: 'project', title: `Intelligence: ${other.name}’s project`, catalog: 'Intelligence', body: `${other.name}’s project needs ${fmt(projects[other.id]?.recipe ?? {})}.`, originalHolder: p.id, holders: [p.id], catalogPublic: false }); }
    }
    const scale = Math.max(1, Math.round(n / 3));
    const works: Work[] = [
      { id: 'W1', name: 'The Great Observatory', recipe: { glass: 3 * scale, ore: 2 * scale, ink: scale }, value: 30 * scale + 30, done: false, contrib: {} },
      { id: 'W2', name: 'The Silk Road Archive', recipe: { silk: 3 * scale, salt: 2 * scale, ink: scale }, value: 30 * scale + 30, done: false, contrib: {} },
    ];
    s.game = { round: 0, rounds: s.config.rounds, projects, works, plans: {}, log: [] } as G;
    startRound(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'trade') ctx.setPhase('build', `Round ${G.round} — Sealed building`, s.config.buildSec, { round: G.round, readyAdvance: false, hint: 'Build your project and/or pledge materials to Grand Works, then lock.' });
    else if (s.phase.key === 'build') { resolve(ctx); if (G.round >= G.rounds) ctx.finish(); else startRound(ctx); }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type !== 'plan') fail('Unknown action.');
    phaseGuard(s, 'build');
    if (G.plans[by]?.locked) fail('Your plan is locked.');
    const pledge: Record<string, Recipe> = {};
    for (const w of G.works) {
      const raw = a.pledge?.[w.id] ?? (a[`pledge_${w.id}`] as Record<string, number> | undefined);
      if (!raw) continue;
      const r: Recipe = {};
      for (const m of MATS) { const v = int(raw[m] ?? 0, 0, 99, `${LABEL[m]} pledge`); if (v) r[m] = v; }
      pledge[w.id] = r;
    }
    G.plans[by] = { build: a.build === true || a.build === 'yes', pledge, locked: a.lock !== false };
  },
  phaseComplete: (s) => s.phase.key === 'build' && allLocked(s, g(s).plans),
  view(s, viewer, reveal) {
    const G = g(s);
    return { round: G.round, works: G.works, log: G.log, submitted: s.phase.key === 'build' ? submittedMap(s, G.plans) : {}, project: viewer ? G.projects[viewer] : undefined, projects: reveal ? G.projects : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), pr = viewer ? G.projects[viewer] : null;
    const blocks: Board['blocks'] = [
      { t: 'stats', items: [{ label: 'Round', value: `${G.round} / ${G.rounds}` }, ...(pr ? [{ label: 'Your project', value: pr.built ? 'Built ✓' : fmt(pr.recipe), accent: true, sub: pr.built ? '+20' : viewer && has(s, viewer, pr.recipe) ? 'you have everything' : 'missing materials' }, { label: 'Credits', value: cr(s, viewer!) }] : [])] },
      { t: 'table', title: 'Holdings (public)', columns: ['Participant', ...MATS.map((m) => LABEL[m]), 'Credits', 'Project'], rows: s.players.map((p) => [p.name, ...MATS.map((m) => bal(s.ledger, `p:${p.id}`, m)), cr(s, p.id), G.projects[p.id].built ? 'built' : reveal ? fmt(G.projects[p.id].recipe) : '?']), highlight: s.players.map((p, i) => (p.id === viewer ? i : -1)).filter((i) => i >= 0) },
      { t: 'cards', title: 'Grand Works', items: G.works.map((w) => ({ title: `${w.name} — worth ${w.value}`, body: `Needs ${fmt(w.recipe)}.${w.done ? ` Completed. Contributors: ${Object.entries(w.contrib).map(([p, u]) => `${nm(s, p)} ${u}`).join(', ')}.` : ''}`, badges: [w.done ? 'complete' : 'open'], tone: w.done ? 'ok' : 'gold' })) },
    ];
    if (viewer && !reveal && s.phase.key === 'build') {
      const fields: any[] = [{ name: 'build', label: 'Build your project this round', type: 'choice', options: [{ value: 'yes', label: 'Build' }, { value: 'no', label: 'Not yet' }], default: pr && !pr.built && has(s, viewer, pr.recipe) ? 'yes' : 'no' }];
      for (const w of G.works.filter((x) => !x.done)) fields.push({ name: `pledge_${w.id}`, label: `Pledge to ${w.name} (used only if fully covered)`, type: 'allocation', total: 0, options: MATS.filter((m) => w.recipe[m]).map((m) => ({ value: m, label: `${LABEL[m]} (you hold ${bal(s.ledger, `p:${viewer}`, m)})` })) });
      blocks.push({ t: 'form', id: `plan${G.round}`, title: 'Sealed building plan', note: 'Pledges are not consumed unless the whole Work is covered this round.', submit: 'Lock plan', action: { type: 'plan', lock: true }, disabled: !!G.plans[viewer]?.locked, fields });
    }
    if (G.log.length) blocks.push({ t: 'table', title: 'Record', columns: ['Round', 'Projects built', 'Works completed'], rows: G.log.map((r) => [r.round, r.built.map((p) => nm(s, p)).join(', ') || '—', r.works.join(', ') || '—']) });
    return { blocks };
  },
  facts: {
    built: { label: 'Player has built their project', type: 'boolean', args: [{ name: 'player', type: 'player' }], eval: (s, a) => g(s).projects[String(a.player)]?.built },
    workDone: { label: 'Grand Work completed (W1 or W2)', type: 'boolean', args: [{ name: 'side', type: 'side' }], eval: (s, a) => g(s).works.find((w) => w.id === (a.side === 'B' ? 'W2' : 'W1'))?.done },
    contributed: { label: 'Units contributed by player to all Works', type: 'number', args: [{ name: 'player', type: 'player' }], eval: (s, a) => g(s).works.reduce((t, w) => t + (w.contrib[String(a.player)] ?? 0), 0) },
  },
  eventCatalog: (s) => Array.from({ length: g(s).rounds }, (_, i) => i + 1).filter((n) => n >= g(s).round && !s.emitted.includes(`round_end:${n}`)).map((n) => ({ key: `round_end:${n}`, label: `End of round ${n}` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, (g(s).projects[p.id]?.built ? 20 : 0) + cr(s, p.id) + MATS.reduce((a, m) => a + bal(s.ledger, `p:${p.id}`, m), 0)])),
  finalize: (s) => rankScores(s, partnership.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'finish' : 'finishes'} richest with ${top}.`),
  highlights(s) {
    const G = g(s), out: string[] = [];
    out.push(`${Object.values(G.projects).filter((p) => p.built).length} of ${s.players.length} projects built; Grand Works completed: ${G.works.filter((w) => w.done).map((w) => w.name).join(', ') || 'none'}.`);
    const created = G.works.filter((w) => w.done).reduce((a, w) => a + w.value - Object.values(w.contrib).reduce((x, y) => x + y, 0), 0);
    if (created > 0) out.push(`Cooperation created ${created} credits of value beyond the materials consumed.`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s);
    if (s.phase.key === 'build' && !G.plans[me]?.locked) {
      const pledge: Record<string, Recipe> = {};
      for (const w of G.works.filter((x) => !x.done)) if (rand() < 0.6) pledge[w.id] = Object.fromEntries(MATS.filter((m) => w.recipe[m]).map((m) => [m, bal(s.ledger, `p:${me}`, m)]));
      return [{ type: 'plan', build: true, pledge, lock: true }];
    }
    if (s.phase.key === 'trade' && rand() < 0.15) {
      const other = s.players[Math.floor(rand() * s.players.length)].id, m = MATS[Math.floor(rand() * 5)];
      if (other !== me && bal(s.ledger, `p:${me}`, m) > 0) return [{ __engine: { kind: 'transfer', to: other, resource: m, amount: 1 } }];
    }
    return [];
  },
};
function startRound(ctx: Ctx) { const s = ctx.state, G = g(s); G.round++; G.plans = {}; ctx.setPhase('trade', `Round ${G.round} — Trade`, s.config.tradeSec, { round: G.round, hint: 'Exchange materials and credits; agree how Grand Works will be shared.' }); }
