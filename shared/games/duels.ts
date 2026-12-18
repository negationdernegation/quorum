// THE DUEL SYSTEM — three dedicated two-player formats (the Mirror Protocol is the fourth).
// Every duel reads config.variant (0, 1, 2, …): best-of series replay with altered initial
// conditions, so players must adapt rather than memorise an opening.
import type { Ctx } from '../engine/core';
import { bal, burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { cr, fail, int, joinNames, nm, phaseGuard, rankScores } from './kit';

const opp = (s: MatchState, p: PlayerId) => s.players.find((x) => x.id !== p)!.id;
const v = (s: MatchState) => Number(s.config.variant ?? 0);

// ───────────── The Attrition Ledger: hidden-reserve all-pay auction ─────────────
interface AG { round: number; tracts: number[]; bids: Record<PlayerId, number | null>; won: Record<PlayerId, number[]>; log: { round: number; value: number; winner: PlayerId | null; margin: string }[]; reserve: number }
const ag = (s: MatchState) => s.game as AG;
export const attrition: GameModule = {
  id: 'attrition', title: 'The Attrition Ledger', chamber: 'The Siege Room', duel: true,
  tagline: 'Both bids are paid. Only one of you gets the land.',
  minPlayers: 2, maxPlayers: 2, duration: '10–15 min', skills: ['Strategic sacrifice', 'Hidden commitments', 'Inference'],
  rulesShort: [
    'Nine tracts are contested one at a time. The value of the current tract is public; the order of the rest is not.',
    'Both players bid secretly from a private reserve. The higher bid takes the tract — and BOTH bids are spent. A tie wastes the tract.',
    'You learn only who won and whether the margin was narrow (≤ 3), clear (4–10) or crushing (> 10). Your opponent’s reserve stays hidden; infer it.',
    'Most tract value wins; ties are broken by the reserve remaining.',
  ],
  defaultConfig: { bidSec: 30, timeScale: 1 },
  configFields: [{ key: 'bidSec', label: 'Bid time (s)', type: 'number', min: 10, max: 120, step: 5 }],
  resources: () => [{ key: 'rs', label: 'Reserve', kind: 'currency', visibility: 'private', transferable: false }],
  scoresPublic: false,
  setup(ctx) {
    const s = ctx.state, V = v(s);
    const sets = [[1, 2, 3, 4, 5, 6, 7, 8, 9], [2, 3, 5, 7, 11, 13, 17, 19, 23], [1, 1, 2, 3, 5, 8, 13, 21, 34]];
    const reserve = [100, 80, 130][V % 3];
    s.game = { round: 0, tracts: ctx.shuffle(sets[V % 3]), bids: {}, won: {}, log: [], reserve } as AG;
    for (const p of s.players) { ctx.mint(p.id, 'rs', reserve); ag(s).won[p.id] = []; }
    nextTract(ctx);
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = ag(s), [a, b] = s.players.map((p) => p.id), val = G.tracts[G.round - 1];
    const ba = G.bids[a] ?? 0, bb = G.bids[b] ?? 0;
    for (const [p, x] of [[a, ba], [b, bb]] as const) if (x > 0) burn(s.ledger, `p:${p}`, 'rs', x);
    const winner = ba === bb ? null : ba > bb ? a : b, d = Math.abs(ba - bb);
    if (winner) G.won[winner].push(val);
    const margin = !winner ? 'tie' : d <= 3 ? 'narrow' : d <= 10 ? 'clear' : 'crushing';
    G.log.push({ round: G.round, value: val, winner, margin });
    ctx.log(`Tract ${G.round} (value ${val}): ${winner ? `${nm(s, winner)} wins — ${margin} margin` : 'tied — wasted'}.`, 'public', 'reveal');
    ctx.emit(`tract:${G.round}`);
    if (G.round >= G.tracts.length) ctx.finish(); else nextTract(ctx);
  },
  action(ctx, by, a) {
    const s = ctx.state, G = ag(s);
    if (a?.type !== 'bid') fail('Unknown action.');
    phaseGuard(s, 'bid');
    if (G.bids[by] != null) fail('Your bid is sealed.');
    G.bids[by] = int(a.amount, 0, bal(s.ledger, `p:${by}`, 'rs'), 'Bid');
  },
  phaseComplete: (s) => s.phase.key === 'bid' && s.players.every((p) => ag(s).bids[p.id] != null || !p.active),
  view: (s, viewer, reveal) => ({ round: ag(s).round, value: ag(s).tracts[ag(s).round - 1], log: ag(s).log, won: ag(s).won, submitted: Object.fromEntries(s.players.map((p) => [p.id, ag(s).bids[p.id] != null ? 'locked' : 'none'])), tracts: reveal ? ag(s).tracts : undefined }),
  ui(s, viewer, reveal): Board {
    const G = ag(s), val = G.tracts[G.round - 1];
    const sum = (p: string) => G.won[p].reduce((x, y) => x + y, 0);
    const blocks: Board['blocks'] = [
      { t: 'stats', items: [{ label: 'Tract', value: `${G.round} / ${G.tracts.length}` }, { label: 'Value at stake', value: val, accent: true }, { label: 'Values still unseen', value: G.tracts.slice(G.round).length }, ...(viewer ? [{ label: 'Your reserve (private)', value: bal(s.ledger, `p:${viewer}`, 'rs'), accent: true }] : []), ...s.players.map((p) => ({ label: `${p.name} holds`, value: sum(p.id) }))] },
    ];
    if (viewer && !reveal && G.bids[viewer] == null) blocks.push({ t: 'form', id: `bid${G.round}`, title: `Sealed bid for tract ${G.round}`, note: 'Both bids are spent, win or lose.', submit: 'Seal bid', action: { type: 'bid' }, fields: [{ name: 'amount', label: 'Bid', type: 'number', min: 0, max: bal(s.ledger, `p:${viewer}`, 'rs'), default: 0 }] });
    blocks.push({ t: 'table', title: 'Record', columns: ['Tract', 'Value', 'Winner', 'Margin'], rows: G.log.map((r) => [r.round, r.value, r.winner ? nm(s, r.winner) : '—', r.margin]) });
    if (reveal) blocks.push({ t: 'text', text: `Final reserves: ${s.players.map((p) => `${p.name} ${bal(s.ledger, `p:${p.id}`, 'rs')}`).join(', ')}.` });
    return { blocks };
  },
  facts: { tractWinner: { label: 'Winner of tract', type: 'string', args: [{ name: 'round', type: 'round' }], eval: (s, a) => { const r = ag(s).log.find((x) => x.round === Number(a.round)); return r ? r.winner ?? 'none' : undefined; } } },
  eventCatalog: (s) => ag(s).tracts.map((_, i) => i + 1).filter((n) => n >= ag(s).round && !s.emitted.includes(`tract:${n}`)).map((n) => ({ key: `tract:${n}`, label: `Tract ${n} settles` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, ag(s).won[p.id].reduce((x, y) => x + y, 0) * 1000 + bal(s.ledger, `p:${p.id}`, 'rs')])),
  finalize(s) {
    const r = rankScores(s, attrition.scores(s), (w) => `${joinNames(s, w)} ${w.length > 1 ? 'share' : 'holds'} the field.`);
    r.scores = Object.fromEntries(Object.entries(r.scores).map(([p, x]) => [p, Math.floor(x / 1000)]));
    r.ranking = r.ranking.map((x) => ({ ...x, score: Math.floor(x.score / 1000) }));
    return r;
  },
  highlights: (s) => [`Tract order was ${ag(s).tracts.join(', ')}.`, ...s.players.map((p) => `${p.name} won ${ag(s).won[p.id].length} tracts and kept ${bal(s.ledger, `p:${p.id}`, 'rs')} reserve.`)],
  qa: (s, me, rand) => (s.phase.key === 'bid' && ag(s).bids[me] == null ? [{ type: 'bid', amount: Math.floor(rand() * Math.min(25, bal(s.ledger, `p:${me}`, 'rs') + 1)) }] : []),
};
function nextTract(ctx: Ctx) { const s = ctx.state, G = ag(s); G.round++; G.bids = {}; ctx.setPhase('bid', `Tract ${G.round} — value ${G.tracts[G.round - 1]}`, s.config.bidSec, { round: G.round, readyAdvance: false }); }

// ───────────── The Assertion: claims about a hidden sum, raise or call ─────────────
interface SG { round: number; rounds: number; cards: Record<PlayerId, number>; max: number; turn: PlayerId; claim: { by: PlayerId; x: number } | null; raises: number; log: { round: number; cards: Record<PlayerId, number>; claim: number | null; by: PlayerId | null; caller: PlayerId | null; winner: PlayerId; pot: number }[] }
const sg = (s: MatchState) => s.game as SG;
function deal(ctx: Ctx) {
  const s = ctx.state, G = sg(s);
  G.round++; G.claim = null; G.raises = 0;
  G.turn = s.players[(G.round + v(s)) % 2].id;
  for (const p of s.players) { G.cards[p.id] = 1 + ctx.int(G.max); ctx.record({ kind: 'card', title: `Your card — round ${G.round}`, catalog: `Card · round ${G.round}`, body: `Your card this round is ${G.cards[p.id]}.`, originalHolder: p.id, holders: [p.id], catalogPublic: true }); }
  ctx.setPhase('turn', `Round ${G.round} — ${nm(s, G.turn)} to speak`, s.config.turnSec, { round: G.round, readyAdvance: false });
}
function settle(ctx: Ctx, caller: PlayerId | null) {
  const s = ctx.state, G = sg(s), sum = Object.values(G.cards).reduce((a, b) => a + b, 0), pot = 2 + G.raises;
  let winner: PlayerId;
  if (!G.claim) winner = opp(s, G.turn); // opening player passed: concedes the base pot
  else winner = sum >= G.claim.x ? G.claim.by : (caller ?? opp(s, G.claim.by));
  mint(s.ledger, `p:${winner}`, 'cr', pot);
  G.log.push({ round: G.round, cards: { ...G.cards }, claim: G.claim?.x ?? null, by: G.claim?.by ?? null, caller, winner, pot });
  ctx.log(`Round ${G.round}: cards ${s.players.map((p) => `${p.name} ${G.cards[p.id]}`).join(', ')} (sum ${sum}). ${G.claim ? `Claim “at least ${G.claim.x}” was ${sum >= G.claim.x ? 'TRUE' : 'FALSE'}.` : 'No claim.'} ${nm(s, winner)} takes ${pot}.`, 'public', 'reveal');
  ctx.emit(`round_end:${G.round}`);
  if (G.round >= G.rounds) ctx.finish(); else deal(ctx);
}
export const assertion: GameModule = {
  id: 'assertion', title: 'The Assertion', chamber: 'The Whispering Gallery', duel: true,
  tagline: 'Say what the sum is. Or say that they are lying.',
  minPlayers: 2, maxPlayers: 2, duration: '10–20 min', skills: ['Bluffing', 'Probability', 'Pattern recognition'],
  rulesShort: [
    'Each round both players privately receive a card from 1 to 9 (the range changes between games in a series).',
    'Players take turns. On your turn, either claim “our two cards sum to at least X” (higher than the standing claim), or call the standing claim.',
    'On a call, the cards are revealed: if the claim holds, the claimant takes the pot; otherwise the caller does. The pot is 2 plus one per claim made. Taking too long on your turn counts as a call.',
    'Eight rounds. Most credits wins.',
  ],
  defaultConfig: { rounds: 8, turnSec: 30, timeScale: 1 },
  configFields: [{ key: 'rounds', label: 'Rounds', type: 'number', min: 4, max: 15 }],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) { const s = ctx.state; s.game = { round: 0, rounds: s.config.rounds, cards: {}, max: [9, 12, 6][v(s) % 3], turn: s.players[0].id, claim: null, raises: 0, log: [] } as SG; deal(ctx); },
  onPhaseEnd(ctx) { const G = sg(ctx.state); settle(ctx, G.claim ? opp(ctx.state, G.claim.by) : null); },
  action(ctx, by, a) {
    const s = ctx.state, G = sg(s);
    phaseGuard(s, 'turn');
    if (G.turn !== by) fail('It is not your turn.');
    if (a?.type === 'claim') {
      const x = int(a.x, (G.claim?.x ?? 1) + 1, 2 * G.max, 'Claim');
      G.claim = { by, x }; G.raises++; G.turn = opp(s, by);
      ctx.log(`${nm(s, by)} claims: “the sum is at least ${x}”.`, 'public', 'claim', undefined, [by]);
      ctx.setPhase('turn', `Round ${G.round} — ${nm(s, G.turn)} to answer “at least ${x}”`, s.config.turnSec, { round: G.round, readyAdvance: false });
      return;
    }
    if (a?.type === 'call') { if (!G.claim) fail('There is no claim to call.'); ctx.log(`${nm(s, by)} calls.`, 'public', 'claim'); settle(ctx, by); return; }
    fail('Unknown action.');
  },
  view: (s, viewer, reveal) => ({ round: sg(s).round, claim: sg(s).claim, turn: sg(s).turn, myCard: viewer ? sg(s).cards[viewer] : undefined, log: sg(s).log, max: sg(s).max, cards: reveal ? sg(s).cards : undefined }),
  ui(s, viewer, reveal): Board {
    const G = sg(s), mine = viewer ? G.cards[viewer] : undefined;
    const blocks: Board['blocks'] = [{ t: 'stats', items: [{ label: 'Round', value: `${G.round} / ${G.rounds}` }, ...(mine != null ? [{ label: 'Your card', value: mine, accent: true, sub: `cards run 1–${G.max}` }] : []), { label: 'Standing claim', value: G.claim ? `≥ ${G.claim.x}` : '—', sub: G.claim ? `by ${nm(s, G.claim.by)}` : undefined }, { label: 'Pot', value: 2 + G.raises }, { label: 'To speak', value: nm(s, G.turn) }, ...s.players.map((p) => ({ label: p.name, value: cr(s, p.id) }))] }];
    if (viewer && !reveal && s.phase.key === 'turn' && G.turn === viewer) {
      blocks.push({ t: 'row', blocks: [
        { t: 'form', id: `c${G.round}-${G.raises}`, title: 'Claim', submit: 'Assert', action: { type: 'claim' }, fields: [{ name: 'x', label: 'The sum is at least', type: 'number', min: (G.claim?.x ?? 1) + 1, max: 2 * G.max, default: Math.max((G.claim?.x ?? 1) + 1, (mine ?? 0) + Math.ceil(G.max / 2)) }] },
        ...(G.claim ? [{ t: 'form' as const, id: `call${G.round}-${G.raises}`, title: 'Call', note: `You hold ${mine}. They need ${Math.max(0, G.claim.x - (mine ?? 0))} or more.`, submit: 'Call the claim', action: { type: 'call' }, fields: [] }] : []),
      ] });
    }
    blocks.push({ t: 'table', title: 'Record', columns: ['Round', ...s.players.map((p) => p.name), 'Claim', 'Called by', 'Winner', 'Pot'], rows: G.log.map((r) => [r.round, ...s.players.map((p) => r.cards[p.id]), r.claim ? `≥${r.claim} (${r.by ? nm(s, r.by) : ''})` : '—', r.caller ? nm(s, r.caller) : '—', nm(s, r.winner), r.pot]) });
    return { blocks };
  },
  facts: {},
  eventCatalog: (s) => Array.from({ length: sg(s).rounds }, (_, i) => i + 1).filter((n) => n >= sg(s).round && !s.emitted.includes(`round_end:${n}`)).map((n) => ({ key: `round_end:${n}`, label: `End of round ${n}` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, cr(s, p.id)])),
  finalize: (s) => rankScores(s, assertion.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'share' : 'takes'} the gallery with ${top}.`),
  highlights: (s) => { const L = sg(s).log; const bluffs = L.filter((r) => r.claim && Object.values(r.cards).reduce((a, b) => a + b, 0) < r.claim).length; return [`${bluffs} of ${L.length} final claims were false.`]; },
  qa(s, me, rand) {
    const G = sg(s); if (s.phase.key !== 'turn' || G.turn !== me) return [];
    const exp = G.cards[me] + (G.max + 1) / 2;
    if (G.claim && (G.claim.x > exp + 1 || rand() < 0.3)) return [{ type: 'call' }];
    return [{ type: 'claim', x: Math.min(2 * G.max, (G.claim?.x ?? Math.floor(exp) - 2) + 1) }];
  },
};

// ───────────── The Ultimatum Chamber: bargaining over private outside options ─────────────
interface UG { round: number; rounds: number; pot: number; outside: Record<PlayerId, number>; proposer: PlayerId; offer: number | null; response: boolean | null; log: { round: number; proposer: PlayerId; offer: number | null; accepted: boolean; outside: Record<PlayerId, number>; paid: Record<PlayerId, number> }[] }
const ug = (s: MatchState) => s.game as UG;
function uround(ctx: Ctx) {
  const s = ctx.state, G = ug(s);
  G.round++; G.offer = null; G.response = null; G.proposer = s.players[(G.round + v(s)) % 2].id;
  for (const p of s.players) { G.outside[p.id] = ctx.int(Math.floor(G.pot / 2)); ctx.record({ kind: 'outside', title: `Your outside option — round ${G.round}`, catalog: `Outside option · round ${G.round}`, body: `If no deal is struck this round, you receive ${G.outside[p.id]}.`, originalHolder: p.id, holders: [p.id], catalogPublic: true }); }
  ctx.setPhase('talk', `Round ${G.round} — Negotiation (${nm(s, G.proposer)} proposes)`, s.config.talkSec, { round: G.round, hint: 'Talk, seal commitments, then the proposer makes one final offer.' });
}
export const ultimatum: GameModule = {
  id: 'ultimatum', title: 'The Ultimatum Chamber', chamber: 'The Narrow Room', duel: true,
  tagline: 'One offer. One answer. And neither of you knows what the other can walk away with.',
  minPlayers: 2, maxPlayers: 2, duration: '10–20 min', skills: ['Bargaining', 'Credible commitment', 'Private information'],
  rulesShort: [
    'Six rounds; the proposer alternates. Each round there is a pot of 12 (it changes between games in a series).',
    'Both players privately learn their outside option for the round — what they get if no deal is struck.',
    'After negotiation, the proposer makes one offer: how much of the pot goes to the responder. The responder accepts (the pot is split as offered) or rejects (both take their outside options).',
    'Sealed commitments (“I will reject anything under 5”) and contracts are allowed. Most credits wins.',
  ],
  defaultConfig: { rounds: 6, talkSec: 60, offerSec: 30, replySec: 30, timeScale: 1, allowDirectTransfer: true },
  configFields: [{ key: 'talkSec', label: 'Negotiation (s)', type: 'number', min: 15, max: 300, step: 5 }],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true }],
  setup(ctx) { const s = ctx.state; s.game = { round: 0, rounds: s.config.rounds, pot: [12, 10, 16][v(s) % 3], outside: {}, proposer: s.players[0].id, offer: null, response: null, log: [] } as UG; uround(ctx); },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = ug(s);
    if (s.phase.key === 'talk') ctx.setPhase('offer', `Round ${G.round} — ${nm(s, G.proposer)} makes the offer`, s.config.offerSec, { round: G.round, readyAdvance: false });
    else if (s.phase.key === 'offer' && G.offer != null) ctx.setPhase('reply', `Round ${G.round} — ${nm(s, opp(s, G.proposer))} answers an offer of ${G.offer}`, s.config.replySec, { round: G.round, readyAdvance: false });
    else {
      const resp = opp(s, G.proposer), accepted = G.offer != null && G.response === true;
      const paid: Record<string, number> = accepted ? { [G.proposer]: G.pot - G.offer!, [resp]: G.offer! } : { ...G.outside };
      for (const [p, x] of Object.entries(paid)) if (x > 0) mint(s.ledger, `p:${p}`, 'cr', x);
      G.log.push({ round: G.round, proposer: G.proposer, offer: G.offer, accepted, outside: { ...G.outside }, paid });
      ctx.log(`Round ${G.round}: ${G.offer == null ? 'no offer was made' : `offer of ${G.offer} ${accepted ? 'ACCEPTED' : 'REJECTED'}`}. Outside options were ${s.players.map((p) => `${p.name} ${G.outside[p.id]}`).join(', ')}.`, 'public', 'reveal');
      ctx.emit(`round_end:${G.round}`);
      if (G.round >= G.rounds) ctx.finish(); else uround(ctx);
    }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = ug(s);
    if (a?.type === 'offer') { phaseGuard(s, 'offer'); if (by !== G.proposer) fail('Only the proposer offers.'); if (G.offer != null) fail('The offer stands.'); G.offer = int(a.amount, 0, G.pot, 'Offer'); return; }
    if (a?.type === 'reply') { phaseGuard(s, 'reply'); if (by === G.proposer) fail('The responder answers.'); G.response = a.accept === true || a.accept === 'yes'; return; }
    fail('Unknown action.');
  },
  phaseComplete: (s) => (s.phase.key === 'offer' && ug(s).offer != null) || (s.phase.key === 'reply' && ug(s).response != null),
  view: (s, viewer, reveal) => ({ round: ug(s).round, pot: ug(s).pot, proposer: ug(s).proposer, offer: ug(s).offer, myOutside: viewer ? ug(s).outside[viewer] : undefined, log: ug(s).log, outside: reveal ? ug(s).outside : undefined }),
  ui(s, viewer, reveal): Board {
    const G = ug(s);
    const blocks: Board['blocks'] = [{ t: 'stats', items: [{ label: 'Round', value: `${G.round} / ${G.rounds}` }, { label: 'Pot', value: G.pot, accent: true }, { label: 'Proposer', value: nm(s, G.proposer) }, ...(viewer ? [{ label: 'Your outside option (private)', value: G.outside[viewer], accent: true }] : []), ...(G.offer != null ? [{ label: 'Offer on the table', value: G.offer }] : []), ...s.players.map((p) => ({ label: p.name, value: cr(s, p.id) }))] }];
    if (viewer && !reveal && s.phase.key === 'offer' && viewer === G.proposer) blocks.push({ t: 'form', id: `o${G.round}`, title: 'Your one offer', note: `The responder gets what you offer; you keep the rest of ${G.pot}.`, submit: 'Make offer', action: { type: 'offer' }, fields: [{ name: 'amount', label: 'Offer to responder', type: 'number', min: 0, max: G.pot, default: Math.floor(G.pot / 3) }] });
    if (viewer && !reveal && s.phase.key === 'reply' && viewer !== G.proposer) blocks.push({ t: 'form', id: `r${G.round}`, title: `Offer: ${G.offer} of ${G.pot}`, note: `Reject and you receive your outside option (${G.outside[viewer]}).`, submit: 'Answer', action: { type: 'reply' }, fields: [{ name: 'accept', label: 'Your answer', type: 'choice', options: [{ value: 'yes', label: 'Accept' }, { value: 'no', label: 'Reject' }] }] });
    blocks.push({ t: 'table', title: 'Record', columns: ['Round', 'Proposer', 'Offer', 'Answer', ...s.players.map((p) => `${p.name} outside / paid`)], rows: G.log.map((r) => [r.round, nm(s, r.proposer), r.offer ?? '—', r.accepted ? 'accepted' : 'rejected', ...s.players.map((p) => `${r.outside[p.id]} / ${r.paid[p.id] ?? 0}`)]) });
    return { blocks };
  },
  facts: { accepted: { label: 'Offer accepted in round', type: 'boolean', args: [{ name: 'round', type: 'round' }], eval: (s, a) => ug(s).log.find((x) => x.round === Number(a.round))?.accepted }, offered: { label: 'Amount offered in round', type: 'number', args: [{ name: 'round', type: 'round' }], eval: (s, a) => ug(s).log.find((x) => x.round === Number(a.round))?.offer ?? undefined } },
  eventCatalog: (s) => Array.from({ length: ug(s).rounds }, (_, i) => i + 1).filter((n) => n >= ug(s).round && !s.emitted.includes(`round_end:${n}`)).map((n) => ({ key: `round_end:${n}`, label: `End of round ${n}` })),
  scores: (s) => Object.fromEntries(s.players.map((p) => [p.id, cr(s, p.id)])),
  finalize: (s) => rankScores(s, ultimatum.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'share' : 'leaves'} the chamber with ${top}.`),
  highlights: (s) => { const L = ug(s).log; return [`${L.filter((r) => r.accepted).length} of ${L.length} offers accepted. Surplus destroyed by rejections: ${L.filter((r) => !r.accepted).reduce((a, r) => a + ug(s).pot - Object.values(r.paid).reduce((x, y) => x + y, 0), 0)}.`]; },
  qa(s, me, rand) {
    const G = ug(s);
    if (s.phase.key === 'offer' && me === G.proposer && G.offer == null) return [{ type: 'offer', amount: Math.floor(rand() * G.pot * 0.6) }];
    if (s.phase.key === 'reply' && me !== G.proposer) return [{ type: 'reply', accept: (G.offer ?? 0) >= G.outside[me] ? 'yes' : 'no' }];
    return [];
  },
};
