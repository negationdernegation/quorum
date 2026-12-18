// THE GRAND CIRCUIT — a tournament as a meta-match on the same engine.
// Circuit credits (cc) are earned by placement in each stage (the final stage counts double).
// Between stages, an intermission: negotiate cross-stage contracts (facts: stageRank, stageWinner)
// and bid circuit credits in sealed auctions for PRIVILEGES that alter the next stage's starting
// conditions (Endowment: +25% starting resources; Insight: an extra private record where the
// next game supports it). After the qualification stage, the bottom third is cut — except any
// stage winner, who is exempt. Eliminated players keep their contracts and can watch every stage.
import type { Ctx } from '../engine/core';
import { burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { cr, fail, int, nm, phaseGuard } from './kit';

const INSIGHT_GAMES = new Set(['ledger', 'verdict', 'partnership', 'auction', 'archive']);
export const CIRCUIT_FORMATS: Record<string, { name: string; stages: string[] }> = {
  short: { name: 'Short circuit (30–45 min)', stages: ['mirror', 'minority'] },
  standard: { name: 'Standard circuit (60–90 min)', stages: ['minority', 'auction', 'archive'] },
  extended: { name: 'Extended circuit (several hours)', stages: ['minority', 'throne', 'auction', 'verdict', 'axiom'] },
};
interface Priv { id: string; kind: 'endowment' | 'insight'; holder?: PlayerId; price?: number }
interface G {
  stages: string[]; stage: number; cutAfter: number; stageRooms: Record<number, string>;
  stageRequest: { n: number; gameId: string; players: PlayerId[]; config: any } | null;
  privs: Priv[]; bids: Record<PlayerId, Record<string, number>>; owned: Record<number, Priv[]>;
  results: { n: number; gameId: string; ranking: { pid: PlayerId; rank: number; score: number }[]; winners: PlayerId[]; paid: Record<PlayerId, number> }[];
  eliminated: PlayerId[]; exempt: PlayerId[];
}
const g = (s: MatchState) => s.game as G;
const stageGame = (gameId: string) => (globalThis as any).__QUORUM_GAMES?.[gameId];

function intermission(ctx: Ctx) {
  const s = ctx.state, G = g(s), next = G.stages[G.stage];
  const k = Math.max(1, Math.ceil(s.players.filter((p) => p.active).length / 3));
  G.privs = Array.from({ length: k }, (_, i) => ({ id: `${G.stage + 1}-${i + 1}`, kind: INSIGHT_GAMES.has(next) && i % 2 === 1 ? 'insight' : 'endowment' }));
  G.bids = {};
  ctx.setPhase('intermission', `Intermission — before stage ${G.stage + 1} (${stageGame(next)?.title ?? next})`, s.config.intermissionSec, { round: G.stage, hint: 'Negotiate across stages and bid circuit credits for privileges in the next stage. Mark ready when done.' });
}

function awardPrivileges(ctx: Ctx) {
  const s = ctx.state, G = g(s), won: Priv[] = [];
  for (const pr of G.privs) {
    const bids = s.players.filter((p) => p.active && (G.bids[p.id]?.[pr.id] ?? 0) > 0).map((p) => ({ p: p.id, b: Math.min(G.bids[p.id][pr.id], cr(s, p.id, 'cc')) })).filter((x) => x.b > 0)
      .sort((a, b) => b.b - a.b || cr(s, a.p, 'cc') - cr(s, b.p, 'cc') || a.p.localeCompare(b.p));
    if (!bids.length) continue;
    // A player may win at most one privilege per intermission.
    const top = bids.find((x) => !won.some((w) => w.holder === x.p));
    if (!top) continue;
    burn(s.ledger, `p:${top.p}`, 'cc', top.b);
    won.push({ ...pr, holder: top.p, price: top.b });
  }
  G.owned[G.stage + 1] = won;
  if (won.length) ctx.log(`Privileges for stage ${G.stage + 1}: ${won.map((w) => `${w.kind === 'endowment' ? 'Endowment' : 'Insight'} → ${nm(s, w.holder!)} (${w.price} cc)`).join(', ')}.`, 'public', 'reveal');
}

function requestStage(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.stage++;
  const gameId = G.stages[G.stage - 1], privs = G.owned[G.stage] ?? [];
  const players = s.players.filter((p) => p.active && !G.eliminated.includes(p.id)).map((p) => p.id);
  const startAdjust = Object.fromEntries(privs.filter((x) => x.kind === 'endowment').map((x) => [x.holder!, 25]));
  const insight = privs.filter((x) => x.kind === 'insight').map((x) => x.holder!);
  G.stageRequest = { n: G.stage, gameId, players, config: { timeScale: s.config.timeScale ?? 1, startAdjust, insight } };
  ctx.setPhase('stage', `Stage ${G.stage} of ${G.stages.length} — ${stageGame(gameId)?.title ?? gameId}`, null, { round: G.stage, readyAdvance: false, hint: 'The stage is being played in its own chamber. Results return here.' });
}

export const circuit: GameModule = {
  id: 'circuit', title: 'The Grand Circuit', chamber: 'The Processional',
  tagline: 'One evening, several games, and every agreement follows you to the next door.',
  minPlayers: 3, maxPlayers: 16, duration: '30 min – several hours',
  skills: ['Long-term planning', 'Every other skill'],
  rulesShort: [
    'A circuit is a sequence of games (stages) played by the same people. Placement in each stage earns circuit credits: 5 per player you finish above, plus 10 for winning the stage. The final stage counts double.',
    'Between stages there is an intermission. Contracts made here can depend on stage results (“if I finish above you in stage 2, you pay me 10 cc”) and stay in force across stages.',
    'In each intermission a few privileges are auctioned by sealed bid in circuit credits. Endowment gives +25% starting resources in the next stage; Insight gives an extra private record where the next game supports it. Nobody may win more than one per intermission.',
    'After the qualification stage the bottom third is cut. Any stage winner is exempt. Eliminated players keep their contracts and can watch.',
    'Finalists rank above eliminated players, each group ordered by circuit credits.',
  ],
  defaultConfig: { format: 'standard', startCC: 20, intermissionSec: 120, timeScale: 1, allowDirectTransfer: true },
  configFields: [
    { key: 'format', label: 'Format', type: 'select', options: Object.entries(CIRCUIT_FORMATS).map(([k, f]) => ({ value: k, label: f.name })) },
    { key: 'intermissionSec', label: 'Intermission (s; up to a day for multi-session circuits)', type: 'number', min: 30, max: 86400, step: 30 },
  ],
  resources: () => [{ key: 'cc', label: 'Circuit credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state;
    const stages = (Array.isArray(s.config.stages) && s.config.stages.length ? s.config.stages : CIRCUIT_FORMATS[s.config.format]?.stages ?? CIRCUIT_FORMATS.standard.stages)
      .filter((x: string) => { const m = stageGame(x); return m && s.players.length >= m.minPlayers; });
    if (!stages.length) fail('No stage in this format suits this many players.');
    s.game = { stages, stage: 0, cutAfter: stages.length >= 3 ? Math.ceil(stages.length / 2) : 0, stageRooms: {}, stageRequest: null, privs: [], bids: {}, owned: {}, results: [], eliminated: [], exempt: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cc', s.config.startCC);
    ctx.log(`Stages: ${stages.map((x: string) => stageGame(x)?.title ?? x).join(' → ')}.${g(s).cutAfter ? ` Qualification cut after stage ${g(s).cutAfter}.` : ''}`, 'public', 'setup');
    intermission(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state;
    if (s.phase.key === 'intermission') { awardPrivileges(ctx); requestStage(ctx); }
  },
  serverAction(ctx, a) {
    const s = ctx.state, G = g(s);
    if (a?.type === 'stageRoom') { G.stageRooms[a.n] = a.roomId; if (G.stageRequest?.n === a.n) G.stageRequest = null; ctx.log(`Stage ${a.n} has begun in its chamber.`, 'public', 'phase', { room: a.roomId }); return; }
    if (a?.type === 'stageResult') {
      if (s.phase.key !== 'stage' || a.n !== G.stage) fail('Unexpected stage result.');
      const w = G.stage === G.stages.length ? 2 : 1, n = a.ranking.length;
      const paid: Record<string, number> = {};
      for (const r of a.ranking) { const below = a.ranking.filter((x: any) => x.rank > r.rank).length; paid[r.pid] = w * (5 * below + (a.winners.includes(r.pid) ? 10 : 0)); if (paid[r.pid] > 0) mint(s.ledger, `p:${r.pid}`, 'cc', paid[r.pid]); }
      G.results.push({ n: a.n, gameId: G.stages[a.n - 1], ranking: a.ranking, winners: a.winners, paid });
      ctx.log(`Stage ${a.n} result: ${a.ranking.map((r: any) => `${r.rank}. ${nm(s, r.pid)} (+${paid[r.pid]} cc)`).join(', ')}.`, 'public', 'reveal');
      ctx.emit(`stage_end:${a.n}`);
      void n;
      if (G.cutAfter && a.n === G.cutAfter) {
        const alive = s.players.filter((p) => !G.eliminated.includes(p.id));
        const nextMin = stageGame(G.stages[a.n])?.minPlayers ?? 2;
        const keep = Math.max(nextMin, Math.ceil((alive.length * 2) / 3));
        const order = alive.slice().sort((x, y) => cr(s, y.id, 'cc') - cr(s, x.id, 'cc'));
        const kept = new Set([...order.slice(0, keep).map((p) => p.id), ...a.winners]);
        G.exempt = a.winners.filter((p: string) => !order.slice(0, keep).some((x) => x.id === p));
        for (const p of alive) if (!kept.has(p.id)) { G.eliminated.push(p.id); p.active = false; }
        ctx.log(`Qualification cut: ${G.eliminated.map((p) => nm(s, p)).join(', ') || 'nobody'} eliminated.${G.exempt.length ? ` Exempt as stage winners: ${G.exempt.map((p) => nm(s, p)).join(', ')}.` : ''}`, 'public', 'council');
      }
      if (G.stage >= G.stages.length) ctx.finish(); else intermission(ctx);
      return;
    }
    fail('Unknown server action.');
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type !== 'bid') fail('Unknown action.');
    phaseGuard(s, 'intermission', 'Privileges are auctioned during intermissions.');
    if (G.eliminated.includes(by)) fail('Eliminated players do not bid for stage privileges.');
    const bids: Record<string, number> = {};
    for (const pr of G.privs) bids[pr.id] = int(a.bids?.[pr.id] ?? a[`b_${pr.id}`] ?? 0, 0, cr(s, by, 'cc'), 'Bid');
    G.bids[by] = bids;
  },
  view(s, viewer, reveal) {
    const G = g(s);
    return { stages: G.stages, stage: G.stage, stageRooms: G.stageRooms, results: G.results, privs: G.privs, owned: G.owned, eliminated: G.eliminated, exempt: G.exempt, cutAfter: G.cutAfter, myBids: viewer ? G.bids[viewer] : undefined, bids: reveal ? G.bids : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s);
    const blocks: Board['blocks'] = [
      { t: 'strip', title: 'Stages', items: G.stages.map((x, i) => ({ label: `Stage ${i + 1}${i + 1 === G.stages.length ? ' ×2' : ''}${G.cutAfter === i + 1 ? ' · cut' : ''}`, title: stageGame(x)?.title ?? x, sub: G.results.find((r) => r.n === i + 1) ? `won by ${G.results.find((r) => r.n === i + 1)!.winners.map((p) => nm(s, p)).join(', ')}` : '', state: i + 1 === G.stage ? 'cur' : i + 1 < G.stage ? 'past' : '' })) },
      { t: 'table', title: 'Standings', columns: ['Participant', 'Circuit credits', 'Status', ...G.results.map((r) => `S${r.n}`)], rows: s.players.slice().sort((a, b) => cr(s, b.id, 'cc') - cr(s, a.id, 'cc')).map((p) => [p.name, cr(s, p.id, 'cc'), G.eliminated.includes(p.id) ? 'eliminated' : G.exempt.includes(p.id) ? 'exempt' : 'in contention', ...G.results.map((r) => { const x = r.ranking.find((y) => y.pid === p.id); return x ? `${x.rank} (+${r.paid[p.id]})` : '—'; })]) },
    ];
    if (s.phase.key === 'stage' && G.stageRooms[G.stage]) blocks.push({ t: 'text', title: `Stage ${G.stage} in progress`, text: `Open the stage chamber: #/room/${G.stageRooms[G.stage]}` });
    if (s.phase.key === 'intermission' && G.privs.length) {
      blocks.push({ t: 'cards', title: 'Privileges for the next stage', items: G.privs.map((p) => ({ title: `${p.id} · ${p.kind === 'endowment' ? 'Endowment (+25% starting resources)' : 'Insight (an extra private record)'}`, body: 'Sealed bid in circuit credits; the price is paid only if you win.' })) });
      if (viewer && !reveal && !G.eliminated.includes(viewer)) blocks.push({ t: 'form', id: `pb${G.stage}`, title: 'Your sealed bids', note: `You hold ${cr(s, viewer, 'cc')} cc. You can submit again to revise until the intermission ends.`, submit: 'Save bids', action: { type: 'bid' }, fields: G.privs.map((p) => ({ name: `b_${p.id}`, label: `${p.id} (${p.kind})`, type: 'number' as const, min: 0, max: cr(s, viewer, 'cc'), default: G.bids[viewer]?.[p.id] ?? 0 })) });
    }
    const owned = Object.entries(G.owned).flatMap(([n, ps]) => ps.map((p) => [Number(n), p.kind, nm(s, p.holder!), p.price ?? 0]));
    if (owned.length) blocks.push({ t: 'table', title: 'Privileges awarded', columns: ['Stage', 'Privilege', 'Holder', 'Price'], rows: owned });
    return { blocks };
  },
  facts: {
    stageRank: { label: 'Rank of player in stage', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => { const r = g(s).results.find((x) => x.n === Number(a.round)); return r ? r.ranking.find((x) => x.pid === a.player)?.rank ?? 99 : undefined; } },
    stageWinner: { label: 'Player won stage', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => { const r = g(s).results.find((x) => x.n === Number(a.round)); return r ? r.winners.includes(String(a.player)) : undefined; } },
    eliminated: { label: 'Player has been eliminated', type: 'boolean', args: [{ name: 'player', type: 'player' }], eval: (s, a) => g(s).eliminated.includes(String(a.player)) },
  },
  eventCatalog: (s) => g(s).stages.map((_, i) => i + 1).filter((n) => !s.emitted.includes(`stage_end:${n}`)).map((n) => ({ key: `stage_end:${n}`, label: `Stage ${n} ends` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, cr(s, p.id, 'cc')])),
  finalize(s) {
    const G = g(s), sc = circuit.scores(s);
    const sorted = s.players.map((p) => ({ player: p.id, score: sc[p.id], qualified: !G.eliminated.includes(p.id) })).sort((a, b) => Number(b.qualified) - Number(a.qualified) || b.score - a.score);
    const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => Number(o.qualified) > Number(r.qualified) || (o.qualified === r.qualified && o.score > r.score)).length }));
    const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
    return { scores: sc, ranking, winners, summary: `${winners.map((p) => nm(s, p)).join(' and ')} ${winners.length > 1 ? 'share' : 'wins'} the Grand Circuit with ${ranking[0].score} circuit credits.` };
  },
  highlights(s) {
    const G = g(s), out = G.results.map((r) => `Stage ${r.n} (${stageGame(r.gameId)?.title ?? r.gameId}): won by ${r.winners.map((p) => nm(s, p)).join(', ')}.`);
    const spent = Object.values(G.owned).flat().reduce((a, p) => a + (p.price ?? 0), 0);
    out.push(`${Object.values(G.owned).flat().length} privileges sold for ${spent} circuit credits.`);
    return out;
  },
  qa(s, me, rand) { const G = g(s); return s.phase.key === 'intermission' && !G.bids[me] && !G.eliminated.includes(me) ? [{ type: 'bid', bids: Object.fromEntries(G.privs.map((p) => [p.id, Math.floor(rand() * Math.min(12, cr(s, me, 'cc')))])) }] : []; },
};
