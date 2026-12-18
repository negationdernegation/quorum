import { useMemo, useRef, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { get, send, set, useStore } from '../net';
import { nameOf } from './ui';

// ───────────── Persistent private notes (server-stored, per match, per player) ─────────────
export interface Notes { text?: string; annotations?: { from: string; to: string; label: string }[]; table?: string[][]; grid?: Record<string, string> }
const timers: Record<string, number> = {};
const EMPTY: Notes = Object.freeze({}) as Notes;
export function useNotes(room: string): [Notes, (p: Partial<Notes>) => void] {
  const notes = useStore((s) => (s.rooms[room]?.notes as Notes | undefined) ?? EMPTY);
  const update = (p: Partial<Notes>) => {
    const next = { ...((get().rooms[room]?.notes ?? {}) as Notes), ...p };
    set((s) => ({ rooms: { ...s.rooms, [room]: { ...s.rooms[room], notes: next } } }));
    clearTimeout(timers[room]);
    timers[room] = window.setTimeout(() => send({ t: 'notes.save', room, notes: next }), 1200);
  };
  return [notes, update];
}

export function Timeline({ v }: { v: MatchView }) {
  const [kind, setKind] = useState(''); const [who, setWho] = useState(''); const [round, setRound] = useState('');
  const kinds = useMemo(() => Array.from(new Set(v.timeline.map((t) => t.kind))), [v.timeline]);
  const list = v.timeline.filter((t) => (!kind || t.kind === kind) && (!who || t.actors?.includes(who) || t.text.includes(nameOf(v, who))) && (!round || t.round === +round)).slice().reverse();
  return (
    <div className="col">
      <div className="row wrap">
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All events</option>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select>
        <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{v.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={round} onChange={(e) => setRound(e.target.value)}><option value="">All rounds</option>{Array.from(new Set(v.timeline.map((t) => t.round))).map((r) => <option key={r} value={r}>Round {r}</option>)}</select>
      </div>
      <div className="dim tiny">Public events and the private events you are authorised to see.</div>
      {list.map((t) => (
        <div key={t.seq} className="small" style={{ borderBottom: '1px solid var(--line)', padding: '5px 0' }}>
          <span className="dim mono tiny">{new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · R{t.round}</span>{' '}
          <span className={`badge ${t.kind === 'contract' ? 'gold' : t.kind === 'evidence' ? 'ok' : t.kind === 'reveal' || t.kind === 'council' ? 'info' : ''}`}>{t.kind}</span>{' '}
          {t.vis !== 'public' && <span className="badge">private</span>} {t.text}
        </div>
      ))}
    </div>
  );
}

export function Notebook({ v, room }: { v: MatchView; room: string }) {
  const [notes, update] = useNotes(room);
  return (
    <div className="col" style={{ height: '100%' }}>
      <div className="dim small">Only you can read this notebook. It persists for this match, across refreshes and devices.</div>
      <textarea style={{ flex: 1, minHeight: 260, fontFamily: 'var(--serif)', fontSize: 16, lineHeight: 1.5 }} value={notes.text ?? ''} onChange={(e) => update({ text: e.target.value })} placeholder="Observations, hypotheses, calculations, plans…" maxLength={40000} />
      <div className="dim tiny">{(notes.text ?? '').length} characters · saved automatically</div>
    </div>
  );
}

export function Relations({ v, room }: { v: MatchView; room: string }) {
  const [notes, update] = useNotes(room);
  const [a, setA] = useState(''); const [b, setB] = useState(''); const [label, setLabel] = useState('');
  const n = v.players.length, R = 120, C = 160;
  const pos = (i: number) => [C + R * Math.cos((2 * Math.PI * i) / n - Math.PI / 2), C + R * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)];
  const idx = (p: string) => v.players.findIndex((x) => x.id === p);
  // Verified edges: contracts you can see that are binding or completed (system information).
  const verified = v.contracts.filter((c) => c.status === 'active' || c.status === 'completed').flatMap((c) =>
    c.parties.flatMap((p, i) => c.parties.slice(i + 1).map((q) => ({ p, q, id: c.id }))));
  const ann = notes.annotations ?? [];
  return (
    <div className="col">
      <svg viewBox="0 0 320 320" style={{ width: '100%', maxWidth: 380, alignSelf: 'center' }} role="img" aria-label="Relationship board">
        {verified.map((e, k) => { const [x1, y1] = pos(idx(e.p)), [x2, y2] = pos(idx(e.q)); return <line key={'v' + k} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--gold)" strokeWidth={1.6} opacity={0.8}><title>Contract {e.id} (verified)</title></line>; })}
        {ann.map((e, k) => { const [x1, y1] = pos(idx(e.from)), [x2, y2] = pos(idx(e.to)); return <g key={'a' + k}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--ivory-2)" strokeDasharray="4 4" strokeWidth={1} /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 3} fontSize="9" fill="var(--ivory-2)" textAnchor="middle">{e.label}</text></g>; })}
        {v.players.map((p, i) => { const [x, y] = pos(i); return <g key={p.id}><circle cx={x} cy={y} r={16} fill="var(--navy)" stroke={p.id === v.me ? 'var(--gold)' : 'var(--line-2)'} /><text x={x} y={y + 30} fontSize="10" fill="var(--ivory)" textAnchor="middle">{p.name.slice(0, 12)}</text><text x={x} y={y + 4} fontSize="11" fill="var(--gold-2)" textAnchor="middle" fontFamily="var(--serif)">{p.name[0]}</text></g>; })}
      </svg>
      <div className="row small"><span style={{ width: 22, borderTop: '2px solid var(--gold)' }} /> verified by the system (contracts you can see) <span style={{ width: 22, borderTop: '1px dashed var(--ivory-2)', marginLeft: 12 }} /> your private annotation</div>
      <div className="row wrap">
        <select value={a} onChange={(e) => setA(e.target.value)}><option value="">From…</option>{v.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select value={b} onChange={(e) => setB(e.target.value)}><option value="">To…</option>{v.players.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="suspected alliance…" maxLength={30} />
        <button className="btn sm" disabled={!a || !b || a === b} onClick={() => { update({ annotations: [...ann, { from: a, to: b, label }] }); setLabel(''); }}>Annotate</button>
      </div>
      {ann.map((e, k) => <div key={k} className="small row">{nameOf(v, e.from)} — {nameOf(v, e.to)}: <em>{e.label || '—'}</em><button className="btn ghost sm" onClick={() => update({ annotations: ann.filter((_, j) => j !== k) })}>✕</button></div>)}
    </div>
  );
}

// Safe arithmetic evaluator (no eval): numbers, + - * / % ^, parentheses, unary minus.
export function calc(expr: string): number {
  const toks = expr.match(/\d+(?:\.\d+)?|[-+*/%^()]/g) ?? [];
  if (toks.join('') !== expr.replace(/\s+/g, '')) throw new Error('Unsupported character');
  let i = 0;
  const peek = () => toks[i], eat = () => toks[i++];
  const primary = (): number => {
    const t = eat();
    if (t === '(') { const v = sum(); if (eat() !== ')') throw new Error('Missing )'); return v; }
    if (t === '-') return -primary();
    if (t === '+') return primary();
    const n = Number(t); if (!Number.isFinite(n)) throw new Error('Expected a number'); return n;
  };
  const power = (): number => { const b = primary(); if (peek() === '^') { eat(); return b ** power(); } return b; };
  const product = (): number => { let v = power(); while (peek() === '*' || peek() === '/' || peek() === '%') { const o = eat(); const r = power(); v = o === '*' ? v * r : o === '/' ? v / r : v % r; } return v; };
  const sum = (): number => { let v = product(); while (peek() === '+' || peek() === '-') { const o = eat(); const r = product(); v = o === '+' ? v + r : v - r; } return v; };
  const v = sum();
  if (i !== toks.length) throw new Error('Unexpected input');
  return v;
}

export function Calculator({ room }: { room: string }) {
  const [notes, update] = useNotes(room);
  const [expr, setExpr] = useState(''); const [hist, setHist] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const table = notes.table ?? Array.from({ length: 6 }, () => Array(5).fill(''));
  const cellNum = (s: string) => { try { return s.trim() ? calc(s) : 0; } catch { return NaN; } };
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="col">
      <form className="row" onSubmit={(e) => { e.preventDefault(); try { const r = calc(expr); setHist([`${expr} = ${+r.toFixed(6)}`, ...hist].slice(0, 12)); setExpr(String(+r.toFixed(6))); setErr(''); } catch (x: any) { setErr(x.message); } }}>
        <input ref={inputRef} className="grow mono" value={expr} onChange={(e) => setExpr(e.target.value)} placeholder="(36 + 14) / 3" aria-label="Expression" />
        <button className="btn">=</button>
      </form>
      {err && <div className="err">{err}</div>}
      {hist.map((h, i) => <div key={i} className="mono small dim">{h}</div>)}
      <hr />
      <div className="caps">Scratch table <span className="dim">· cells accept expressions · saved privately</span></div>
      <table className="t mono"><tbody>
        {table.map((row, r) => <tr key={r}>{row.map((c, k) => <td key={k} style={{ padding: 2 }}><input value={c} onChange={(e) => { const t = table.map((x) => x.slice()); t[r][k] = e.target.value; update({ table: t }); }} style={{ width: '100%', padding: '3px 5px', fontSize: 12 }} /></td>)}</tr>)}
        <tr>{table[0].map((_, k) => <td key={k} className="num small gold">Σ {+table.reduce((a, row) => a + cellNum(row[k]), 0).toFixed(3)}</td>)}</tr>
      </tbody></table>
    </div>
  );
}
