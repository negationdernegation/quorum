import { useEffect, useState } from 'react';
import { audioPrefs } from './audio';
import { Emblem, Modal } from './components/ui';
import { Match } from './components/Match';
import { Replay } from './components/Replay';
import { Hall } from './components/Hall';
import { Architect } from './components/Architect';
import { Leaders, Profile } from './components/Pages';
import { api, get, go, logout, request, send, setSession, toast, useStore } from './net';

export function App() {
  const token = useStore((s) => s.token);
  const user = useStore((s) => s.user);
  const route = useStore((s) => s.route);
  const conn = useStore((s) => s.conn);
  const toasts = useStore((s) => s.toasts);
  const [settings, setSettings] = useState(false);
  const inMatch = useStore((s) => (s.route.name === 'room' ? !!s.rooms[s.route.id]?.view : false));

  return (
    <div className="app marble">
      {!inMatch && (
        <div className="topbar">
          <div className="wordmark" onClick={() => go({ name: 'hall' })}>QUOR<span>U</span>M</div>
          {user && <>
            <button className="btn ghost sm" onClick={() => go({ name: 'hall' })}>Hall</button>
            <button className="btn ghost sm" onClick={() => go({ name: 'history' })}>History</button>
            <button className="btn ghost sm" onClick={() => go({ name: 'leaders' })}>Standings</button>
            <button className="btn ghost sm" onClick={() => go({ name: 'architect' })}>Architect</button>
            <div className="right row">
              <span className="conn"><span className={`dot ${conn === 'open' ? 'on' : ''}`} />{conn === 'open' ? 'Connected' : conn === 'connecting' ? 'Connecting…' : 'Reconnecting…'}</span>
              <a className="dim small" href={`#/profile/${user.id}`} onClick={(e) => { e.preventDefault(); go({ name: 'profile', id: user.id }); }}>{user.name}{user.guest ? ' · guest' : ''}</a>
              <button className="btn ghost sm" onClick={() => setSettings(true)} aria-label="Settings">⚙</button>
              <button className="btn ghost sm" onClick={logout}>Leave</button>
            </div>
          </>}
        </div>
      )}
      <div className="main">
        {!token ? <Gate /> : !user ? <div className="gate"><span className="caps">Connecting to the institution…</span></div>
          : route.name === 'room' ? <RoomRoute id={route.id} />
          : route.name === 'replay' ? <Replay id={route.id} />
          : route.name === 'history' ? <History />
          : route.name === 'leaders' ? <Leaders />
          : route.name === 'profile' ? <Profile id={route.id} />
          : route.name === 'architect' ? <Architect id={route.id} />
          : <Hall />}
      </div>
      {settings && <Settings onClose={() => setSettings(false)} />}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind ?? ''}`}>{t.text}</div>)}</div>
    </div>
  );
}

export function Settings({ onClose }: { onClose: () => void }) {
  const [vol, setVol] = useState(audioPrefs.volume);
  const [muted, setMuted] = useState(audioPrefs.muted);
  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="col">
        <label className="field">Cue volume <input type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => { setVol(+e.target.value); audioPrefs.volume = +e.target.value; }} /></label>
        <label className="row"><input type="checkbox" checked={muted} onChange={(e) => { setMuted(e.target.checked); audioPrefs.muted = e.target.checked; }} /> Silence all sound</label>
        <p className="dim small">Animation follows your system’s reduced-motion setting.</p>
      </div>
    </Modal>
  );
}

function Gate() {
  const [mode, setMode] = useState<'guest' | 'login' | 'register'>('guest');
  const [name, setName] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  const submit = async () => {
    setErr('');
    try {
      const r = mode === 'guest' ? await api('/api/guest', { name }) : mode === 'login' ? await api('/api/login', { username: name, password: pw }) : await api('/api/register', { username: name, password: pw, displayName: name });
      setSession(r.token, r.user);
    } catch (e: any) { setErr(e.message); }
  };
  return (
    <div className="gate">
      <div className="gate-inner">
        <div className="emblem-line" />
        <h1>QUORUM</h1>
        <div className="sub">The Architecture of Deception</div>
        <div className="panel">
          <div className="tabs">{(['guest', 'login', 'register'] as const).map((m) => <button key={m} className={`tab ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>{m === 'guest' ? 'Enter as guest' : m === 'login' ? 'Sign in' : 'Create account'}</button>)}</div>
          <form className="panel-b col" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <label className="field">{mode === 'guest' ? 'The name others will know you by' : 'Username'}<input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={20} autoComplete="username" /></label>
            {mode !== 'guest' && <label className="field">Password{mode === 'register' && ' (10+ characters)'}<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
            {err && <div className="err">{err}</div>}
            <button className="btn primary" type="submit">Enter</button>
            <p className="dim tiny">All competition is fictional and uses virtual credits only. Nothing here has cash value. Keep negotiations inside the game — contact details are removed from messages.</p>
          </form>
        </div>
      </div>
    </div>
  );
}

export function Rules({ id }: { id: string }) {
  const g = get().games.find((x) => x.id === id);
  if (!g) return null;
  return (
    <div>
      <p className="plain">{g.tagline}</p>
      <ol className="rules">{g.rulesShort.map((r, i) => <li key={i}>{r}</li>)}</ol>
      <p className="dim small">Every match also offers the shared toolkit: public, private and group conversation; server-enforced contracts with escrow and conditions; unenforced promises; verified records; sealed commitments; and a private notebook.</p>
    </div>
  );
}

function RoomRoute({ id }: { id: string }) {
  const entry = useStore((s) => s.rooms[id]);
  useEffect(() => { if (get().conn === 'open') send({ t: 'room.join', roomId: id }); }, [id]);
  if (!entry) return <div className="gate"><span className="caps">Entering the chamber…</span></div>;
  if (entry.view) return <Match id={id} />;
  return <RoomLobby id={id} />;
}

function RoomLobby({ id }: { id: string }) {
  const entry = useStore((s) => s.rooms[id])!;
  const user = useStore((s) => s.user)!;
  const r = entry.room;
  const g = get().games.find((x) => x.id === r.gameId)!;
  const host = r.hostId === user.id;
  const me = r.members.find((m) => m.userId === user.id);
  const link = `${location.origin}/#/join/${r.code}`;
  const startable = r.members.length >= g.minPlayers && (!(r as any).bestOf || r.members.length === 2) && r.members.every((m) => m.ready || m.userId === r.hostId);
  const setCfg = (k: string, v: any) => send({ t: 'room.config', room: id, config: { [k]: v } });
  return (
    <div className="roomview">
      <div className="col" style={{ gap: 18 }}>
        <div className="panel">
          <div className="panel-h"><Emblem id={g.id} className="" /><div><div className="caps">{g.chamber}</div><h2 style={{ fontSize: 30 }}>{r.name}</h2></div></div>
          <div className="panel-b">
            <div className="row wrap" style={{ gap: 20 }}>
              <div><div className="caps">Room code</div><div className="code-big">{r.code}</div></div>
              <div className="col" style={{ gap: 4 }}>
                <button className="btn sm" onClick={() => { navigator.clipboard?.writeText(link); toast('Invitation link copied.'); }}>Copy invitation link</button>
                <span className="dim tiny">{r.visibility === 'public' ? 'Listed publicly' : 'Private'}{r.hasPassword ? ' · password protected' : ''}{r.allowSpectators ? ' · spectators allowed' : ''}{(r as any).ranked ? ' · ranked' : ''}{(r as any).bestOf ? ` · best of ${(r as any).bestOf} (needs exactly two players)` : ''}</span>
              </div>
            </div>
          </div>
        </div>
        <div className="panel">
          <div className="panel-h"><span className="caps">Participants</span><span className="dim small right">{r.members.length} / {g.maxPlayers} · minimum {g.minPlayers}</span></div>
          <div>
            {r.members.map((m) => (
              <div key={m.userId} className="row" style={{ padding: '9px 14px', borderBottom: '1px solid var(--line)' }}>
                <span className={`dot ${entry.presence?.[m.userId] !== false ? 'on' : ''}`} />
                <span className="grow">{m.name}{m.userId === r.hostId && <span className="badge gold" style={{ marginLeft: 8 }}>host</span>}</span>
                <span className={`badge ${m.ready || m.userId === r.hostId ? 'ok' : ''}`}>{m.ready || m.userId === r.hostId ? 'ready' : 'not ready'}</span>
                {host && m.userId !== user.id && <button className="btn ghost sm" onClick={() => send({ t: 'room.kick', room: id, user: m.userId })}>Remove</button>}
              </div>
            ))}
          </div>
          <div className="panel-b row">
            {me && !host && <button className={`btn ${me.ready ? '' : 'primary'}`} onClick={() => send({ t: 'room.ready', room: id, ready: !me.ready })}>{me.ready ? 'Not ready' : 'I am ready'}</button>}
            {host && <button className="btn primary" disabled={!startable} onClick={() => request({ t: 'room.start', room: id }).catch((e) => toast(e.message, 'bad'))}>Begin the match</button>}
            {!me && <span className="dim small">You are watching this lobby.</span>}
            <button className="btn ghost right" onClick={() => { send({ t: 'room.leave', room: id }); go({ name: 'hall' }); }}>Leave room</button>
          </div>
        </div>
      </div>
      <div className="col" style={{ gap: 18 }}>
        <div className="panel">
          <div className="panel-h"><span className="caps">Configuration</span>{!host && <span className="dim tiny right">set by the host</span>}</div>
          <div className="panel-b col">
            {g.configFields.map((f: any) => (
              <label key={f.key} className="row small">
                <span className="grow">{f.label}</span>
                {f.type === 'number' && <input type="number" min={f.min} max={f.max} step={f.step ?? 1} disabled={!host} defaultValue={r.config[f.key]} onBlur={(e) => setCfg(f.key, +e.target.value)} />}
                {f.type === 'boolean' && <input type="checkbox" disabled={!host} checked={!!r.config[f.key]} onChange={(e) => setCfg(f.key, e.target.checked)} />}
                {f.type === 'select' && <select disabled={!host} value={r.config[f.key]} onChange={(e) => setCfg(f.key, e.target.value)}>{f.options.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}
              </label>
            ))}
            <label className="row small"><span className="grow">Pace (all timers ×)</span>
              <select disabled={!host} value={r.config.timeScale ?? 1} onChange={(e) => setCfg('timeScale', +e.target.value)}>{[0.5, 0.75, 1, 1.5, 2].map((x) => <option key={x} value={x}>{x}×</option>)}</select></label>
          </div>
        </div>
        <div className="panel"><div className="panel-h"><span className="caps">Rules</span></div><div className="panel-b"><Rules id={g.id} /></div></div>
      </div>
    </div>
  );
}

function History() {
  const [list, setList] = useState<any[] | null>(null);
  useEffect(() => { api('/api/history').then(setList).catch((e) => toast(e.message, 'bad')); }, []);
  const games = useStore((s) => s.games);
  return (
    <div className="hall">
      <div className="hall-h"><div><div className="caps">Record</div><h2>Your concluded matches</h2></div></div>
      <div className="panel">
        {!list ? <div className="panel-b empty">Loading…</div> : list.length === 0 ? <div className="panel-b empty">No concluded matches yet.</div> :
          <table className="t"><thead><tr><th>Match</th><th>Game</th><th>Outcome</th><th>Ended</th><th /></tr></thead><tbody>
            {list.map((m) => (
              <tr key={m.id}><td>{m.name}</td><td className="dim">{games.find((g) => g.id === m.gameId)?.title ?? (m.gameId.startsWith('custom:') ? 'Community chamber' : m.gameId)}</td>
                <td>Rank {m.rank} of {m.of} · <span className="num">{m.score}</span>{m.won && <span className="badge gold" style={{ marginLeft: 6 }}>victor</span>}</td>
                <td className="dim small">{m.endedAt ? new Date(m.endedAt).toLocaleString() : ''}</td>
                <td><button className="btn sm" onClick={() => go({ name: 'replay', id: m.id })}>Analysis</button></td></tr>
            ))}
          </tbody></table>}
      </div>
    </div>
  );
}
