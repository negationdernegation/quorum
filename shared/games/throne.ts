// GAME IV — THE EMPTY THRONE
// A council distributes the Treasury over six sessions under a constitution that the council
// itself may amend. Winning does not require the most votes: whoever shapes the quota, the
// agenda order or the fallback decides which coalitions are even possible.
//
// Immutable fairness constraints (cannot be amended): nobody can be excluded from voting or
// proposing; no allocation can be negative; no player may receive more than 45% of a
// session's Treasury; quotas stay between a simple majority and two thirds; amendments need
// two thirds of ALL members and take effect next session; sessions are finite.
import type { Ctx } from '../engine/core';
import { mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { allLocked, cr, fail, int, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

type Param = 'quota' | 'maxShare' | 'fee' | 'agenda' | 'fallback';
const PARAMS: Record<Param, { label: string; values: (string | number)[]; text: (v: any) => string }> = {
  quota: { label: 'Quota', values: [50, 60, 67], text: (v) => `a proposal passes with more than ${v}% of all members` },
  maxShare: { label: 'Maximum share', values: [25, 35, 45], text: (v) => `no member may receive more than ${v}% of the Treasury` },
  fee: { label: 'Proposal fee', values: [0, 2, 4], text: (v) => `submitting a proposal costs ${v} credits (destroyed)` },
  agenda: { label: 'Agenda order', values: ['bid', 'poorest', 'random'], text: (v) => (v === 'bid' ? 'proposals are voted in order of their agenda bid' : v === 'poorest' ? 'proposals by poorer members are voted first' : 'the agenda order is drawn at random') },
  fallback: { label: 'Fallback', values: ['equal', 'rollover', 'lapse'], text: (v) => (v === 'equal' ? 'if nothing passes, the Treasury is shared equally' : v === 'rollover' ? 'if nothing passes, the Treasury rolls into the next session' : 'if nothing passes, the Treasury lapses') },
};
interface Proposal { id: string; author: PlayerId; alloc: Record<PlayerId, number>; bid: number; at: number; amend?: { param: Param; value: any } }
interface Session { n: number; T: number; order: string[]; authors: Record<string, PlayerId>; approvals: Record<string, PlayerId[]>; passed: string | null; amendPassed: { param: Param; value: any }[]; received: Record<PlayerId, number> }
interface G { session: number; sessions: number; carry: number; con: Record<Param, any>; pending: Partial<Record<Param, any>>; proposals: Proposal[]; ballots: Record<PlayerId, { approve: string[]; amend: string[]; locked: boolean }>; history: Session[] }
const g = (s: MatchState) => s.game as G;
const T = (s: MatchState) => Number(s.config.treasuryPer) * s.players.length + g(s).carry;

function startSession(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.session++; G.proposals = []; G.ballots = {};
  Object.assign(G.con, G.pending); G.pending = {};
  ctx.setPhase('debate', `Session ${G.session} — Debate`, s.config.debateSec, { round: G.session, hint: `The Treasury holds ${T(s)} credits this session.` });
}

function resolve(ctx: Ctx) {
  const s = ctx.state, G = g(s), n = s.players.length, tr = T(s);
  for (const p of s.players) if (!G.ballots[p.id]) G.ballots[p.id] = { approve: [], amend: [], locked: true };
  const approvals: Record<string, PlayerId[]> = {};
  for (const pr of G.proposals) approvals[pr.id] = s.players.filter((p) => G.ballots[p.id].approve.includes(pr.id)).map((p) => p.id);
  const ps = G.proposals.slice();
  const order = G.con.agenda === 'bid' ? ps.sort((a, b) => b.bid - a.bid || a.at - b.at)
    : G.con.agenda === 'poorest' ? ps.sort((a, b) => cr(s, a.author) - cr(s, b.author) || a.at - b.at)
    : ctx.shuffle(ps);
  const need = Math.floor((n * G.con.quota) / 100) + 1;
  const passed = order.find((p) => approvals[p.id].length >= need) ?? null;
  const received: Record<PlayerId, number> = {};
  G.carry = 0;
  if (passed) for (const [pid, v] of Object.entries(passed.alloc)) { if (v > 0) { mint(s.ledger, `p:${pid}`, 'cr', v); received[pid] = v; } }
  else if (G.con.fallback === 'equal') { const each = Math.floor(tr / n); for (const p of s.players) if (each > 0) { mint(s.ledger, `p:${p.id}`, 'cr', each); received[p.id] = each; } G.carry = tr - each * n; }
  else if (G.con.fallback === 'rollover') G.carry = tr;
  // Amendments: two thirds of all members; strongest per parameter wins.
  const amendPassed: Session['amendPassed'] = [];
  const byParam: Record<string, { p: Proposal; votes: number }> = {};
  for (const pr of G.proposals) if (pr.amend) {
    const votes = s.players.filter((p) => G.ballots[p.id].amend.includes(pr.id)).length;
    if (votes * 3 >= n * 2 && (!byParam[pr.amend.param] || votes > byParam[pr.amend.param].votes)) byParam[pr.amend.param] = { p: pr, votes };
  }
  for (const { p } of Object.values(byParam)) { G.pending[p.amend!.param] = p.amend!.value; amendPassed.push(p.amend!); }
  G.history.push({ n: G.session, T: tr, order: order.map((p) => p.id), authors: Object.fromEntries(G.proposals.map((p) => [p.id, p.author])), approvals, passed: passed?.id ?? null, amendPassed, received });
  ctx.log(passed ? `Session ${G.session}: ${nm(s, passed.author)}’s proposal passed with ${approvals[passed.id].length} of ${n} votes.` : `Session ${G.session}: no proposal reached the quota (${need} votes). Fallback: ${G.con.fallback}.`, 'public', 'reveal');
  for (const a of amendPassed) ctx.log(`Amendment ratified — from next session, ${PARAMS[a.param].text(a.value)}.`, 'public', 'council');
  ctx.emit(`session_end:${G.session}`);
}

export const throne: GameModule = {
  id: 'throne', title: 'The Empty Throne', chamber: 'The Symmetrical Council Hall',
  tagline: 'Nobody sits on the throne. Whoever writes the rules of the council does not need to.',
  minPlayers: 4, maxPlayers: 16, duration: '25–45 min', ideal: 7,
  skills: ['Institutional reasoning', 'Negotiation', 'Political strategy'],
  rulesShort: [
    'Over six sessions the council distributes a Treasury of 10 credits per member, plus any rollover.',
    'Each session, every member may table one distribution (no negative shares, no share above the maximum), with an agenda bid, and optionally one constitutional amendment.',
    'Ballots are secret: approve any proposals you like. Proposals are taken in agenda order, and the first to win more than the quota of all members passes. If none passes, the fallback applies.',
    'An amendment needs two thirds of all members and takes effect next session. The quota, maximum share, fee, agenda order and fallback are all amendable; the fairness constraints are not.',
    'Ballots are published after each session, so contracts can depend on them. Most credits at the end wins.',
  ],
  defaultConfig: { sessions: 6, treasuryPer: 10, startCredits: 10, debateSec: 120, proposeSec: 75, voteSec: 50, revealSec: 12, timeScale: 1, allowDirectTransfer: true },
  configFields: [
    { key: 'sessions', label: 'Sessions', type: 'number', min: 3, max: 10 },
    { key: 'debateSec', label: 'Debate (s)', type: 'number', min: 30, max: 600, step: 15 },
  ],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) {
    const s = ctx.state;
    s.game = { session: 0, sessions: s.config.sessions, carry: 0, con: { quota: 50, maxShare: 35, fee: 2, agenda: 'bid', fallback: 'equal' }, pending: {}, proposals: [], ballots: {}, history: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
    startSession(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'debate') ctx.setPhase('propose', `Session ${G.session} — Tabling proposals`, s.config.proposeSec, { round: G.session, hint: 'Table at most one distribution (and optionally one amendment). Mark ready when done.' });
    else if (s.phase.key === 'propose') ctx.setPhase('vote', `Session ${G.session} — Secret ballot`, s.config.voteSec, { round: G.session, readyAdvance: false, hint: 'Approve any proposals and amendments you support, then lock your ballot.' });
    else if (s.phase.key === 'vote') { resolve(ctx); ctx.setPhase('reveal', `Session ${G.session} — The record`, s.config.revealSec, { round: G.session }); }
    else if (G.session >= G.sessions) ctx.finish(); else startSession(ctx);
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s), n = s.players.length, tr = T(s);
    if (a?.type === 'propose') {
      phaseGuard(s, 'propose', 'Proposals are tabled in the tabling phase.');
      if (G.proposals.some((p) => p.author === by)) fail('You have already tabled a proposal this session.');
      const alloc: Record<string, number> = {};
      let sum = 0;
      for (const p of s.players) { const v = int(a.alloc?.[p.id] ?? 0, 0, tr, `Share for ${p.name}`); if (v * 100 > G.con.maxShare * tr) fail(`No member may receive more than ${G.con.maxShare}% (${Math.floor((G.con.maxShare * tr) / 100)}).`); alloc[p.id] = v; sum += v; }
      if (sum !== tr) fail(`The shares must add up to exactly ${tr}.`);
      const bid = int(a.bid ?? G.con.fee, G.con.fee, 1000, 'Agenda bid');
      if (cr(s, by) < bid) fail('You cannot afford that agenda bid.');
      if (bid > 0) ctx.burn(by, 'cr', bid);
      let amend: Proposal['amend'];
      if (a.param && a.param !== 'none') {
        const P = PARAMS[a.param as Param]; if (!P) fail('Unknown parameter.');
        const val = P.values.find((v) => String(v) === String(a.value)); if (val === undefined) fail('That value is outside the constitution’s permitted range.');
        if (G.con[a.param as Param] === val) fail('That is already the rule.');
        amend = { param: a.param, value: val };
      }
      G.proposals.push({ id: `P${G.session}.${G.proposals.length + 1}`, author: by, alloc, bid, at: s.now, amend });
      ctx.log(`${nm(s, by)} tabled a proposal (agenda bid ${bid})${amend ? ' with an amendment' : ''}.`, 'public', 'council');
      return;
    }
    if (a?.type === 'ballot') {
      phaseGuard(s, 'vote', 'Ballots are cast in the secret ballot.');
      if (G.ballots[by]?.locked) fail('Your ballot is locked.');
      const ids = new Set(G.proposals.map((p) => p.id));
      const approve = (Array.isArray(a.approve) ? a.approve : []).filter((x: string) => ids.has(x));
      const amend = (Array.isArray(a.amend) ? a.amend : []).filter((x: string) => G.proposals.some((p) => p.id === x && p.amend));
      G.ballots[by] = { approve, amend, locked: a.lock !== false };
      void n; return;
    }
    fail('Unknown action.');
  },
  phaseComplete: (s) => s.phase.key === 'vote' && allLocked(s, g(s).ballots),
  view(s, viewer, reveal) {
    const G = g(s);
    return { session: G.session, con: G.con, pending: G.pending, treasury: T(s), proposals: G.proposals, history: G.history, submitted: s.phase.key === 'vote' ? submittedMap(s, G.ballots) : {}, myBallot: viewer ? G.ballots[viewer] : undefined, ballots: reveal ? G.ballots : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), tr = T(s), last = G.history.at(-1);
    const players = s.players;
    const blocks: Board['blocks'] = [
      { t: 'stats', items: [{ label: 'Session', value: `${G.session} / ${G.sessions}` }, { label: 'Treasury', value: tr, accent: true }, { label: 'Quota', value: `> ${G.con.quota}%`, sub: `${Math.floor((players.length * G.con.quota) / 100) + 1} votes needed` }, { label: 'Max share', value: `${G.con.maxShare}%`, sub: `${Math.floor((G.con.maxShare * tr) / 100)} credits` }, ...(viewer ? [{ label: 'Your credits', value: cr(s, viewer), accent: true }] : [])] },
      { t: 'cards', title: 'The constitution', items: [
        ...(Object.keys(PARAMS) as Param[]).map((k) => ({ title: PARAMS[k].label, body: PARAMS[k].text(G.con[k]) + (G.pending[k] !== undefined ? ` — amended from next session: ${PARAMS[k].text(G.pending[k])}` : ''), badges: G.pending[k] !== undefined ? ['amended'] : [] })),
        { title: 'Immutable', body: 'No exclusion from voting or proposing · no negative shares · maximum share ≤ 45% · quota between a majority and two thirds · amendments need two thirds of all members and wait one session.', tone: 'gold' as const },
      ] },
    ];
    if (s.phase.key === 'propose' && viewer && !reveal && !G.proposals.some((p) => p.author === viewer)) {
      blocks.push({ t: 'form', id: `prop${G.session}`, title: 'Table a distribution', note: `Shares must total exactly ${tr}; none above ${Math.floor((G.con.maxShare * tr) / 100)}. The agenda bid (at least the fee of ${G.con.fee}) is destroyed${G.con.agenda === 'bid' ? ' and sets the voting order' : ''}.`, submit: 'Table proposal', action: { type: 'propose' },
        fields: [
          { name: 'alloc', label: 'Allocation', type: 'allocation', total: tr, options: players.map((p) => ({ value: p.id, label: p.name + (p.id === viewer ? ' (you)' : '') })) },
          { name: 'bid', label: 'Agenda bid', type: 'number', min: G.con.fee, default: G.con.fee },
          { name: 'param', label: 'Amendment (optional)', type: 'select', default: 'none', options: [{ value: 'none', label: 'No amendment' }, ...(Object.keys(PARAMS) as Param[]).map((k) => ({ value: k, label: PARAMS[k].label }))] },
          { name: 'value', label: 'New value', type: 'select', options: Array.from(new Set(Object.values(PARAMS).flatMap((p) => p.values))).map((v) => ({ value: String(v), label: String(v) })) },
        ] });
    }
    if (G.proposals.length) blocks.push({ t: 'table', title: `Proposals tabled — session ${G.session}`, columns: ['Id', 'Author', 'Bid', ...players.map((p) => p.name.slice(0, 8)), 'Amendment'], rows: G.proposals.map((p) => [p.id, nm(s, p.author), p.bid, ...players.map((x) => p.alloc[x.id] ?? 0), p.amend ? `${PARAMS[p.amend.param].label} → ${p.amend.value}` : '—']), highlight: G.proposals.map((p, i) => (p.author === viewer ? i : -1)).filter((i) => i >= 0) });
    if (s.phase.key === 'vote' && viewer && !reveal) {
      const mine = G.ballots[viewer];
      blocks.push({ t: 'form', id: `bal${G.session}`, title: 'Secret ballot', note: mine?.locked ? 'Your ballot is locked.' : 'Approve as many proposals as you like. Approving several is how you make a quota reachable.', submit: 'Cast and lock ballot', action: { type: 'ballot', lock: true }, disabled: !!mine?.locked,
        fields: [
          { name: 'approve', label: 'Approve distributions', type: 'multiselect', options: G.proposals.map((p) => ({ value: p.id, label: `${p.id} by ${nm(s, p.author)}` })), default: mine?.approve ?? [] },
          { name: 'amend', label: 'Ratify amendments', type: 'multiselect', options: G.proposals.filter((p) => p.amend).map((p) => ({ value: p.id, label: `${PARAMS[p.amend!.param].label} → ${p.amend!.value}` })), default: mine?.amend ?? [] },
        ] });
    }
    if (last && (s.phase.key === 'reveal' || reveal || s.phase.key === 'debate')) blocks.push({ t: 'text', title: `Session ${last.n} record`, text: last.passed ? `Passed: ${last.passed} (${last.approvals[last.passed].length} approvals). Voting order was ${last.order.join(' → ') || '—'}. Received: ${Object.entries(last.received).map(([p, v]) => `${nm(s, p)} ${v}`).join(', ')}.` : `Nothing passed. ${Object.entries(last.received).length ? 'Fallback shares paid.' : 'No shares paid.'}` });
    if (G.history.length) blocks.push({ t: 'table', title: 'Ballot record (public after each session)', columns: ['Session', 'Proposal', 'Author', 'Approvals', 'Approved by'], rows: G.history.flatMap((h) => Object.entries(h.approvals).map(([id, who]) => [h.n, id + (h.passed === id ? ' ✓' : ''), nm(s, h.authors[id]), who.length, who.map((w) => nm(s, w)).join(', ')])) });
    return { blocks };
  },
  facts: {
    approved: { label: 'Player approved the proposal by author in session', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'author', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => { const h = g(s).history.find((x) => x.n === Number(a.round)); if (!h) return undefined; const id = Object.keys(h.approvals).find((k) => k.startsWith(`P${a.round}.`) && authorOf(s, k) === a.author); return id ? h.approvals[id].includes(String(a.player)) : false; } },
    passedAuthor: { label: 'Author of the passed proposal in session', type: 'string', args: [{ name: 'round', type: 'round' }], eval: (s, a) => { const h = g(s).history.find((x) => x.n === Number(a.round)); return h ? (h.passed ? authorOf(s, h.passed) : 'none') : undefined; } },
    received: { label: 'Credits received by player in session', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => g(s).history.find((x) => x.n === Number(a.round))?.received[String(a.player)] ?? (g(s).history.some((x) => x.n === Number(a.round)) ? 0 : undefined) },
  },
  eventCatalog: (s) => Array.from({ length: g(s).sessions }, (_, i) => i + 1).filter((n) => n >= g(s).session && !s.emitted.includes(`session_end:${n}`)).map((n) => ({ key: `session_end:${n}`, label: `End of session ${n}` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, cr(s, p.id)])),
  finalize: (s) => rankScores(s, throne.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'share' : 'takes'} the council with ${top} credits.`),
  highlights(s) {
    const G = g(s), out: string[] = [];
    const failed = G.history.filter((h) => !h.passed).length;
    out.push(`${G.history.length - failed} of ${G.history.length} sessions passed a distribution.`);
    const amends = G.history.flatMap((h) => h.amendPassed.map((a) => `session ${h.n}: ${PARAMS[a.param].label} → ${a.value}`));
    if (amends.length) out.push(`Constitution amended — ${amends.join('; ')}.`);
    const authors: Record<string, number> = {}; for (const h of G.history) if (h.passed) { const a = authorOf(s, h.passed); authors[a] = (authors[a] ?? 0) + 1; }
    const top = Object.entries(authors).sort((a, b) => b[1] - a[1])[0];
    if (top) out.push(`${nm(s, top[0])} authored ${top[1]} passed distribution(s).`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s), tr = T(s), n = s.players.length;
    if (s.phase.key === 'propose' && !G.proposals.some((p) => p.author === me) && rand() < 0.7) {
      const max = Math.floor((G.con.maxShare * tr) / 100); const alloc: Record<string, number> = {}; let left = tr;
      // Others in random order: a fixed seat order here would short the last seat in every QA proposal.
      const others = s.players.map((p) => p.id).filter((p) => p !== me).map((p) => [rand(), p] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
      const order = [me, ...others];
      for (const p of order) { const v = Math.min(max, left, p === me ? max : Math.ceil(tr / n)); alloc[p] = v; left -= v; }
      for (const p of order) { if (!left) break; const add = Math.min(max - alloc[p], left); alloc[p] += add; left -= add; }
      return [{ type: 'propose', alloc, bid: G.con.fee, param: rand() < 0.3 ? 'quota' : 'none', value: 60 }];
    }
    if (s.phase.key === 'vote' && !G.ballots[me]?.locked) return [{ type: 'ballot', approve: G.proposals.filter((p) => p.alloc[me] >= tr / n - 1 || rand() < 0.3).map((p) => p.id), amend: G.proposals.filter((p) => p.amend && rand() < 0.5).map((p) => p.id), lock: true }];
    return [];
  },
};
const authorOf = (s: MatchState, id: string) => { for (const h of g(s).history) if (h.authors[id]) return h.authors[id]; return ''; };
