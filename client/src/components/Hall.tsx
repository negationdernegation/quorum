import { useEffect, useState } from 'react';
import { api, get, go, request, toast, useStore } from '../net';
import { Rules } from '../App';
import { Emblem, Modal } from './ui';

const NONE: string[] = [];
const NOQ: Record<string, number> = {};

export function Hall() {
  const games = useStore((s) => s.games);
  const lobby = useStore((s) => s.lobby);
  const myRooms = useStore((s) => s.myRooms);
  const inQueue = useStore((s) => s.inQueue) ?? NONE;
  const queues = useStore((s) => s.queues) ?? NOQ;
  const [code, setCode] = useState('');
  const [create, setCreate] = useState<{ gameId: string; title?: string } | null>(null);
  const [rules, setRules] = useState<string | null>(null);
  const [custom, setCustom] = useState<any[]>([]);
  const [wing, setWing] = useState<'game' | 'duel' | 'circuit' | 'community'>('game');
  useEffect(() => { api('/api/custom').then((r) => setCustom(r.games)).catch(() => {}); }, []);
  const join = async (o: any) => {
    try { const r = await request({ t: 'room.join', ...o }); go({ name: 'room', id: r.room }); }
    catch (e: any) { if (/password/i.test(e.message) && !o.password) { const pw = prompt('Room password'); if (pw) return join({ ...o, password: pw }); } toast(e.message, 'bad'); }
  };
  const queue = async (gameId: string, leave = false) => { try { await api('/api/queue', { gameId, leave }); toast(leave ? 'Left the queue.' : 'Queued for a ranked table. You will be taken there when it fills.'); request({ t: 'lobby.list' }); } catch (e: any) { toast(e.message, 'bad'); } };
  const shown = games.filter((g: any) => g.kind === wing);
  return (
    <div className="hall">
      <div className="hall-h">
        <div><div className="caps">The Grand Hall</div><h2>Choose a chamber</h2></div>
        <div className="row right wrap">
          <button className="btn ghost sm" onClick={() => go({ name: 'leaders' })}>Leaderboards</button>
          <button className="btn ghost sm" onClick={() => go({ name: 'architect' })}>The Architect</button>
          <form className="row" onSubmit={(e) => { e.preventDefault(); join({ code }); }}>
            <input placeholder="ROOM CODE" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={6} className="mono" style={{ width: 130, letterSpacing: '0.2em' }} aria-label="Room code" />
            <button className="btn" disabled={code.length < 6}>Join</button>
          </form>
        </div>
      </div>
      {myRooms.length > 0 && (
        <div className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-h"><span className="caps">Your open rooms</span></div>
          <div className="rooms-list">{myRooms.map((r: any) => <div className="roomrow" key={r.id}><span>{r.name} <span className="dim small">· {r.game}{r.ranked ? ' · ranked' : ''}</span></span><span className="badge">{r.status}</span><span className="dim small">{r.players}/{r.max}</span><button className="btn sm" onClick={() => join({ roomId: r.id })}>Return</button></div>)}</div>
        </div>
      )}
      <div className="tabs" style={{ marginBottom: 16 }}>
        {([['game', 'Chambers'], ['duel', 'The Duel Wing'], ['circuit', 'The Grand Circuit'], ['community', 'Community Chambers']] as const).map(([k, l]) => <button key={k} className={`tab ${wing === k ? 'on' : ''}`} onClick={() => setWing(k)}>{l}</button>)}
      </div>
      {wing !== 'community' && (
        <div className="chambers">
          {shown.map((x: any) => (
            <div className="chamber" key={x.id}>
              <Emblem id={x.id} className="emblem" />
              <div className="caps">{x.chamber}</div>
              <h3>{x.title}</h3>
              <div className="tag">{x.tagline}</div>
              <div className="meta"><span>{x.minPlayers === x.maxPlayers ? `${x.minPlayers} players` : `${x.minPlayers}–${x.maxPlayers} players`}</span><span>{x.duration}</span></div>
              <div className="skills">{x.skills.map((s: string) => <span key={s} className="badge">{s}</span>)}</div>
              <div className="actions wrap">
                <button className="btn primary" onClick={() => setCreate({ gameId: x.id })}>{x.kind === 'duel' ? 'Issue a challenge' : x.kind === 'circuit' ? 'Convene a circuit' : 'Open a room'}</button>
                {x.kind !== 'circuit' && (inQueue.includes(x.id)
                  ? <button className="btn active" onClick={() => queue(x.id, true)}>In ranked queue ({queues[x.id] ?? 1}) ✕</button>
                  : <button className="btn" onClick={() => queue(x.id)}>Ranked queue</button>)}
                <button className="btn ghost" onClick={() => setRules(x.id)}>Rules</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {wing === 'community' && (
        <div className="panel">
          <div className="panel-h"><span className="caps">Games designed by players in the Architect</span><button className="btn sm right" onClick={() => go({ name: 'architect' })}>Design a game</button></div>
          <div className="rooms-list">
            {custom.length === 0 && <div className="panel-b empty">No community games are published yet.</div>}
            {custom.map((c) => (
              <div className="roomrow" key={c.id} style={{ gridTemplateColumns: '1fr auto auto auto' }}>
                <span><strong>{c.title}</strong> {c.featured && <span className="badge gold">featured</span>}<br /><span className="dim small">{c.tagline} · by {c.author} · {c.players.min}–{c.players.max} players</span></span>
                <span className="small">{c.votes ? `★ ${c.rating} (${c.votes})` : 'unrated'}</span>
                <button className="btn sm" onClick={() => go({ name: 'architect', id: c.id })}>Inspect</button>
                <button className="btn sm primary" onClick={() => setCreate({ gameId: c.gameId, title: c.title })}>Open a room</button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="panel" style={{ marginTop: 22 }}>
        <div className="panel-h"><span className="caps">Open rooms</span><span className="dim small right">{lobby.length} listed</span></div>
        <div className="rooms-list">
          {lobby.length === 0 && <div className="panel-b empty">No public rooms are open. Open one and share its code.</div>}
          {lobby.map((r: any) => (
            <div className="roomrow" key={r.id}>
              <span>{r.name} <span className="dim small">· {r.game} · host {r.host}{r.bestOf ? ` · best of ${r.bestOf}` : ''}{r.ranked ? ' · ranked' : ''}</span> {r.hasPassword && <span className="badge">password</span>}</span>
              <span className={`badge ${r.status === 'running' ? 'gold' : ''}`}>{r.status === 'running' ? 'in progress' : 'gathering'}</span>
              <span className="dim small num">{r.players}/{r.max}</span>
              {r.status === 'lobby' ? <button className="btn sm" onClick={() => join({ roomId: r.id })}>Join</button> : r.allowSpectators ? <button className="btn sm" onClick={() => join({ roomId: r.id, spectate: true })}>Watch</button> : <span />}
            </div>
          ))}
        </div>
      </div>
      {create && <CreateRoom gameId={create.gameId} title={create.title} onClose={() => setCreate(null)} />}
      {rules && <Modal title={games.find((g: any) => g.id === rules)?.title} onClose={() => setRules(null)}><Rules id={rules} /></Modal>}
    </div>
  );
}

function CreateRoom({ gameId, title, onClose }: { gameId: string; title?: string; onClose: () => void }) {
  const g: any = get().games.find((x) => x.id === gameId);
  const [vis, setVis] = useState<'public' | 'private'>('public');
  const [pw, setPw] = useState(''); const [spec, setSpec] = useState(true); const [name, setName] = useState('');
  const [bestOf, setBestOf] = useState(0);
  const [format, setFormat] = useState('standard');
  const create = async () => {
    try {
      const r = await request({ t: 'room.create', opts: { gameId, visibility: vis, password: pw || undefined, allowSpectators: spec, name, bestOf: bestOf || undefined, config: gameId === 'circuit' ? { format } : undefined } });
      onClose(); go({ name: 'room', id: r.room });
    } catch (e: any) { toast(e.message, 'bad'); }
  };
  return (
    <Modal title={`${g?.kind === 'duel' ? 'Issue a challenge' : g?.kind === 'circuit' ? 'Convene a circuit' : 'Open a room'} — ${g?.title ?? title}`} onClose={onClose}>
      <div className="col">
        <label className="field">Room name (optional)<input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} /></label>
        {g?.duel && <label className="field">Series<select value={bestOf} onChange={(e) => setBestOf(+e.target.value)}><option value={0}>A single game</option><option value={3}>Best of three</option><option value={5}>Best of five</option><option value={7}>Championship — best of seven</option></select><span className="dim tiny">Each rematch is played under altered initial conditions, with the seats swapped.</span></label>}
        {gameId === 'circuit' && <label className="field">Format<select value={format} onChange={(e) => setFormat(e.target.value)}><option value="short">Short circuit — Mirror Protocol → Minority Paradox</option><option value="standard">Standard — Minority → Auction → Archive</option><option value="extended">Extended — Minority → Throne → Auction → Verdict → Final Axiom</option></select></label>}
        <div className="row">
          <button className={`btn ${vis === 'public' ? 'active' : ''}`} onClick={() => setVis('public')}>Public — listed in the Hall</button>
          <button className={`btn ${vis === 'private' ? 'active' : ''}`} onClick={() => setVis('private')}>Private — invitation only</button>
        </div>
        <label className="field">Password (optional)<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} maxLength={64} autoComplete="new-password" /></label>
        <label className="row small"><input type="checkbox" checked={spec} onChange={(e) => setSpec(e.target.checked)} /> Allow spectators (they see only public information)</label>
        <button className="btn primary" onClick={create}>Open the room</button>
      </div>
    </Modal>
  );
}
