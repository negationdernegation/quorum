import { useEffect, useMemo, useState } from 'react';
import { api, go, toast, useStore } from '../net';
import { BOARDS } from './Match';
import { GenericBoard } from '../games/Generic';
import { nameOf, ScoreChart } from './ui';
import { describeContract } from './Contracts';

export function Replay({ id }: { id: string }) {
  const [persp, setPersp] = useState<'self' | 'omniscient'>('self');
  const [data, setData] = useState<any>(null);
  const [i, setI] = useState(0);
  const games = useStore((s) => s.games);
  useEffect(() => { setData(null); api(`/api/replay/${id}?perspective=${persp}`).then((d) => { setData(d); setI(d.frames.length - 1); }).catch((e) => toast(e.message, 'bad')); }, [id, persp]);
  const frame = data?.frames[i];
  const view: any = useMemo(() => frame && {
    id, gameId: data.meta.gameId, players: data.players, me: data.me, resources: data.resources, accounts: frame.accounts, game: frame.game, board: frame.board,
    phase: { key: 'replay', label: frame.label, round: frame.round, ready: [], readyAdvance: false, comms: {}, endsAt: null },
    status: 'finished', reveal: persp === 'omniscient', timeline: data.timeline.filter((t: any) => t.seq <= frame.seq), contracts: data.contracts,
    evidence: [], commitments: [], channels: [], events: [], facts: [], scores: frame.scores, scoreHistory: data.scoreHistory, result: data.result, highlights: data.highlights, config: {},
  }, [frame, data, persp]);
  if (!data) return <div className="gate"><span className="caps">Reconstructing the match from its event log…</span></div>;
  const Board = BOARDS[data.meta.gameId] ?? GenericBoard;
  const ks = data.contracts;
  const defaults = ks.flatMap((c: any) => c.defaults);
  return (
    <div className="hall">
      <div className="hall-h">
        <div><div className="caps">Analysis · {games.find((g) => g.id === data.meta.gameId)?.title ?? data.meta.title}</div><h2>{data.meta.name}</h2><div className="dim">{data.result?.summary}</div></div>
        <div className="row right">
          <button className={`btn sm ${persp === 'self' ? 'active' : ''}`} onClick={() => setPersp('self')}>Your perspective</button>
          <button className={`btn sm ${persp === 'omniscient' ? 'active' : ''}`} onClick={() => setPersp('omniscient')}>Omniscient (hidden game information)</button>
          <button className="btn ghost sm" onClick={() => go({ name: 'hall' })}>Hall</button>
        </div>
      </div>
      <div className="panel panel-b" style={{ marginBottom: 14 }}>
        <div className="row">
          <button className="btn sm" disabled={i === 0} onClick={() => setI(i - 1)}>◀</button>
          <input type="range" className="grow" min={0} max={data.frames.length - 1} value={i} onChange={(e) => setI(+e.target.value)} aria-label="Replay position" />
          <button className="btn sm" disabled={i >= data.frames.length - 1} onClick={() => setI(i + 1)}>▶</button>
          <span className="small" style={{ minWidth: 260 }}>{i + 1}/{data.frames.length} · <strong>{frame.label}</strong></span>
        </div>
        <div className="dim tiny">Rebuilt deterministically from the authoritative command log. Private conversations are never included; the omniscient view adds only what the game’s disclosure policy reveals after the match (choices, bids, clues, fundamentals).</div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)', gap: 14 }}>
        <div className="board" style={{ overflow: 'visible' }}><Board v={view} room={id} readOnly /></div>
        <div className="col" style={{ gap: 14 }}>
          <div className="panel panel-b">
            <div className="caps">Score trajectory</div>
            {data.scoreHistory.length > 1 ? <ScoreChart history={data.scoreHistory} players={data.players} /> : <div className="empty">Scores were hidden during play in this game.</div>}
            {frame.scores && <table className="t"><tbody>{data.players.map((p: any) => <tr key={p.id} className={p.id === data.me ? 'me' : ''}><td>{p.name}</td><td className="num">{frame.scores[p.id]}</td></tr>)}</tbody></table>}
          </div>
          <div className="panel panel-b">
            <div className="caps">Turning points</div>
            <ul className="small">{data.highlights.map((h: string, k: number) => <li key={k}>{h}</li>)}</ul>
            <div className="small dim">Contracts visible to you: {ks.length} · binding or completed {ks.filter((c: any) => c.status === 'completed' || c.status === 'active').length} · void {ks.filter((c: any) => c.status === 'void').length} · defaults {defaults.length}</div>
          </div>
          <div className="panel panel-b">
            <div className="caps">Agreements</div>
            {ks.filter((c: any) => c.status !== 'void').map((c: any) => <div key={c.id} className="card small" style={{ marginTop: 6 }}><strong>{c.id} · {c.title}</strong> <span className="dim">({c.parties.map((p: string) => nameOf(view, p)).join(', ')})</span>{describeContract(view, c).slice(0, -1).map((l, k) => <div key={k}>{l}</div>)}</div>)}
            {ks.filter((c: any) => c.status !== 'void').length === 0 && <div className="empty">None concluded.</div>}
          </div>
          <div className="panel panel-b scroll" style={{ maxHeight: 360 }}>
            <div className="caps">Timeline to this point</div>
            {view.timeline.slice().reverse().slice(0, 120).map((t: any) => <div key={t.seq} className="small" style={{ borderBottom: '1px solid var(--line)', padding: '4px 0' }}><span className="badge">{t.kind}</span> {t.text}</div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
