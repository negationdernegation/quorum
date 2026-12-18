import { useEffect, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act } from '../net';
import { cue } from '../audio';
import { nameOf } from '../components/ui';

export function abilityText(a: any) {
  switch (a.kind) {
    case 'yield': return `Yield — pays ${a.k} credits per lot to shareholders`;
    case 'seat': return `Seat — ${a.k} council vote${a.k > 1 ? 's' : ''}, split by shares`;
    case 'lens': return 'Lens — the winner learns one sector fundamental they lack';
    case 'guild': return `Guild — +${a.k} base value to every other owned asset in its sector`;
    case 'toll': return `Toll — receives ${a.pct}% of every later winning bid in its sector`;
    case 'mandate': return 'Mandate — the controlling holder may set the next lot’s auction format';
    default: return 'No property — pure base value';
  }
}

export function AuctionBoard({ v, room, readOnly }: { v: MatchView; room: string; readOnly?: boolean }) {
  const g: any = v.game;
  const cur = g.current;
  const a = cur?.asset;
  const ph = v.phase.key;
  const me = v.me;
  const myCr = me ? v.accounts[me]?.cr ?? 0 : 0;
  const minBid = g.high ? g.high.amount + Math.max(1, Math.ceil(g.high.amount * 0.05)) : 1;
  const [bid, setBid] = useState<number>(minBid);
  useEffect(() => setBid((b) => Math.max(b, minBid)), [minBid]);
  const [sealed, setSealed] = useState<number>(g.mySealed?.amount ?? 0);
  const myWeight = me ? g.weights[me] ?? 0 : 0;
  const council = g.councils.find((c: any) => c.afterLot === g.lot && !c.result);
  const [va, setVa] = useState(''); const [vb, setVb] = useState('');
  const controlsMandate = me && g.assets.some((x: any) => x.ability.kind === 'mandate' && x.controller === me);
  const shares = (pid: string, aid: string) => v.accounts[pid]?.[`a:${aid}`] ?? 0;
  const S = g.sectors;
  return (
    <>
      <div className="panel panel-b">
        <div className="row wrap" style={{ gap: 18 }}>
          {Object.entries(S).map(([k, s]: any) => (
            <div key={k} className="card" style={{ minWidth: 120 }}>
              <div className="caps">{s.glyph} {s.name}</div>
              <div className="big-stat">{g.fundamentals[k] != null ? `×${(g.fundamentals[k] / 10).toFixed(1)}` : <span className="dim">?</span>}</div>
              <div className="tiny dim">{g.charter === k && 'chartered (yields ×2) '}{g.elevate === k && 'ELEVATED ×2 '}{g.diminish === k && 'DIMINISHED ×½'}{g.fundamentals[k] == null && 'fundamental unknown to you'}</div>
            </div>
          ))}
          <div className="right"><div className="caps">Your credits</div><div className="big-stat gold">{me ? myCr : '—'}</div>{me && <div className="tiny dim">Book wealth {g.book[me]} (before hidden multipliers)</div>}</div>
        </div>
      </div>
      {cur && (
        <div className="panel panel-b">
          <div className="lot-card">
            <div className="glyph">{S[a.sector].glyph}</div>
            <div>
              <div className="caps">Lot {cur.n} of {g.lots.length} · {S[a.sector].name} · {g.formats[cur.format]}</div>
              <h2 style={{ fontSize: 30 }}>{a.name}</h2>
              <div>{abilityText(a.ability)}</div>
              <div className="dim small">Base value {a.base}{g.assets.find((x: any) => x.id === a.id)?.book !== a.base && ` (book ${g.assets.find((x: any) => x.id === a.id)?.book} with guilds)`} · 10 shares</div>
            </div>
          </div>
          {ph === 'negotiate' && controlsMandate && !readOnly && (
            <div className="row" style={{ marginTop: 10 }}><span className="small">You control a mandate. Format for this lot:</span>
              {Object.entries(g.formats).map(([k, label]: any) => <button key={k} className={`btn sm ${cur.format === k ? 'active' : ''}`} onClick={() => act(room, { kind: 'game', action: { type: 'mandate', format: k } })}>{label}</button>)}</div>
          )}
          {ph === 'auction' && cur.format === 'english' && (
            <div className="row wrap" style={{ marginTop: 12, gap: 16 }}>
              <div><div className="caps">High bid</div><div className="big-stat">{g.high ? g.high.amount : '—'}</div><div className="small">{g.high ? nameOf(v, g.high.player) : 'no bids yet'}</div></div>
              {me && !readOnly && <div className="row">
                <input type="number" min={minBid} max={myCr + (g.high?.player === me ? g.high.amount : 0)} value={bid} onChange={(e) => setBid(+e.target.value)} />
                {[minBid, minBid + 5, minBid + 10].map((x) => <button key={x} className="btn sm" onClick={() => setBid(x)}>{x}</button>)}
                <button className="btn primary" disabled={g.high?.player === me && bid <= g.high.amount} onClick={() => { cue('confirm'); act(room, { kind: 'game', action: { type: 'bid', amount: bid } }); }}>Bid {bid}</button>
              </div>}
              <div className="dim small">The high bid is held from the bidder’s credits and released when outbid. A bid in the final seconds extends the clock.</div>
            </div>
          )}
          {ph === 'auction' && cur.format !== 'english' && (
            <div className="row wrap" style={{ marginTop: 12 }}>
              {me && !readOnly && <>
                <input type="number" min={0} max={myCr} value={sealed} onChange={(e) => setSealed(+e.target.value)} disabled={g.mySealed?.locked} />
                <button className="btn" disabled={g.mySealed?.locked} onClick={() => act(room, { kind: 'game', action: { type: 'bid', amount: sealed } }, 'Sealed bid saved (reversible).')}>Save</button>
                <button className="btn primary" disabled={g.mySealed?.locked} onClick={() => { cue('confirm'); act(room, { kind: 'game', action: { type: 'bid', amount: sealed, lock: true } }, 'Sealed bid locked.'); }}>Lock {sealed === 0 ? '(pass)' : sealed}</button>
              </>}
              <span className="dim small">{cur.format === 'vickrey' ? 'Highest bid wins and pays the second-highest bid.' : 'Highest bid wins and pays its own bid.'} Submitted: {v.players.filter((p) => g.sealedStatus[p.id] !== 'none').map((p) => p.name).join(', ') || 'nobody'}.</span>
            </div>
          )}
          {ph === 'council' && council && (
            <div style={{ marginTop: 12 }}>
              <div className="caps">Council {council.n === 1 ? 'I — the yield charter' : 'II — the final decree'}</div>
              <div className="small">Your voting weight: <span className="num gold">{(myWeight / 10).toFixed(1)}</span>. Voted: {council.voted.map((p: string) => nameOf(v, p)).join(', ') || 'nobody'}.</div>
              {myWeight > 0 && !readOnly && !council.myVote && <div className="row" style={{ marginTop: 6 }}>
                <select value={va} onChange={(e) => setVa(e.target.value)}><option value="">{council.n === 1 ? 'Charter…' : 'Elevate…'}</option>{Object.entries(S).map(([k, s]: any) => <option key={k} value={k}>{s.name}</option>)}</select>
                {council.n === 2 && <select value={vb} onChange={(e) => setVb(e.target.value)}><option value="">Diminish…</option>{Object.entries(S).map(([k, s]: any) => <option key={k} value={k}>{s.name}</option>)}</select>}
                <button className="btn primary" disabled={!va || (council.n === 2 && (!vb || vb === va))} onClick={() => act(room, { kind: 'game', action: { type: 'vote', a: va, b: vb || undefined } }, 'Vote cast.')}>Cast vote</button>
              </div>}
              {council.myVote && <div className="small ok">Your vote is cast.</div>}
            </div>
          )}
        </div>
      )}
      <div className="panel">
        <div className="panel-h"><span className="caps">Catalogue & ownership</span><span className="dim tiny right">shares out of 10 · public</span></div>
        <div className="panel-b scroll">
          <table className="t">
            <thead><tr><th>Lot</th><th>Asset</th><th>Property</th><th>Base</th><th>Format</th><th>Outcome</th>{v.players.map((p) => <th key={p.id} title={p.name}>{p.name.slice(0, 6)}</th>)}{v.reveal && <th>Final value</th>}</tr></thead>
            <tbody>{g.lots.map((l: any) => { const x = g.assets.find((y: any) => y.id === l.asset); return (
              <tr key={l.n} className={l.n === g.lot ? 'me' : ''}>
                <td className="num">{l.n}</td><td>{S[x.sector].glyph} {x.name}</td><td className="small">{abilityText(x.ability).split(' — ')[0]}</td><td className="num">{x.book}</td><td className="small dim">{g.formats[l.format].split(' ')[0]}</td>
                <td className="small">{l.result ? (l.result.winner ? `${nameOf(v, l.result.winner)} · ${l.result.price}` : 'retired') : l.n === g.lot ? 'on the block' : '—'}</td>
                {v.players.map((p) => <td key={p.id} className="num">{shares(p.id, x.id) || ''}</td>)}
                {v.reveal && <td className="num gold">{x.value}</td>}
              </tr>); })}</tbody>
          </table>
        </div>
      </div>
      {g.councils.some((c: any) => c.result) && (
        <div className="panel panel-b">
          <div className="caps">Council records</div>
          {g.councils.filter((c: any) => c.result).map((c: any) => (
            <div key={c.n} className="small" style={{ marginTop: 6 }}>
              <strong>Council {c.n === 1 ? 'I' : 'II'}:</strong> {c.n === 1 ? (c.result.a ? `charter to ${S[c.result.a].name}` : 'deadlock') : `${c.result.a ? `elevate ${S[c.result.a].name}` : 'no elevation'}; ${c.result.b ? `diminish ${S[c.result.b].name}` : 'no diminution'}`}
              {c.votes && <span className="dim"> — votes: {Object.entries(c.votes).map(([p, vv]: any) => `${nameOf(v, p)} (${((c.result.weights[p] ?? 0) / 10).toFixed(1)}): ${S[vv.a].name}${vv.b ? ` / ${S[vv.b].name}` : ''}`).join('; ')}</span>}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
