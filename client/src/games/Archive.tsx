import { useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act } from '../net';
import { cue } from '../audio';
import { nameOf } from '../components/ui';
import { useNotes } from '../components/Workspace';

function Grid({ cats, i, j, marks, onMark, solution }: { cats: any[]; i: number; j: number; marks: Record<string, string>; onMark: (k: string) => void; solution?: number[][] }) {
  const K = cats[0].values.length;
  const truth = (r: number, c: number) => solution && solution[i].indexOf(r) === solution[j].indexOf(c);
  return (
    <div>
      <div className="caps" style={{ marginBottom: 4 }}>{cats[i].name} × {cats[j].name}</div>
      <div className="lgrid" style={{ ['--k' as any]: K }}>
        <span />
        {cats[j].values.map((x: string) => <span key={x} className="hd">{x}</span>)}
        {cats[i].values.map((rv: string, r: number) => (
          <FragmentRow key={rv}>
            <span className="rh">{rv}</span>
            {cats[j].values.map((_: string, c: number) => { const k = `${i}-${j}-${r}-${c}`; const m = marks[k] ?? '';
              return <span key={k} className={`c ${solution ? (truth(r, c) ? 'y' : '') : m}`} onClick={() => !solution && onMark(k)} role="button" aria-label={`${rv} / ${cats[j].values[c]}: ${m === 'y' ? 'yes' : m === 'n' ? 'no' : 'unmarked'}`}>{solution ? (truth(r, c) ? '●' : '') : m === 'y' ? '●' : m === 'n' ? '✕' : ''}</span>; })}
          </FragmentRow>
        ))}
      </div>
    </div>
  );
}
const FragmentRow = ({ children }: { children: any }) => <>{children}</>;

export function ArchiveBoard({ v, room, readOnly }: { v: MatchView; room: string; readOnly?: boolean }) {
  const g: any = v.game;
  const [notes, update] = useNotes(room);
  const marks = notes.grid ?? {};
  const mark = (k: string) => update({ grid: { ...marks, [k]: marks[k] === '' || !marks[k] ? 'n' : marks[k] === 'n' ? 'y' : '' } });
  const [choice, setChoice] = useState<Record<string, number>>({});
  const [iq, setIq] = useState({ ac: 0, av: 0, bc: 1, bv: 0 });
  const myComm: string[] = v.me ? g.commissions[v.me] ?? [] : [];
  const open = v.phase.key === 'archive' || v.phase.key === 'lastcall';
  const used = v.me ? g.inquiries[v.me] ?? 0 : 0;
  const myCr = v.me ? v.accounts[v.me]?.cr : undefined;
  const myClues = (v.evidence as any[]).filter((r) => !r.sealed && v.me && r.holders?.includes(v.me));
  const pairs: [number, number][] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  return (
    <>
      <div className="panel panel-b">
        <div className="row wrap" style={{ gap: 20 }}>
          <div><div className="caps">Scoring</div><div className="small">Correct answers by arrival: <span className="num">{g.points.join(', ')}</span>… · wrong: <span className="num bad">−{g.wrongPenalty}</span> · commissioned ×2</div></div>
          {myCr != null && <div><div className="caps">Your credits (private)</div><div className="big-stat gold">{myCr}</div></div>}
          <div><div className="caps">Clues in the Archive</div><div className="big-stat">{g.clueCount}</div></div>
        </div>
      </div>
      <div className="panel">
        <div className="panel-h"><span className="caps">The Archive’s questions</span>{v.me && <span className="dim small right">Your commissions: {myComm.join(', ') || '—'}</span>}</div>
        <div className="panel-b col">
          {g.questions.map((q: any) => {
            const mine = q.submissions.find((s: any) => s.player === v.me);
            const comm = myComm.includes(q.id);
            return (
              <div key={q.id} className="card">
                <div className="row wrap">
                  <strong>{q.id}</strong><span className="grow" style={{ fontFamily: 'var(--serif)', fontSize: 17 }}>{q.text}</span>
                  {comm && <span className="badge gold">commissioned ×2</span>}
                  {v.reveal && <span className="badge ok">answer: {q.options[q.answer]}</span>}
                </div>
                <div className="row wrap small" style={{ marginTop: 6 }}>
                  {mine ? <span>Your answer: <strong>{q.options[mine.value]}</strong> (#{mine.order}){v.reveal && (mine.correct ? <span className="ok"> ✓</span> : <span className="bad"> ✕</span>)}</span>
                    : open && v.me && !readOnly ? <>
                      <select value={choice[q.id] ?? ''} onChange={(e) => setChoice({ ...choice, [q.id]: +e.target.value })}><option value="">Answer…</option>{q.options.map((o: string, i: number) => <option key={o} value={i}>{o}</option>)}</select>
                      <button className="btn sm primary" disabled={choice[q.id] == null} onClick={() => { if (confirm(`Submit “${q.options[choice[q.id]]}” for ${q.id}? This is irreversible.`)) { cue('confirm'); act(room, { kind: 'game', action: { type: 'answer', question: q.id, value: choice[q.id] } }, 'Answer submitted.'); } }}>Submit</button>
                    </> : <span className="dim">{open ? '' : 'Answers open with the Archive.'}</span>}
                  <span className="dim right">Submitted: {q.submissions.map((s: any) => `${nameOf(v, s.player)}${v.reveal ? (s.correct ? '✓' : '✕') : ''}`).join(', ') || 'nobody yet'}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="row wrap" style={{ alignItems: 'stretch', gap: 12 }}>
        <div className="panel panel-b" style={{ flex: '2 1 420px' }}>
          <div className="row"><span className="caps grow">Deduction grid {v.reveal ? '— the solution' : '— your private marks (click: ✕ → ● → blank)'}</span>{!v.reveal && <button className="btn ghost sm" onClick={() => update({ grid: {} })}>Clear</button>}</div>
          <div className="grids" style={{ marginTop: 8 }}>{pairs.map(([i, j]) => <Grid key={`${i}${j}`} cats={g.cats} i={i} j={j} marks={marks} onMark={mark} solution={g.solution} />)}</div>
        </div>
        <div className="col" style={{ flex: '1 1 260px', gap: 12 }}>
          <div className="panel panel-b">
            <div className="caps">Your records</div>
            {myClues.length === 0 && <div className="empty">None.</div>}
            {myClues.map((r) => <div key={r.id} className="small" style={{ margin: '6px 0', fontFamily: 'var(--serif)', fontSize: 15 }}><span className="dim mono tiny">{r.id}</span> {r.body}</div>)}
          </div>
          {v.me && !readOnly && (
            <div className="panel panel-b col">
              <div className="caps">Archive inquiry · {g.inquiryCost} credits · {used}/{g.maxInquiries} used</div>
              <div className="small dim">Ask whether two entries belong to the same scholar. You receive a verified record — which you may also sell.</div>
              <div className="row wrap">
                <select value={iq.ac} onChange={(e) => setIq({ ...iq, ac: +e.target.value, av: 0 })}>{g.cats.map((c: any, i: number) => <option key={i} value={i}>{c.name}</option>)}</select>
                <select value={iq.av} onChange={(e) => setIq({ ...iq, av: +e.target.value })}>{g.cats[iq.ac].values.map((x: string, i: number) => <option key={i} value={i}>{x}</option>)}</select>
              </div>
              <div className="row wrap">
                <select value={iq.bc} onChange={(e) => setIq({ ...iq, bc: +e.target.value, bv: 0 })}>{g.cats.map((c: any, i: number) => <option key={i} value={i} disabled={i === iq.ac}>{c.name}</option>)}</select>
                <select value={iq.bv} onChange={(e) => setIq({ ...iq, bv: +e.target.value })}>{g.cats[iq.bc].values.map((x: string, i: number) => <option key={i} value={i}>{x}</option>)}</select>
              </div>
              <button className="btn" disabled={!open || used >= g.maxInquiries || iq.ac === iq.bc} onClick={() => act(room, { kind: 'game', action: { type: 'inquire', a: { c: iq.ac, v: iq.av }, b: { c: iq.bc, v: iq.bv } } }, 'The Archive answers — see your records.')}>Consult the Archive</button>
            </div>
          )}
          {v.reveal && g.breakdown && <div className="panel panel-b"><div className="caps">Puzzle points</div>{v.players.map((p) => <div key={p.id} className="row small"><span className="grow">{p.name}</span><span className="num">{g.breakdown[p.id]}</span></div>)}</div>}
        </div>
      </div>
    </>
  );
}
