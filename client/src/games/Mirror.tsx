import { useEffect, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act } from '../net';
import { cue } from '../audio';
import { nameOf } from '../components/ui';

function Nums({ value, onPick, disabled }: { value: number | null; onPick: (n: number) => void; disabled?: boolean }) {
  return <div className="nums">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={value === n ? 'sel' : ''} disabled={disabled} onClick={() => onPick(n)}>{n}</button>)}</div>;
}

export function MirrorBoard({ v, room, readOnly }: { v: MatchView; room: string; readOnly?: boolean }) {
  const g: any = v.game;
  const type = g.schedule[g.round - 1];
  const submit = v.phase.key === 'submit';
  const mine = g.mySub;
  const [c, setC] = useState<number | null>(mine?.choice ?? null);
  const [p, setP] = useState<number | null>(mine?.predict ?? null);
  const [m, setM] = useState<number | null>(mine?.meta ?? null);
  useEffect(() => { setC(mine?.choice ?? null); setP(mine?.predict ?? null); setM(mine?.meta ?? null); }, [g.round, v.phase.key]);
  const needMeta = type?.type === 'second';
  const ready = c != null && (v.players.length < 2 || p != null) && (!needMeta || m != null);
  const sendSub = (lock: boolean) => { cue('confirm'); act(room, { kind: 'game', action: { type: 'submit', choice: c, predict: p, meta: m, lock } }, lock ? 'Submission locked.' : 'Submission saved (still reversible).'); };
  const last = g.results.at(-1);
  // Ring geometry.
  const ring: string[] = g.ring; const n = ring.length, R = 105, C = 140;
  const pos = (i: number) => [C + R * Math.cos((2 * Math.PI * i) / n - Math.PI / 2), C + R * Math.sin((2 * Math.PI * i) / n - Math.PI / 2)];
  return (
    <>
      <div className="panel panel-b">
        <div className="caps">Rounds</div>
        <div className="strip" style={{ marginTop: 6 }}>
          {g.schedule.map((r: any) => <div key={r.round} title={r.text} className={`st ${r.round === g.round ? 'cur' : r.round < g.round ? 'past' : ''}`}><span className="dim">R{r.round}</span><b>{r.name}</b></div>)}
        </div>
        <div className="plain" style={{ marginTop: 10 }}>{type?.name}: {type?.text}</div>
      </div>
      <div className="row wrap" style={{ alignItems: 'stretch', gap: 12 }}>
        <div className="panel panel-b" style={{ flex: '1 1 280px' }}>
          <div className="caps">The ring — each arrow points from a watcher to the player they predict</div>
          <svg viewBox="0 0 280 280" style={{ width: '100%', maxWidth: 320 }} role="img" aria-label="Prediction ring">
            <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--gold)" /></marker></defs>
            {n > 1 && ring.map((pid, i) => { const [x1, y1] = pos(i), [x2, y2] = pos((i + 1) % n); const k = 0.18; const mine2 = pid === v.me || ring[(i + 1) % n] === v.me;
              return <line key={pid} x1={x1 + (x2 - x1) * k} y1={y1 + (y2 - y1) * k} x2={x2 - (x2 - x1) * k} y2={y2 - (y2 - y1) * k} stroke={mine2 ? 'var(--gold)' : 'var(--line-2)'} strokeWidth={mine2 ? 1.8 : 1} markerEnd="url(#arr)" />; })}
            {ring.map((pid, i) => { const [x, y] = pos(i); const res = v.phase.key === 'reveal' && last ? last.subs[pid] : null;
              return <g key={pid}><circle cx={x} cy={y} r={22} fill="var(--navy)" stroke={pid === v.me ? 'var(--gold)' : 'var(--line-2)'} /><text x={x} y={y + 5} textAnchor="middle" fontSize="16" fill="var(--ivory)" fontFamily="var(--serif)">{res ? res.choice ?? '–' : nameOf(v, pid)[0]}</text><text x={x} y={y + 38} textAnchor="middle" fontSize="10" fill="var(--ivory-2)">{nameOf(v, pid).slice(0, 12)}</text></g>; })}
          </svg>
          {v.me && <div className="small">You watch <strong className="gold">{nameOf(v, g.myTarget)}</strong>. You are watched by <strong>{nameOf(v, g.myWatcher)}</strong>.</div>}
        </div>
        <div className="panel panel-b col" style={{ flex: '1 1 320px' }}>
          {submit && v.me && !readOnly ? <>
            <div className="caps">Your number — banked unless {nameOf(v, g.myWatcher)} predicts it</div>
            <Nums value={c} onPick={setC} disabled={mine?.locked} />
            {v.players.length > 1 && <><div className="caps">Your prediction of {nameOf(v, g.myTarget)}’s number</div><Nums value={p} onPick={setP} disabled={mine?.locked} /></>}
            {needMeta && <><div className="caps">What did {nameOf(v, g.myWatcher)} predict about you? (+2 if exact)</div><Nums value={m} onPick={setM} disabled={mine?.locked} /></>}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" disabled={!ready || mine?.locked} onClick={() => sendSub(false)}>Save</button>
              <button className="btn primary" disabled={!ready || mine?.locked} onClick={() => sendSub(true)}>Lock</button>
              <span className="dim small">{mine?.locked ? 'Locked.' : mine ? 'Saved — still reversible.' : 'If time runs out unsubmitted, you bank nothing.'}</span>
            </div>
          </> : v.phase.key === 'reveal' && last ? (
            <div className="revealing">
              <div className="caps">Round {last.round} revealed</div>
              {last.accord && <div className="plain">Accord held. Everyone banked their number plus two.</div>}
              <table className="t"><thead><tr><th>Player</th><th>Chose</th><th>Predicted</th>{last.type === 'second' && <th>Meta</th>}<th>Read by</th><th>Earned</th></tr></thead>
                <tbody>{last.ring.map((pid: string) => { const s = last.subs[pid]; return <tr key={pid} className={pid === v.me ? 'me' : ''}><td>{nameOf(v, pid)}</td><td className="num">{s.choice ?? '–'}</td><td className="num">{s.predict ?? '–'}</td>{last.type === 'second' && <td className="num">{s.meta ?? '–'}{last.metaHits.includes(pid) && ' ✓'}</td>}<td>{last.readBy[pid] ? nameOf(v, last.readBy[pid]) : '—'}</td><td className="num gold">+{last.earned[pid]}</td></tr>; })}</tbody></table>
            </div>
          ) : <div className="dim">{v.phase.key === 'negotiate' ? 'Parley: negotiate before the decision opens. Contracts can bind your choices — choices are public facts after each round.' : 'Waiting.'}</div>}
          {submit && <div className="small dim">Locked: {v.players.filter((x) => g.submitted[x.id] === 'locked').map((x) => x.name).join(', ') || 'nobody yet'}</div>}
        </div>
      </div>
      <div className="panel">
        <div className="panel-h"><span className="caps">History</span></div>
        <div className="panel-b scroll">
          {g.results.length === 0 ? <div className="empty">No rounds resolved yet.</div> :
            <table className="t"><thead><tr><th>Player</th>{g.results.map((r: any) => <th key={r.round}>R{r.round}</th>)}<th>Credits</th></tr></thead>
              <tbody>{v.players.map((p) => <tr key={p.id} className={p.id === v.me ? 'me' : ''}><td>{p.name}</td>
                {g.results.map((r: any) => { const s = r.subs[p.id]; return <td key={r.round} className="num small" title={`predicted ${s.predict ?? '–'}${r.readBy[p.id] ? `, read by ${nameOf(v, r.readBy[p.id])}` : ''}`}>{s.choice ?? '–'}<span className="dim">/{s.predict ?? '–'}</span>{r.readBy[p.id] && <span className="bad"> ✕</span>} <span className="gold">+{r.earned[p.id]}</span></td>; })}
                <td className="num">{v.accounts[p.id]?.cr ?? 0}</td></tr>)}</tbody></table>}
          <div className="tiny dim">Cells: chosen / predicted · ✕ = read · + credits earned.</div>
        </div>
      </div>
    </>
  );
}
