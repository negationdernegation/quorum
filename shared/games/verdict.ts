// GAME VIII — THE SEALED VERDICT
// Who took the Seal? The evidence is a generated, provably consistent case (one solution),
// scattered among the players as verified records. Each player has a private brief: seek the
// truth, or advocate for a named suspect who may or may not be guilty. The verdict is decided
// by a ballot weighted by CREDIBILITY, which can only be earned by making assertions that
// survive challenge — so careful reasoning, not volume, carries the room.
import type { Ctx } from '../engine/core';
import { bal, burn, mint } from '../engine/ledger';
import { Board, GameModule, MatchState, PlayerId } from '../engine/types';
import { Category, clueCatalog, clueText, generatePuzzle, Puzzle, Ref } from './archive/logic';
import { allLocked, cr, fail, hasInsight, joinNames, nm, phaseGuard, rankScores, startWith, submittedMap } from './kit';

const CATS: Category[] = [
  { key: 'suspect', name: 'Suspect', values: ['Ormond', 'Sabine', 'Thaddeus', 'Valeria', 'Wystan'], phrase: '{v}', ask: 'Who is {p}?' },
  { key: 'room', name: 'Room', values: ['Gallery', 'Cellar', 'Chapel', 'Study', 'Observatory'], phrase: 'the person in the {v}', ask: 'Which room was {p} in?' },
  { key: 'object', name: 'Object', values: ['Seal', 'Ledger', 'Lantern', 'Dagger', 'Key'], phrase: 'the person holding the {v}', ask: 'What was {p} holding?' },
  { key: 'hour', name: 'Hour', values: ['9 pm', '10 pm', '11 pm', 'midnight', '1 am'], ordered: true, phrase: 'the person seen at {v}', ask: 'When was {p} seen?', cmp: { earlier: 'was seen earlier than', immediately: 'was seen the hour before', adjacent: 'were seen an hour apart' } },
];
interface Assertion { id: string; by: PlayerId; a: Ref; b: Ref; same: boolean; at: number; challengers: PlayerId[]; status: 'open' | 'true' | 'false'; hearing: number }
interface G { pz: Puzzle; culprit: number; briefs: Record<PlayerId, { kind: 'seeker' } | { kind: 'advocate'; suspect: number }>; hearing: number; hearings: number; assertions: Assertion[]; votes: Record<PlayerId, { suspect: number; locked: boolean }>; verdict?: number | null; petitions: number }
const g = (s: MatchState) => s.game as G;
const truth = (G: G, a: Ref, b: Ref) => G.pz.solution[a.c].indexOf(a.v) === G.pz.solution[b.c].indexOf(b.v);
const ref = (G: G, x: string): Ref => { const [c, v] = String(x).split(':').map(Number); if (!(c >= 0 && c < 4 && v >= 0 && v < G.pz.K)) fail('Unknown entry.'); return { c, v }; };
const label = (G: G, r: Ref) => `${G.pz.cats[r.c].name}: ${G.pz.cats[r.c].values[r.v]}`;
const sentence = (G: G, x: Assertion) => clueText(G.pz.cats, { t: x.same ? 'same' : 'diff', a: x.a, b: x.b });
const entryOpts = (G: G) => G.pz.cats.flatMap((c, ci) => c.values.map((v, vi) => ({ value: `${ci}:${vi}`, label: `${c.name}: ${v}` })));

function resolveHearing(ctx: Ctx) {
  const s = ctx.state, G = g(s), l = s.ledger;
  for (const x of G.assertions.filter((a) => a.status === 'open' && a.challengers.length && a.hearing === G.hearing)) {
    const ok = truth(G, x.a, x.b) === x.same;
    x.status = ok ? 'true' : 'false';
    if (ok) { mint(l, `p:${x.by}`, 'cred', 2 * x.challengers.length); for (const c of x.challengers) burn(l, `p:${c}`, 'cred', Math.min(2, bal(l, `p:${c}`, 'cred') - 1)); }
    else { burn(l, `p:${x.by}`, 'cred', Math.min(3, bal(l, `p:${x.by}`, 'cred') - 1)); for (const c of x.challengers) mint(l, `p:${c}`, 'cred', 2); }
    ctx.log(`The court verified ${x.id} (“${sentence(G, x)}”): ${ok ? 'TRUE' : 'FALSE'}.`, 'public', 'reveal', { assertion: x.id });
  }
  ctx.emit(`hearing_end:${G.hearing}`);
}

function verdict(ctx: Ctx) {
  const s = ctx.state, G = g(s), tally: Record<number, number> = {};
  for (const p of s.players) { const v = G.votes[p.id]; if (v) tally[v.suspect] = (tally[v.suspect] ?? 0) + Math.max(1, bal(s.ledger, `p:${p.id}`, 'cred')); }
  const top = Math.max(0, ...Object.values(tally));
  const leaders = Object.keys(tally).filter((k) => tally[Number(k)] === top).map(Number);
  G.verdict = top > 0 && leaders.length === 1 ? leaders[0] : null;
  const name = (i: number) => G.pz.cats[0].values[i];
  ctx.log(G.verdict == null ? 'The jury is hung: no verdict.' : `Verdict: ${name(G.verdict)} took the Seal. The truth: ${name(G.culprit)}.`, 'public', 'end');
}

export const verdictGame: GameModule = {
  id: 'verdict', title: 'The Sealed Verdict', chamber: 'The Hall of Records',
  tagline: 'The evidence is consistent. The people presenting it are not.',
  minPlayers: 4, maxPlayers: 10, duration: '20–35 min', ideal: 6,
  skills: ['Logical argumentation', 'Evidence evaluation', 'Persuasion'],
  rulesShort: [
    'Someone took the Seal. The case is generated so that all the evidence together points to exactly one suspect. Each player holds a few verified records.',
    'Your private brief is either Seeker (score 12 if the verdict is true) or Advocate for a named suspect (score 12 if that suspect is convicted — they may be innocent).',
    'In three hearings: exhibit records publicly, make assertions (“the person in the Cellar is not the person holding the Lantern”), and challenge others’ assertions. A challenged assertion is checked against the truth when the hearing ends: if true, its author gains 2 credibility per challenger and each challenger loses 2; if false, its author loses 3 and each challenger gains 2.',
    'You can petition the court (3 credits) to rule publicly on any pairing.',
    'The verdict is a secret ballot weighted by credibility. Score: your brief’s payoff + your final credibility + your credits.',
  ],
  defaultConfig: { hearings: 3, studySec: 60, hearingSec: 180, deliberateSec: 60, startCredits: 10, timeScale: 1, allowDirectTransfer: true, difficulty: 'standard' },
  configFields: [{ key: 'hearingSec', label: 'Hearing (s)', type: 'number', min: 60, max: 600, step: 15 }, { key: 'difficulty', label: 'Case', type: 'select', options: [{ value: 'standard', label: 'Four suspects' }, { value: 'deep', label: 'Five suspects' }] }],
  resources: () => [
    { key: 'cr', label: 'Credits', kind: 'currency', visibility: 'public', transferable: true },
    { key: 'cred', label: 'Credibility', kind: 'token', visibility: 'public', transferable: false },
  ],
  scoresPublic: false,
  setup(ctx) {
    const s = ctx.state, n = s.players.length, K = s.config.difficulty === 'deep' ? 5 : 4;
    const pz = generatePuzzle(() => ctx.rand(), K, n, 4, CATS);
    const seal = pz.solution[2].indexOf(0);
    const culprit = pz.solution[0][seal];
    const order = ctx.shuffle(s.players.map((p) => p.id));
    const briefs: G['briefs'] = {};
    order.forEach((p, i) => (briefs[p] = i < Math.floor(n / 2) ? { kind: 'advocate', suspect: ctx.int(K) } : { kind: 'seeker' }));
    s.game = { pz, culprit, briefs, hearing: 0, hearings: s.config.hearings, assertions: [], votes: {}, petitions: 0 } as G;
    pz.hands.forEach((hand, i) => {
      const pid = s.players[i].id;
      for (const ci of hand) {
        const ex = s.evidence.find((r) => (r.data as any)?.index === ci);
        if (ex) { if (!ex.holders.includes(pid)) ex.holders.push(pid); continue; }
        ctx.record({ kind: 'evidence', title: `Exhibit ${ci + 1}`, catalog: clueCatalog(pz.cats, pz.clues[ci]), body: clueText(pz.cats, pz.clues[ci]), data: { index: ci }, originalHolder: pid, holders: [pid], catalogPublic: true });
      }
      if (hasInsight(s, pid)) { const extra = pz.clues.findIndex((_, k) => !hand.includes(k)); if (extra >= 0) ctx.record({ kind: 'evidence', title: `Privileged exhibit ${extra + 1}`, catalog: clueCatalog(pz.cats, pz.clues[extra]), body: clueText(pz.cats, pz.clues[extra]), data: { index: extra, insight: true }, originalHolder: pid, holders: [pid], catalogPublic: true }); }
    });
    for (const p of s.players) {
      ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits)); ctx.mint(p.id, 'cred', 10);
      const b = briefs[p.id];
      ctx.record({ kind: 'brief', title: 'Your brief', catalog: 'Sealed brief', body: b.kind === 'seeker' ? 'SEEKER: you score 12 if the verdict names the true culprit.' : `ADVOCATE: you score 12 if ${CATS[0].values[b.suspect]} is convicted, whoever is truly guilty.`, originalHolder: p.id, holders: [p.id], catalogPublic: false });
    }
    ctx.setPhase('study', 'Study — the case files', s.config.studySec, { comms: { public: false, private: false, groups: false, anon: false }, hint: 'Read your exhibits and your brief.' });
  },
  onPhaseEnd(ctx) {
    const s = ctx.state, G = g(s);
    if (s.phase.key === 'study' || (s.phase.key === 'hearing' && (resolveHearing(ctx), G.hearing < G.hearings))) {
      G.hearing++;
      ctx.setPhase('hearing', `Hearing ${G.hearing} of ${G.hearings}`, s.config.hearingSec, { round: G.hearing, hint: 'Exhibit records, assert, challenge. Challenged assertions are ruled on when the hearing closes.' });
    } else if (s.phase.key === 'hearing') ctx.setPhase('deliberate', 'Deliberation — the sealed verdict', s.config.deliberateSec, { round: G.hearing, readyAdvance: false, hint: 'Cast your ballot. Its weight is your credibility.' });
    else if (s.phase.key === 'deliberate') { verdict(ctx); ctx.finish(); }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (a?.type === 'assert') {
      phaseGuard(s, 'hearing', 'Assertions are made during hearings.');
      const A = ref(G, a.a), B = ref(G, a.b); if (A.c === B.c) fail('Relate entries from two different categories.');
      if (G.assertions.filter((x) => x.by === by && x.hearing === G.hearing).length >= 4) fail('At most four assertions per hearing.');
      const x: Assertion = { id: `A${G.assertions.length + 1}`, by, a: A, b: B, same: a.same !== 'not' && a.same !== false, at: s.now, challengers: [], status: 'open', hearing: G.hearing };
      G.assertions.push(x);
      ctx.log(`${nm(s, by)} asserts (${x.id}): “${sentence(G, x)}”`, 'public', 'claim', undefined, [by]);
      return;
    }
    if (a?.type === 'challenge') {
      phaseGuard(s, 'hearing', 'Challenges are made during hearings.');
      const x = G.assertions.find((y) => y.id === a.assertion && y.status === 'open' && y.hearing === G.hearing);
      if (!x) fail('That assertion cannot be challenged now.');
      if (x!.by === by) fail('You cannot challenge your own assertion.');
      if (!x!.challengers.includes(by)) x!.challengers.push(by);
      ctx.log(`${nm(s, by)} challenges ${x!.id}.`, 'public', 'claim', undefined, [by]);
      return;
    }
    if (a?.type === 'petition') {
      phaseGuard(s, 'hearing');
      if (cr(s, by) < 3) fail('A petition costs 3 credits.');
      const A = ref(G, a.a), B = ref(G, a.b); if (A.c === B.c) fail('Relate entries from two different categories.');
      ctx.burn(by, 'cr', 3); G.petitions++;
      const same = truth(G, A, B);
      const r = ctx.record({ kind: 'ruling', title: `Court ruling (petition of ${nm(s, by)})`, catalog: clueCatalog(G.pz.cats, { t: 'same', a: A, b: B }), body: clueText(G.pz.cats, { t: same ? 'same' : 'diff', a: A, b: B }), originalHolder: by, holders: [by], catalogPublic: true, public: true });
      ctx.log(`The court rules on ${nm(s, by)}’s petition: ${r.body}`, 'public', 'evidence');
      return;
    }
    if (a?.type === 'vote') {
      phaseGuard(s, 'deliberate');
      if (G.votes[by]?.locked) fail('Your ballot is cast.');
      const v = Number(a.suspect); if (!(v >= 0 && v < G.pz.K)) fail('Choose a suspect.');
      G.votes[by] = { suspect: v, locked: true };
      return;
    }
    fail('Unknown action.');
  },
  phaseComplete: (s) => s.phase.key === 'deliberate' && allLocked(s, g(s).votes),
  view(s, viewer, reveal) {
    const G = g(s);
    return { hearing: G.hearing, assertions: G.assertions, submitted: s.phase.key === 'deliberate' ? submittedMap(s, G.votes) : {}, brief: viewer ? G.briefs[viewer] : undefined, verdict: G.verdict, culprit: reveal ? G.culprit : undefined, briefs: reveal ? G.briefs : undefined, solution: reveal ? G.pz.solution : undefined, votes: reveal ? G.votes : undefined };
  },
  ui(s, viewer, reveal): Board {
    const G = g(s), sus = G.pz.cats[0].values.slice(0, G.pz.K);
    const b = viewer ? G.briefs[viewer] : null;
    const blocks: Board['blocks'] = [
      { t: 'stats', items: [{ label: 'Hearing', value: `${G.hearing} / ${G.hearings}` }, ...(viewer ? [{ label: 'Your credibility', value: bal(s.ledger, `p:${viewer}`, 'cred'), accent: true }, { label: 'Your brief', value: b?.kind === 'seeker' ? 'Seeker' : `Advocate`, sub: b?.kind === 'advocate' ? `for ${sus[b.suspect]}` : 'for the truth' }] : []), { label: 'Suspects', value: sus.join(', ') }] },
      { t: 'cards', title: 'Exhibits (public record)', items: s.evidence.filter((r) => r.public && r.kind !== 'brief').map((r) => ({ title: `${r.id} · ${r.title}`, body: r.body, badges: ['verified'] })) },
      { t: 'table', title: 'Credibility', columns: ['Participant', 'Credibility', 'Assertions upheld', 'Assertions overturned'], rows: s.players.map((p) => [p.name, bal(s.ledger, `p:${p.id}`, 'cred'), G.assertions.filter((x) => x.by === p.id && x.status === 'true').length, G.assertions.filter((x) => x.by === p.id && x.status === 'false').length]) },
      { t: 'table', title: 'Assertions', columns: ['Id', 'By', 'Assertion', 'Hearing', 'Challenged by', 'Ruling'], rows: G.assertions.map((x) => [x.id, nm(s, x.by), sentence(G, x), x.hearing, x.challengers.map((c) => nm(s, c)).join(', ') || '—', x.status === 'open' ? (x.challengers.length ? 'to be ruled' : 'unverified claim') : x.status.toUpperCase()]) },
    ];
    if (viewer && !reveal && s.phase.key === 'hearing') blocks.push({ t: 'row', blocks: [
      { t: 'form', id: `as${G.hearing}`, title: 'Make an assertion', note: 'If challenged, it will be checked against the truth.', submit: 'Assert', action: { type: 'assert' }, fields: [{ name: 'a', label: 'Entry', type: 'select', options: entryOpts(G) }, { name: 'same', label: 'Relation', type: 'choice', options: [{ value: 'same', label: 'is the same person as' }, { value: 'not', label: 'is not the same person as' }], default: 'same' }, { name: 'b', label: 'Entry', type: 'select', options: entryOpts(G) }] },
      { t: 'form', id: `ch${G.hearing}`, title: 'Challenge', submit: 'Challenge', action: { type: 'challenge' }, fields: [{ name: 'assertion', label: 'Open assertion', type: 'select', options: G.assertions.filter((x) => x.status === 'open' && x.hearing === G.hearing && x.by !== viewer).map((x) => ({ value: x.id, label: `${x.id} — ${sentence(G, x)}` })) }] },
      { t: 'form', id: `pe${G.hearing}`, title: 'Petition the court (3 credits)', note: 'The ruling is published to everyone.', submit: 'Petition', action: { type: 'petition' }, fields: [{ name: 'a', label: 'Entry', type: 'select', options: entryOpts(G) }, { name: 'b', label: 'Entry', type: 'select', options: entryOpts(G) }] },
    ] });
    if (viewer && !reveal && s.phase.key === 'deliberate') blocks.push({ t: 'form', id: 'vote', title: 'Your sealed verdict', note: `Weight: ${Math.max(1, bal(s.ledger, `p:${viewer}`, 'cred'))}.`, submit: 'Cast verdict', action: { type: 'vote' }, disabled: !!G.votes[viewer], fields: [{ name: 'suspect', label: 'Who took the Seal?', type: 'choice', options: sus.map((x, i) => ({ value: i, label: x })) }] });
    if (reveal) blocks.push({ t: 'text', title: 'The truth', text: `${sus[G.culprit]} took the Seal. Verdict: ${G.verdict == null ? 'hung jury' : sus[G.verdict]}. Briefs — ${s.players.map((p) => { const x = G.briefs[p.id]; return `${p.name}: ${x.kind === 'seeker' ? 'Seeker' : `Advocate for ${sus[x.suspect]}`}`; }).join('; ')}.` });
    return { blocks };
  },
  facts: {
    verdict: { label: 'Verdict (suspect index, or −1 if hung)', type: 'number', args: [], knownAfter: () => 'match_end', eval: (s) => (g(s).verdict === undefined ? undefined : g(s).verdict ?? -1) },
    upheld: { label: 'Assertions by player upheld by the court', type: 'number', args: [{ name: 'player', type: 'player' }], eval: (s, a) => g(s).assertions.filter((x) => x.by === a.player && x.status === 'true').length },
  },
  eventCatalog: (s) => Array.from({ length: g(s).hearings }, (_, i) => i + 1).filter((n) => !s.emitted.includes(`hearing_end:${n}`)).map((n) => ({ key: `hearing_end:${n}`, label: `Hearing ${n} closes` })),
  scores(s) {
    const G = g(s);
    return Object.fromEntries(s.players.map((p) => {
      const b = G.briefs[p.id];
      const pay = G.verdict == null ? 0 : b.kind === 'seeker' ? (G.verdict === G.culprit ? 12 : 0) : G.verdict === b.suspect ? 12 : 0;
      return [p.id, pay + bal(s.ledger, `p:${p.id}`, 'cred') + cr(s, p.id)];
    }));
  },
  finalize: (s) => rankScores(s, verdictGame.scores(s), (w, top) => `${joinNames(s, w)} ${w.length > 1 ? 'prevail' : 'prevails'} with ${top}.`),
  highlights(s) {
    const G = g(s), sus = G.pz.cats[0].values;
    const out = [`The culprit was ${sus[G.culprit]}; the jury ${G.verdict == null ? 'hung' : G.verdict === G.culprit ? 'got it right' : `convicted ${sus[G.verdict]}`}.`];
    out.push(`${G.assertions.length} assertions, ${G.assertions.filter((x) => x.status === 'false').length} overturned, ${G.assertions.filter((x) => x.status === 'open' && !x.challengers.length).length} never tested. ${G.petitions} petition(s).`);
    return out;
  },
  qa(s, me, rand) {
    const G = g(s), out: any[] = [];
    if (s.phase.key === 'hearing') {
      if (rand() < 0.3) { const a = { c: 0, v: Math.floor(rand() * G.pz.K) }, b = { c: 1 + Math.floor(rand() * 3), v: Math.floor(rand() * G.pz.K) }; out.push({ type: 'assert', a: `${a.c}:${a.v}`, b: `${b.c}:${b.v}`, same: rand() < 0.5 ? 'same' : 'not' }); }
      const open = G.assertions.find((x) => x.status === 'open' && x.by !== me && x.hearing === G.hearing && !x.challengers.includes(me));
      if (open && rand() < 0.4) out.push({ type: 'challenge', assertion: open.id });
    }
    if (s.phase.key === 'deliberate' && !G.votes[me]) out.push({ type: 'vote', suspect: Math.floor(rand() * G.pz.K) });
    return out;
  },
};
