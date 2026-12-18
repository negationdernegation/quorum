import { useEffect, useState } from 'react';
import { api, go, toast, useStore } from '../net';

const RANKS = ['Initiate', 'Observer', 'Analyst', 'Strategist', 'Architect', 'Arbiter', 'Sovereign', 'Paradox'];

export function Leaders() {
  const games = useStore((s) => s.games);
  const BOARDS: [string, string][] = [['group', 'All group games'], ['duel', 'All duels'], ...games.filter((g: any) => g.kind === 'game' || g.kind === 'duel').map((g) => [g.id, g.title] as [string, string])];
  const [board, setBoard] = useState('group');
  const [data, setData] = useState<any>(null);
  useEffect(() => { setData(null); api(`/api/leaderboard?board=${board}`).then(setData).catch((e) => toast(e.message, 'bad')); }, [board]);
  return (
    <div className="hall">
      <div className="hall-h"><div><div className="caps">The Standings</div><h2>Leaderboards</h2><div className="dim small">Ranked matches only. Ordered by conservative skill (rating − 2 × deviation), so a few lucky wins do not top the table.</div></div>
        <select className="right" value={board} onChange={(e) => setBoard(e.target.value)} aria-label="Board">{BOARDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      <div className="panel">
        {!data ? <div className="panel-b empty">Loading…</div> : data.entries.length === 0 ? <div className="panel-b empty">No ranked results on this board yet. Join a ranked queue from the Hall to appear here.</div> :
          <table className="t"><thead><tr><th>#</th><th>Player</th><th>Rank</th><th className="num">Rating</th><th className="num">± dev.</th><th className="num">Matches</th><th className="num">Wins</th></tr></thead><tbody>
            {data.entries.map((e: any, i: number) => <tr key={e.userId}><td className="num">{i + 1}</td><td><a href={`#/profile/${e.userId}`} onClick={(ev) => { ev.preventDefault(); go({ name: 'profile', id: e.userId }); }}>{e.name}</a></td><td><span className="badge gold">{e.rank}</span></td><td className="num">{e.r}</td><td className="num dim">{e.rd}</td><td className="num">{e.n}</td><td className="num">{e.wins}</td></tr>)}
          </tbody></table>}
      </div>
      <p className="dim tiny" style={{ marginTop: 10 }}>Ranks, from the first: {RANKS.join(' → ')}. A new season begins every quarter; ratings are carried over with their uncertainty widened.</p>
    </div>
  );
}

const SIGILS = ['◇', '▢', '△', '○', '◈', '✦', '☉', '⬡'];
const ACCENTS = ['gold', 'ivory', 'azure', 'verdigris', 'vermilion'];

export function Profile({ id }: { id: string }) {
  const me = useStore((s) => s.user);
  const games = useStore((s) => s.games);
  const [p, setP] = useState<any>(null);
  const [all, setAll] = useState<Record<string, { title: string; text: string }>>({});
  const load = () => api(`/api/profile/${id}`).then(setP).catch((e) => toast(e.message, 'bad'));
  useEffect(() => { load(); api('/api/achievements').then(setAll).catch(() => {}); }, [id]);
  if (!p) return <div className="gate"><span className="caps">Loading…</span></div>;
  const own = me?.id === p.id;
  const setProf = async (o: any) => { try { await api('/api/me/profile', o); load(); } catch (e: any) { toast(e.message, 'bad'); } };
  const earned = new Set(p.achievements.map((a: any) => a.key));
  const title = (g: string) => g === 'group' ? 'All group games' : g === 'duel' ? 'All duels' : games.find((x) => x.id === g)?.title ?? g;
  return (
    <div className="hall">
      <div className="hall-h">
        <div className="row" style={{ gap: 16 }}>
          <span className={`sigil acc-${p.profile.accent}`}>{p.profile.sigil}</span>
          <div><div className="caps">{p.guest ? 'Guest' : 'Member'}</div><h2>{p.name}</h2></div>
        </div>
      </div>
      {own && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div className="panel-h"><span className="caps">Your presentation</span></div>
          <div className="panel-b row wrap" style={{ gap: 18 }}>
            <div className="row" style={{ gap: 4 }}>{SIGILS.map((s) => <button key={s} className={`btn sm ${p.profile.sigil === s ? 'active' : ''}`} onClick={() => setProf({ sigil: s })}>{s}</button>)}</div>
            <div className="row" style={{ gap: 4 }}>{ACCENTS.map((a) => <button key={a} className={`btn sm acc-${a} ${p.profile.accent === a ? 'active' : ''}`} onClick={() => setProf({ accent: a })}>{a}</button>)}</div>
            <label className="row small"><input type="checkbox" checked={p.profile.publicStats} onChange={(e) => setProf({ publicStats: e.target.checked })} /> Show my ratings and match history to others</label>
          </div>
        </div>
      )}
      <div className="arch-grid">
        <div className="panel">
          <div className="panel-h"><span className="caps">Ratings</span></div>
          {!p.ratings ? <div className="panel-b empty">This player keeps their record private.</div> : Object.keys(p.ratings).length === 0 ? <div className="panel-b empty">No ranked matches yet.</div> :
            <table className="t"><thead><tr><th>Board</th><th>Rank</th><th className="num">Rating</th><th className="num">Matches</th><th className="num">Wins</th></tr></thead><tbody>
              {Object.entries(p.ratings).map(([k, r]: any) => <tr key={k}><td>{title(k)}</td><td><span className="badge gold">{r.rank}</span></td><td className="num">{Math.round(r.r)} <span className="dim">± {Math.round(r.rd)}</span></td><td className="num">{r.n}</td><td className="num">{r.wins}</td></tr>)}
            </tbody></table>}
          {p.history && p.history.length > 0 && <>
            <div className="panel-h" style={{ borderTop: '1px solid var(--line)' }}><span className="caps">Recent matches</span></div>
            <table className="t"><tbody>{p.history.map((h: any) => <tr key={h.id}><td>{h.name}</td><td className="dim">{title(h.gameId)}</td><td>{h.rank} of {h.of}{h.won && <span className="badge gold" style={{ marginLeft: 6 }}>victor</span>}</td><td><button className="btn sm" onClick={() => go({ name: 'replay', id: h.id })}>Analysis</button></td></tr>)}</tbody></table>
          </>}
        </div>
        <div className="panel">
          <div className="panel-h"><span className="caps">Distinctions</span><span className="dim small right">{earned.size} of {Object.keys(all).length || '…'}</span></div>
          <div className="panel-b ach">
            {Object.entries(all).map(([k, a]) => <div key={k} className={earned.has(k) ? '' : 'lock'}><div className="gold small">{a.title}</div><div className="dim tiny">{a.text}</div></div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
