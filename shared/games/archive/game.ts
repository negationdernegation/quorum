// GAME III — THE BLIND ARCHIVE
//
// A hidden logic grid (scholars × wing × manuscript × century). Every clue is an authentic
// system record, dealt to exactly one player (with deliberate overlaps). The full set has
// one solution; no single hand answers more than about one question alone.
//
// You answer the Archive's questions. Correct answers score by arrival order (10, 7, 5, 4…),
// wrong ones cost 5. Two questions are privately COMMISSIONED to you and score double — so
// two players may want the same clue for entirely different reasons. Credits are private and
// count toward the final score; they buy Archive inquiries (verified yes/no records) or
// other players' records. Who holds which *kind* of clue is public; what it says is not.
import type { Ctx } from '../../engine/core';
import { activePlayers } from '../../engine/core';
import { bal, burn } from '../../engine/ledger';
import { GameModule, MatchState, PlayerId, RuleError } from '../../engine/types';
import { hasInsight, startWith } from '../kit';
import { answerOf, Clue, clueCatalog, clueText, generatePuzzle, Puzzle, questionText, Ref } from './logic';

interface Answer { player: PlayerId; value: number; at: number; order: number }
interface G {
  puzzle: Puzzle;
  answers: Record<string, Answer[]>; // question id → submissions in arrival order
  commissions: Record<PlayerId, string[]>;
  inquiries: Record<PlayerId, number>;
  closed: boolean;
  points?: Record<PlayerId, number>;
}
const g = (s: MatchState) => s.game as G;

function score(s: MatchState): Record<PlayerId, number> {
  const G = g(s), pts = s.config.points as number[], pen = Number(s.config.wrongPenalty);
  const out: Record<PlayerId, number> = Object.fromEntries(s.players.map((p) => [p.id, 0]));
  for (const q of G.puzzle.questions) {
    const truth = answerOf(G.puzzle.solution, q);
    let rank = 0;
    for (const a of G.answers[q.id] ?? []) {
      const mult = G.commissions[a.player]?.includes(q.id) ? 2 : 1;
      if (a.value === truth) { out[a.player] += (pts[rank] ?? pts[pts.length - 1]) * mult; rank++; }
      else out[a.player] -= pen;
    }
  }
  return out;
}

function validRef(G: G, r: any): Ref {
  const c = Number(r?.c), v = Number(r?.v);
  if (!Number.isInteger(c) || c < 0 || c >= G.puzzle.M || !Number.isInteger(v) || v < 0 || v >= G.puzzle.K) throw new RuleError('Unknown archive entry.');
  return { c, v };
}

export const archive: GameModule = {
  id: 'archive',
  title: 'The Blind Archive',
  chamber: 'The Monumental Library',
  tagline: 'Everyone holds a fragment of the truth. A clue is worth exactly what the others do not know.',
  minPlayers: 3, maxPlayers: 10, duration: '20–35 min',
  skills: ['Deduction', 'Information economics', 'Cooperation'],
  rulesShort: [
    'A hidden grid matches each scholar to one wing, one manuscript and one century. You hold a few authentic clues; together, everyone’s clues determine one solution.',
    'Answer the Archive’s questions whenever you like — once each, irreversibly. Correct answers score by arrival order (10, 7, 5, 4…); wrong answers cost 5.',
    'Two questions are privately commissioned to you and score double.',
    'Your credits are private and count as points. Spend them on Archive inquiries (a verified yes/no answer) or on other players’ records.',
    'Anyone can see what kind of clue each player holds, but not what it says. Disclose, trade or sell records; a claim without a record is just a claim.',
  ],
  defaultConfig: { difficulty: 'standard', questions: 6, startCredits: 20, inquiryCost: 6, maxInquiries: 4, studySec: 60, archiveSec: 720, lastCallSec: 45, points: [10, 7, 5, 4, 3, 2], wrongPenalty: 5, timeScale: 1, allowDirectTransfer: true },
  configFields: [
    { key: 'difficulty', label: 'Archive depth', type: 'select', options: [{ value: 'standard', label: 'Standard (4 scholars)' }, { value: 'deep', label: 'Deep (5 scholars)' }] },
    { key: 'questions', label: 'Questions', type: 'number', min: 4, max: 8 },
    { key: 'archiveSec', label: 'Archive open (s)', type: 'number', min: 240, max: 1800, step: 30 },
    { key: 'inquiryCost', label: 'Inquiry cost', type: 'number', min: 2, max: 15 },
  ],
  resources: () => [{ key: 'cr', label: 'Credits', kind: 'currency', visibility: 'private', transferable: true }],
  scoresPublic: false,
  setup(ctx) {
    const s = ctx.state, n = s.players.length;
    const K = s.config.difficulty === 'deep' ? 5 : 4;
    const puzzle = generatePuzzle(() => ctx.rand(), K, n, Math.max(4, Math.min(8, Number(s.config.questions))));
    const commissions: Record<PlayerId, string[]> = {};
    const qids = puzzle.questions.map((q) => q.id);
    const order = ctx.shuffle(qids.concat(qids));
    s.players.forEach((p, i) => {
      const mine = new Set<string>();
      for (let k = 0; mine.size < 2 && k < order.length; k++) mine.add(order[(i * 2 + k) % order.length]);
      commissions[p.id] = [...mine];
    });
    s.game = { puzzle, answers: {}, commissions, inquiries: {}, closed: false } as G;
    puzzle.hands.forEach((hand, i) => {
      const pid = s.players[i].id;
      for (const ci of hand) {
        const cl = puzzle.clues[ci];
        const existing = s.evidence.find((r) => r.kind === 'clue' && (r.data as any).index === ci);
        if (existing) { if (!existing.holders.includes(pid)) { existing.holders.push(pid); existing.provenance.push({ at: s.now, from: 'system', to: pid }); } continue; }
        ctx.record({ kind: 'clue', title: `Archive clue ${ci + 1}`, catalog: clueCatalog(puzzle.cats, cl), body: clueText(puzzle.cats, cl), data: { index: ci }, originalHolder: pid, holders: [pid], catalogPublic: true });
      }
    });
    for (const p of s.players) {
      ctx.mint(p.id, 'cr', startWith(s, p.id, s.config.startCredits));
      if (hasInsight(s, p.id)) { const ci = puzzle.clues.findIndex((_, k) => !s.evidence.some((r) => (r.data as any)?.index === k && r.holders.includes(p.id))); const rec = s.evidence.find((r) => (r.data as any)?.index === ci); if (rec && !rec.holders.includes(p.id)) { rec.holders.push(p.id); rec.provenance.push({ at: s.now, from: 'system', to: p.id }); } }
    }
    ctx.setPhase('study', 'Study — read your records in silence', s.config.studySec, { comms: { public: false, private: false, groups: false, anon: false }, hint: 'Read your clues and your commissions. Communication opens when the Archive does.' });
  },
  onPhaseEnd(ctx) {
    const s = ctx.state;
    if (s.phase.key === 'study') ctx.setPhase('archive', 'The Archive is open', s.config.archiveSec, { hint: 'Trade, disclose, inquire and answer. Mark ready to call for last call early.' });
    else if (s.phase.key === 'archive') { ctx.emit('archive_close'); ctx.setPhase('lastcall', 'Last call', s.config.lastCallSec, { readyAdvance: true, hint: 'Final answers. The Archive seals when the clock runs out.' }); }
    else if (s.phase.key === 'lastcall') { g(s).closed = true; g(s).points = score(s); ctx.finish(); }
  },
  action(ctx, by, a) {
    const s = ctx.state, G = g(s);
    if (!['archive', 'lastcall'].includes(s.phase.key)) throw new RuleError('The Archive is not open.');
    if (a?.type === 'answer') {
      const q = G.puzzle.questions.find((x) => x.id === a.question);
      if (!q) throw new RuleError('Unknown question.');
      const v = Number(a.value);
      if (!Number.isInteger(v) || v < 0 || v >= G.puzzle.K) throw new RuleError('Invalid answer.');
      const list = (G.answers[q.id] ??= []);
      if (list.some((x) => x.player === by)) throw new RuleError('You have already answered that question.');
      list.push({ player: by, value: v, at: s.now, order: list.length + 1 });
      ctx.log(`${ctx.name(by)} submitted an answer to ${q.id} (submission #${list.length}).`, 'public', 'answer', { question: q.id }, [by]);
      return;
    }
    if (a?.type === 'inquire') {
      const used = G.inquiries[by] ?? 0;
      if (used >= Number(s.config.maxInquiries)) throw new RuleError('You have used all your inquiries.');
      const A = validRef(G, a.a), B = validRef(G, a.b);
      if (A.c === B.c) throw new RuleError('Ask about two different categories.');
      const cost = Number(s.config.inquiryCost);
      if (bal(s.ledger, `p:${by}`, 'cr') < cost) throw new RuleError(`An inquiry costs ${cost} credits.`);
      burn(s.ledger, `p:${by}`, 'cr', cost);
      G.inquiries[by] = used + 1;
      const sol = G.puzzle.solution;
      const same = sol[A.c].indexOf(A.v) === sol[B.c].indexOf(B.v);
      const cl: Clue = { t: same ? 'same' : 'diff', a: A, b: B };
      ctx.record({ kind: 'inquiry', title: `Archive inquiry (${ctx.name(by)} #${used + 1})`, catalog: clueCatalog(G.puzzle.cats, cl), body: clueText(G.puzzle.cats, cl), data: { inquiry: true }, originalHolder: by, holders: [by], catalogPublic: true });
      ctx.log(`${ctx.name(by)} consulted the Archive (inquiry ${used + 1}).`, 'public', 'inquiry', undefined, [by]);
      return;
    }
    throw new RuleError('Unknown action.');
  },
  phaseComplete(s) {
    if (!['archive', 'lastcall'].includes(s.phase.key)) return false;
    const G = g(s);
    return activePlayers(s).every((p) => G.puzzle.questions.every((q) => (G.answers[q.id] ?? []).some((a) => a.player === p)));
  },
  view(s, viewer, reveal) {
    const G = g(s), P = G.puzzle;
    return {
      K: P.K, cats: P.cats,
      questions: P.questions.map((q) => ({
        id: q.id, text: questionText(P.cats, q), target: q.target, options: P.cats[q.target].values,
        submissions: (G.answers[q.id] ?? []).map((a) => ({ player: a.player, order: a.order, at: a.at, value: reveal || a.player === viewer ? a.value : undefined, correct: reveal ? a.value === answerOf(P.solution, q) : undefined })),
        answer: reveal ? answerOf(P.solution, q) : undefined,
      })),
      commissions: reveal ? G.commissions : viewer ? { [viewer]: G.commissions[viewer] } : {},
      inquiries: G.inquiries,
      inquiryCost: s.config.inquiryCost, maxInquiries: s.config.maxInquiries,
      points: s.config.points, wrongPenalty: s.config.wrongPenalty,
      solution: reveal ? P.solution : undefined,
      clueCount: P.clues.length,
      breakdown: reveal ? G.points ?? score(s) : undefined,
    };
  },
  facts: {
    answered: {
      label: 'Player has answered question', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'question', type: 'question' }],
      eval: (s, a) => (g(s).answers[String(a.question)] ?? []).some((x) => x.player === a.player),
    },
    correct: {
      label: 'Player answered question correctly', type: 'boolean', args: [{ name: 'player', type: 'player' }, { name: 'question', type: 'question' }],
      knownAfter: () => 'match_end',
      eval: (s, a) => {
        const G = g(s); if (!G.closed) return undefined;
        const q = G.puzzle.questions.find((x) => x.id === a.question); if (!q) return undefined;
        const sub = (G.answers[q.id] ?? []).find((x) => x.player === a.player);
        return !!sub && sub.value === answerOf(G.puzzle.solution, q);
      },
    },
    points: {
      label: 'Puzzle points of player', type: 'number', args: [{ name: 'player', type: 'player' }],
      knownAfter: () => 'match_end',
      eval: (s, a) => (g(s).closed ? (g(s).points ?? score(s))[String(a.player)] : undefined),
    },
  },
  eventCatalog(s) {
    return s.emitted.includes('archive_close') ? [] : [{ key: 'archive_close', label: 'The Archive enters last call' }];
  },
  scores(s) {
    const pts = g(s).closed ? g(s).points ?? score(s) : score(s);
    return Object.fromEntries(s.players.map((p) => [p.id, pts[p.id] + bal(s.ledger, `p:${p.id}`, 'cr')]));
  },
  finalize(s) {
    const scores = archive.scores(s);
    const sorted = s.players.map((p) => ({ player: p.id, score: scores[p.id] })).sort((a, b) => b.score - a.score);
    const ranking = sorted.map((r) => ({ ...r, rank: 1 + sorted.filter((o) => o.score > r.score).length }));
    const winners = ranking.filter((r) => r.rank === 1).map((r) => r.player);
    const name = (p: string) => s.players.find((x) => x.id === p)!.name;
    return { scores, ranking, winners, summary: `${winners.map(name).join(' and ')} ${winners.length > 1 ? 'share' : 'takes'} the Archive with ${ranking[0].score} points.` };
  },
  highlights(s) {
    const G = g(s), P = G.puzzle, name = (p: string) => s.players.find((x) => x.id === p)?.name ?? p;
    const out: string[] = [];
    for (const q of P.questions) {
      const truth = answerOf(P.solution, q);
      const subs = G.answers[q.id] ?? [];
      const first = subs.find((a) => a.value === truth);
      const wrong = subs.filter((a) => a.value !== truth).length;
      out.push(`${q.id} (${P.cats[q.target].values[truth]}): ${first ? `first solved by ${name(first.player)}` : 'never solved'}${wrong ? `, ${wrong} wrong answer(s)` : ''}.`);
    }
    const transfers = s.evidence.reduce((t, r) => t + r.provenance.filter((p) => p.from !== 'system').length, 0);
    out.push(`${transfers} record disclosure(s) took place; ${Object.values(G.inquiries).reduce((a, b) => a + b, 0)} inquiry(ies) were bought.`);
    return out;
  },
};
