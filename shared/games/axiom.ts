// GAME X — THE FINAL AXIOM (flagship)
// Act I — Premise: each player secretly inscribes one axiom from the public candidates, and
//   secretly converts part of their credits into sigils.
// Act II — Proof: three mirror rounds. Correct predictions earn witnesses (non-transferable).
//   Contracts, trades and coalitions in between.
// Act III — Ratification: players vote for axioms with weight 1 + witnesses. The two most
//   supported INSCRIBED axioms become the scoring law. Only then are inscriptions revealed.
// Nothing new is introduced at the end: the opening's quiet choice decides how everything
// accumulated since will be counted.
import type { Ctx } from '../engine/core';
import { bal, burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { allLocked, cr, fail, int, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

export const AXIOMS: Record<string, { name: string; text: string }> = {
  scarcity: { name: 'Scarcity', text: 'Each sigil is worth 6 instead of 2.' },
  austerity: { name: 'Austerity', text: 'Credits count half; each sigil is worth 1 more.' },
  testimony: { name: 'Testimony', text: 'Each witness is worth 5.' },
  covenant: { name: 'Covenant', text: '+4 for every completed contract you were party to.' },
  inversion: { name: 'Inversion', text: 'The lowest base score gains 15.' },
  equilibrium: { name: 'Equilibrium', text: 'Everyone within 5 of the median final score gains 8.' },
  primacy: { name: 'Primacy', text: 'Each inscriber of a ratified axiom gains 8.' },
  debt: { name: 'Debt', text: 'Each contractual default recorded against you costs 10.' },
};
interface G {
  act: number; round: number; candidates: string[];
  premise: Record<PlayerId, { axiom: string; sigils: number; locked: boolean }>;
  ring: PlayerId[]; subs: Record<PlayerId, { choice: number; predict: number; locked: boolean }>;
  proofs: { round: number; ring: PlayerId[]; subs: Record<PlayerId, { choice: number | null; predict: number | null }>; earned: Record<PlayerId, number>; witnessed: PlayerId[] }[];
  votes: Record<PlayerId, { axioms: string[]; locked: boolean }>;
  ratified: string[]; tally?: Record<string, number>; inscribedCount?: Record<string, number>;
}
const g = (s: MatchState) => s.game as G;
const SIGIL_PRICE = 4;

function score(s: MatchState) {
  const G = g(s), R = new Set(G.ratified), base: Record<string, number> = {};
  for (const p of s.players) {
    const sg = bal(s.ledger, `p:${p.id}`, 'sg'), wt = bal(s.ledger, `p:${p.id}`, 'wt'), c = cr(s, p.id);
    let v = (R.has('austerity') ? Math.floor(c / 2) : c) + sg * ((R.has('scarcity') ? 6 : 2) + (R.has('austerity') ? 1 : 0)) + (R.has('testimony') ? 5 * wt : 0);
    if (R.has('covenant')) v += 4 * s.contracts.filter((k) => k.status === 'completed' && k.parties.includes(p.id)).length;
    if (R.has('debt')) v -= 10 * s.contracts.reduce((a, k) => a + k.defaults.filter((d) => d.party === p.id).length, 0);
    base[p.id] = v;
  }
  const out = { ...base };
  if (R.has('inversion')) { const lo = Math.min(...Object.values(base)); for (const p of s.players) if (base[p.id] === lo) out[p.id] += 15; }
  if (R.has('primacy')) for (const p of s.players) if (R.has(G.premise[p.id]?.axiom)) out[p.id] += 8;
  if (R.has('equilibrium')) { const v = Object.values(out).sort((a, b) => a - b); const med = v[Math.floor(v.length / 2)]; for (const p of s.players) if (Math.abs(out[p.id] - med) <= 5) out[p.id] += 8; }
  return out;
}

function proofRound(ctx: Ctx) {
  const s = ctx.state, G = g(s);
  G.round++; G.subs = {}; G.ring = ctx.shuffle(s.players.map((p) => p.id));
  ctx.setPhase('parley', `Act II — Proof ${G.round - 1} of 3: Parley`, s.config.parleySec, { round: G.round, hint: 'The ring is drawn. Negotiate, trade sigils, bind each other by contract.' });
}

function resolveProof(ctx: Ctx) {
  const s = ctx.state, G = g(s), ring = G.ring, n = ring.length, earned: Record<string, number> = {}, witnessed: PlayerId[] = [];
  const subs: G['proofs'][number]['subs'] = {};
  for (const p of ring) subs[p] = { choice: G.subs[p]?.choice ?? null, predict: G.subs[p]?.predict ?? null };
  for (let i = 0; i < n; i++) {
    const p = ring[i], w = ring[(i - 1 + n) % n], c = subs[p].choice;
    if (c == null) continue;
    if (w !== p && subs[w].predict === c) { earned[w] = (earned[w] ?? 0) + c; mint(s.ledger, `p:${w}`, 'wt', 1); witnessed.push(w); }
    else earned[p] = (earned[p] ?? 0) + c;
  }
  for (const [p, v] of Object.entries(earned)) if (v > 0) mint(s.ledger, `p:${p}`, 'cr', v);
  G.proofs.push({ round: G.round, ring: ring.slice(), subs, earned, witnessed });
  ctx.log(`Proof ${G.round - 1}: ${witnessed.length ? `${witnessed.map((p) => nm(s, p)).join(', ')} read their target and gained a witness` : 'no one was read'}.`, 'public', 'reveal');
  ctx.emit(`proof_end:${G.round - 1}`);
}

export const axiom: GameModule = {
  id: 'axiom', title: 'The Final Axiom', chamber: 'The Chamber of Monoliths',
  tagline: 'The last act brings no new rules. It only decides which of your first choices were law.',
  minPlayers: 2, maxPlayers: 6, duration: '30–60 min', ideal: 4,
  skills: ['Comprehensive strategic intelligence'],
  rulesShort: [
    'Act I — Premise: secretly inscribe one axiom from the five public candidates, and secretly decide how many of your 30 credits to turn into sigils (4 credits each).',
    'Act II — Proof: three rounds in a ring. Choose a number from 1 to 5 and predict the number of the player you watch. You bank your number unless your watcher predicted it; then they bank it and gain a witness. Witnesses cannot be transferred. Negotiate and contract between rounds.',
    'Act III — Ratification: everyone votes for up to two axioms, with weight 1 + witnesses. The two most supported axioms that someone actually inscribed become law. Which axioms were inscribed (but not by whom) is shown before the vote.',
    'Base score: credits + 2 per sigil. Ratified axioms then change the count — Scarcity, Austerity, Testimony, Covenant, Inversion, Equilibrium, Primacy, Debt.',
    'Highest final score wins.',
  ],
  defaultConfig: { startCredits: 30, premiseSec: 60, parleySec: 90, proofSec: 40, ratifySec: 60, timeScale: 1, allowDirectTransfer: true },
  configFields: [{ key: 'parleySec', label: 'Parley (s)', type: 'number', min: 30, max: 600, step: 15 }],
  resources: () => [
    { key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true },
    { key: 'sg', label: 'Sigils', kind: 'token', visibility: 'public', transferable: true },
    { key: 'wt', label: 'Witnesses', kind: 'token', visibility: 'public', transferable: false },
  ],
  setup(ctx) {
    const s = ctx.state;
    const candidates = ctx.shuffle(Object.keys(AXIOMS)).slice(0, 5);
    s.game = { act: 1, round: 0, candidates, premise: {}, ring: [], subs: {}, proofs: [], votes: {}, ratified: [] } as G;
    for (const p of s.players) ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
    ctx.setPhase('premise', 'Act I — Premise', s.config.premiseSec, { round: 0, readyAdvance: false, hint: 'Inscribe an axiom and buy sigils. Both stay secret.' });
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'premise') {
      for (const p of s.players) {
        const pr = G.premise[p.id] ?? { axiom: G.candidates[0], sigils: 0, locked: true };
        G.premise[p.id] = pr;
        const n = Math.min(pr.sigils, Math.floor(cr(s, p.id) / SIGIL_PRICE));
        if (n > 0) { burn(s.ledger, `p:${p.id}`, 'cr', n * SIGIL_PRICE); mint(s.ledger, `p:${p.id}`, 'sg', n); }
      }
      ctx.log('The premises are sealed. Sigils have been issued.', 'public', 'phase');
      ctx.emit('premise_end');
      G.act = 2; G.round = 1; proofRound(ctx);
    } else if (s.phase.key === 'parley') ctx.setPhase('proof', `Act II — Proof ${G.round - 1} of 3: Decision`, s.config.proofSec, { round: G.round, readyAdvance: false, hint: 'Choose and predict, then lock.' });
    else if (s.phase.key === 'proof') {
      resolveProof(ctx);
      if (G.round - 1 < 3) proofRound(ctx);
      else {
        G.act = 3;
        G.inscribedCount = Object.fromEntries(G.candidates.map((a) => [a, s.players.filter((p) => G.premise[p.id]?.axiom === a).length]));
        ctx.log(`Act III. Inscribed axioms: ${G.candidates.filter((a) => G.inscribedCount![a]).map((a) => `${AXIOMS[a].name} ×${G.inscribedCount![a]}`).join(', ')}.`, 'public', 'phase');
        ctx.setPhase('ratify', 'Act III — Ratification', s.config.ratifySec, { round: G.round, readyAdvance: false, hint: 'Vote for up to two axioms. Your weight is 1 + your witnesses.' });
      }
    } else if (s.phase.key === 'ratify') {
      const tally: Record<string, number> = {};
      for (const p of s.players) for (const a of G.votes[p.id]?.axioms ?? []) tally[a] = (tally[a] ?? 0) + 1 + bal(s.ledger, `p:${p.id}`, 'wt');
      G.tally = tally;
      G.ratified = G.candidates.filter((a) => G.inscribedCount![a] > 0 && (tally[a] ?? 0) > 0).sort((a, b) => (tally[b] ?? 0) - (tally[a] ?? 0) || G.candidates.indexOf(a) - G.candidates.indexOf(b)).slice(0, 2);
      ctx.log(`Ratified: ${G.ratified.map((a) => AXIOMS[a].name).join(' and ') || 'none'}. Inscriptions: ${s.players.map((p) => `${p.name} — ${AXIOMS[G.premise[p.id].axiom].name}`).join('; ')}.`, 'public', 'end');
      ctx.emit('ratified');
      ctx.finish();
    }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type === 'premise') {
      phaseGuard(s, 'premise');
      if (G.premise[by]?.locked) fail('Your premise is sealed.');
      if (!G.candidates.includes(a.axiom)) fail('Choose one of the candidate axioms.');
      G.premise[by] = { axiom: a.axiom, sigils: int(a.sigils, 0, Math.floor(cr(s, by) / SIGIL_PRICE), 'Sigils'), locked: true };
      return;
    }
    if (a?.type === 'proof') {
      phaseGuard(s, 'proof');
      if (G.subs[by]?.locked) fail('Locked.');
      G.subs[by] = { choice: int(a.choice, 1, 5, 'Number'), predict: int(a.predict, 1, 5, 'Prediction'), locked: true };
      return;
    }
    if (a?.type === 'ratify') {
      phaseGuard(s, 'ratify');
      if (G.votes[by]?.locked) fail('Your vote is cast.');
      const ax = (Array.isArray(a.axioms) ? a.axioms : []).filter((x: string) => G.candidates.includes(x)).slice(0, 2);
      G.votes[by] = { axioms: ax, locked: true };
      return;
    }
    fail('Unknown action.');
  },
  phaseComplete(s) {
    const G = g(s);
    return (s.phase.key === 'premise' && allLocked(s, G.premise)) || (s.phase.key === 'proof' && allLocked(s, G.subs)) || (s.phase.key === 'ratify' && allLocked(s, G.votes));
  },
  view(s, viewer, reveal) {
    const G = g(s), n = G.ring.length, i = viewer ? G.ring.indexOf(viewer) : -1;
    return { act: G.act, candidates: G.candidates, ring: G.ring, myTarget: i >= 0 ? G.ring[(i + 1) % n] : null, myWatcher: i >= 0 ? G.ring[(i - 1 + n) % n] : null, proofs: G.proofs, inscribed: G.inscribedCount, myPremise: viewer ? G.premise[viewer] : undefined, premises: reveal ? G.premise : undefined, ratified: G.ratified, tally: G.tally,
      submitted: s.phase.key === 'premise' ? submittedMap(s, G.premise) : s.phase.key === 'proof' ? submittedMap(s, G.subs) : s.phase.key === 'ratify' ? submittedMap(s, G.votes) : {} };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), v: any = axiom.view(s, viewer, reveal);
    const blocks: Board['blocks'] = [
      { t: 'strip', title: 'The three acts', items: [{ label: 'Act I', title: 'Premise', state: G.act === 1 ? 'cur' : 'past' }, ...[1, 2, 3].map((k) => ({ label: `Act II`, title: `Proof ${k}`, state: (G.act === 2 && G.round - 1 === k ? 'cur' : G.act > 2 || G.round - 1 > k ? 'past' : '') as any })), { label: 'Act III', title: 'Ratification', state: G.act === 3 ? 'cur' : '' }] },
      { t: 'cards', title: 'Candidate axioms', items: G.candidates.map((a) => ({ title: AXIOMS[a].name, body: AXIOMS[a].text, badges: [...(G.inscribedCount ? [G.inscribedCount[a] ? `inscribed ×${G.inscribedCount[a]}` : 'not inscribed'] : []), ...(G.ratified.includes(a) ? ['RATIFIED'] : []), ...(G.tally?.[a] ? [`support ${G.tally[a]}`] : []), ...(v.myPremise?.axiom === a ? ['your inscription'] : [])], tone: G.ratified.includes(a) ? 'gold' : '' })) },
      { t: 'table', title: 'Holdings (public)', columns: ['Participant', 'Credits', 'Sigils', 'Witnesses', ...(reveal ? ['Inscribed'] : [])], rows: s.players.map((p) => [p.name, cr(s, p.id), bal(s.ledger, `p:${p.id}`, 'sg'), bal(s.ledger, `p:${p.id}`, 'wt'), ...(reveal ? [AXIOMS[G.premise[p.id]?.axiom]?.name ?? '—'] : [])]) },
    ];
    if (viewer && !reveal && s.phase.key === 'premise') blocks.push({ t: 'form', id: 'premise', title: 'Seal your premise', note: `Sigils cost ${SIGIL_PRICE} credits each. Both choices stay secret until the end.`, submit: 'Seal premise', action: { type: 'premise' }, disabled: !!G.premise[viewer]?.locked, fields: [{ name: 'axiom', label: 'Inscribe', type: 'choice', options: G.candidates.map((a) => ({ value: a, label: AXIOMS[a].name })) }, { name: 'sigils', label: 'Sigils to buy', type: 'number', min: 0, max: Math.floor(cr(s, viewer) / SIGIL_PRICE), default: 2 }] });
    if (viewer && !reveal && (s.phase.key === 'proof' || s.phase.key === 'parley')) blocks.push({ t: 'text', text: `You watch ${nm(s, v.myTarget)}. ${nm(s, v.myWatcher)} watches you.` });
    if (viewer && !reveal && s.phase.key === 'proof') blocks.push({ t: 'form', id: `proof${G.round}`, title: 'Proof', submit: 'Lock', action: { type: 'proof' }, disabled: !!G.subs[viewer]?.locked, fields: [{ name: 'choice', label: 'Your number', type: 'choice', options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })) }, { name: 'predict', label: `${nm(s, v.myTarget)}’s number`, type: 'choice', options: [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })) }] });
    if (viewer && !reveal && s.phase.key === 'ratify') blocks.push({ t: 'form', id: 'ratify', title: 'Ratification', note: `Your weight: ${1 + bal(s.ledger, `p:${viewer}`, 'wt')}. Choose up to two.`, submit: 'Cast vote', action: { type: 'ratify' }, disabled: !!G.votes[viewer], fields: [{ name: 'axioms', label: 'Support', type: 'multiselect', options: G.candidates.map((a) => ({ value: a, label: `${AXIOMS[a].name}${G.inscribedCount?.[a] ? '' : ' (not inscribed — cannot pass)'}` })) }] });
    if (G.proofs.length) blocks.push({ t: 'table', title: 'Proofs', columns: ['Participant', ...G.proofs.map((p) => `Proof ${p.round - 1}`)], rows: s.players.map((p) => [p.name, ...G.proofs.map((r) => `${r.subs[p.id].choice ?? '–'}/${r.subs[p.id].predict ?? '–'}${r.witnessed.includes(p.id) ? ' ★' : ''} +${r.earned[p.id] ?? 0}`)]), note: 'chosen / predicted · ★ = gained a witness' });
    if (reveal) blocks.push({ t: 'table', title: 'Final count under the ratified law', columns: ['Participant', 'Score'], rows: s.players.map((p) => [p.name, score(s)[p.id]]) });
    return { blocks };
  },
  facts: {
    ratified: { label: 'Axiom was ratified (scarcity, testimony, …)', type: 'boolean', args: [{ name: 'side', type: 'side' }], knownAfter: () => 'ratified', eval: (s, a) => (s.emitted.includes('ratified') ? g(s).ratified.includes(String(a.side)) : undefined) },
    witnessedIn: { label: 'Player gained a witness in proof', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => { const r = g(s).proofs.find((x) => x.round - 1 === Number(a.round)); return r ? r.witnessed.includes(String(a.player)) : undefined; } },
    chose: { label: 'Number chosen by player in proof', type: 'number', args: [{ name: 'player', type: 'player' }, { name: 'round', type: 'round' }], eval: (s, a) => g(s).proofs.find((x) => x.round - 1 === Number(a.round))?.subs[String(a.player)]?.choice ?? undefined },
  },
  eventCatalog: (s) => [...(s.emitted.includes('premise_end') ? [] : [{ key: 'premise_end', label: 'Premises sealed' }]), ...[1, 2, 3].filter((k) => !s.emitted.includes(`proof_end:${k}`)).map((k) => ({ key: `proof_end:${k}`, label: `End of proof ${k}` })), ...(s.emitted.includes('ratified') ? [] : [{ key: 'ratified', label: 'Axioms ratified' }])],
  scoresPublic: false,
  scores: (s) => score(s),
  finalize: (s) => rankScores(s, score(s), (w, top) => `Under ${g(s).ratified.map((a) => AXIOMS[a].name).join(' and ') || 'no ratified law'}, ${joinNames(s, w)} ${w.length > 1 ? 'share' : 'takes'} the final axiom with ${top}.`),
  highlights(s) {
    const G = g(s);
    const out = [`Ratified law: ${G.ratified.map((a) => `${AXIOMS[a].name} (${AXIOMS[a].text})`).join('; ') || 'none'}.`];
    for (const p of s.players) out.push(`${p.name} inscribed ${AXIOMS[G.premise[p.id]?.axiom]?.name}${G.ratified.includes(G.premise[p.id]?.axiom) ? ' — ratified' : ''}; ${bal(s.ledger, `p:${p.id}`, 'sg')} sigils, ${bal(s.ledger, `p:${p.id}`, 'wt')} witnesses.`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s);
    if (s.phase.key === 'premise' && !G.premise[me]) return [{ type: 'premise', axiom: G.candidates[Math.floor(rand() * G.candidates.length)], sigils: Math.floor(rand() * 5) }];
    if (s.phase.key === 'proof' && !G.subs[me]) return [{ type: 'proof', choice: 1 + Math.floor(rand() * 5), predict: 1 + Math.floor(rand() * 5) }];
    if (s.phase.key === 'ratify' && !G.votes[me]) return [{ type: 'ratify', axioms: G.candidates.filter(() => rand() < 0.4).slice(0, 2) }];
    return [];
  },
};
