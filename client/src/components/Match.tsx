import { ReactElement, useEffect, useMemo, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act, get, go, send, set, toast, useStore } from '../net';
import { Rules, Settings } from '../App';
import { fmtClock, Modal, nameOf, ScoreChart, useNow } from './ui';
import { Comms } from './Comms';
import { Contracts } from './Contracts';
import { Evidence } from './Evidence';
import { Timeline, Notebook, Calculator, Relations } from './Workspace';
import { MinorityBoard } from '../games/Minority';
import { MirrorBoard } from '../games/Mirror';
import { AuctionBoard } from '../games/Auction';
import { ArchiveBoard } from '../games/Archive';
import { GenericBoard } from '../games/Generic';

export const BOARDS: Record<string, (p: { v: MatchView; room: string; readOnly?: boolean }) => ReactElement> = {
  minority: MinorityBoard, mirror: MirrorBoard, auction: AuctionBoard, archive: ArchiveBoard,
};

export function Match({ id }: { id: string }) {
  const entry = useStore((s) => s.rooms[id])!;
  const tab = useStore((s) => s.wsTab);
  const v = entry.view!;
  const now = useNow(250) + entry.clockOffset;
  const [mtab, setMtab] = useState<'board' | 'ws' | 'players'>('board');
  const [help, setHelp] = useState(false);
  const [settings, setSettings] = useState(false);
  const [showResult, setShowResult] = useState(true);
  const game = get().games.find((g) => g.id === v.gameId);
  const remaining = v.phase.endsAt ? v.phase.endsAt - now : null;
  const ready = v.me ? v.phase.ready.includes(v.me) : false;
  const Board = BOARDS[v.gameId] ?? GenericBoard;
  const spectator = !v.me;
  const room = entry.room as any;

  const counts = useMemo(() => ({
    contracts: v.contracts.filter((c) => c.status === 'proposed' && v.me && c.parties.includes(v.me) && !c.signatures[v.me]).length,
    evidence: v.evidence.filter((r: any) => !r.sealed && v.me && r.holders?.includes(v.me)).length,
  }), [v]);

  const tabs: [string, string, number?][] = [['comms', 'Conversation'], ['contracts', 'Contracts', counts.contracts], ['evidence', 'Records', counts.evidence], ['timeline', 'Timeline'], ['relations', 'Relations'], ['notebook', 'Notebook'], ['calc', 'Calculator']];

  return (
    <div className="match">
      <div className="match-top">
      <div className="match-h">
        <div className="wordmark" style={{ fontSize: 16 }} onClick={() => go({ name: 'hall' })} title="Back to the Hall (the match continues)">Q<span>·</span></div>
        <div className="grow">
          <div className="caps">{game?.title} · {entry.room.name}{spectator && ' · spectating'}</div>
          <div className="phase-label">{v.phase.label}</div>
          {v.phase.hint && <div className="dim tiny">{v.phase.hint}</div>}
        </div>
        {v.status === 'running' && v.me && v.phase.readyAdvance && (
          <button className={`btn sm ${ready ? 'active' : ''}`} onClick={() => act(id, { kind: 'ready', ready: !ready })} title="When every active participant is ready, this phase ends early">
            {ready ? 'Ready ✓' : 'Ready'} <span className="dim num">{v.phase.ready.length}/{v.players.filter((p) => p.active).length}</span>
          </button>
        )}
        {remaining != null && v.status === 'running' && <div className={`clock ${remaining < 10_000 ? 'urgent' : ''}`} aria-live="off">{fmtClock(remaining)}</div>}
        {v.status !== 'running' && <button className="btn sm" onClick={() => setShowResult(true)}>Results</button>}
        <button className="btn ghost sm" onClick={() => setHelp(true)}>Rules</button>
        <button className="btn ghost sm" onClick={() => setSettings(true)} aria-label="Settings">⚙</button>
      </div>
      {(room.series || room.parent || room.next || (v.gameId === 'circuit' && (v.game as any).stageRooms?.[(v.game as any).stage])) && (
        <div className="row wrap small match-banner">
          {room.series && <span>Best-of-{room.series.bestOf} series · {room.series.players.map((p: any) => `${p.name} ${room.series.wins[p.userId] ?? 0}`).join(' — ')}{room.series.status === 'done' ? ` · champion: ${room.series.players.find((p: any) => p.userId === room.series.champion)?.name ?? 'undecided'}` : ` · game ${(room.series.games?.length ?? 0) + (v.status === 'running' ? 1 : 0)}`}</span>}
          {room.next && <button className="btn sm primary" onClick={() => go({ name: 'room', id: room.next })}>Next game in the series →</button>}
          {room.parent && <button className="btn sm" onClick={() => go({ name: 'room', id: room.parent.circuit })}>← Back to the Grand Circuit (stage {room.parent.stage})</button>}
          {v.gameId === 'circuit' && (v.game as any).stageRooms?.[(v.game as any).stage] && <button className="btn sm primary" onClick={() => go({ name: 'room', id: (v.game as any).stageRooms[(v.game as any).stage] })}>Enter stage {(v.game as any).stage} →</button>}
        </div>
      )}
      </div>
      <div className="match-body">
        <Players v={v} room={id} presence={entry.presence ?? {}} className={mtab === 'players' ? '' : 'm-hidden'} />
        <div className={`board ${mtab === 'board' ? '' : 'm-hidden'}`}><Board v={v} room={id} readOnly={spectator || v.status !== 'running'} /></div>
        <div className={`panel ws ${mtab === 'ws' ? '' : 'm-hidden'}`}>
          <div className="tabs" role="tablist">{tabs.map(([k, label, n]) => <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => set({ wsTab: k })}>{label}{n ? <span className="n">{n}</span> : null}</button>)}</div>
          <div className="ws-body">
            {tab === 'comms' && <Comms v={v} room={id} />}
            {tab === 'contracts' && <Contracts v={v} room={id} />}
            {tab === 'evidence' && <Evidence v={v} room={id} />}
            {tab === 'timeline' && <Timeline v={v} />}
            {tab === 'relations' && <Relations v={v} room={id} />}
            {tab === 'notebook' && <Notebook v={v} room={id} />}
            {tab === 'calc' && <Calculator room={id} />}
          </div>
        </div>
      </div>
      <div className="mobile-tabs">{(['board', 'ws', 'players'] as const).map((k) => <button key={k} className={mtab === k ? 'on' : ''} onClick={() => setMtab(k)}>{k === 'board' ? 'Board' : k === 'ws' ? 'Workspace' : 'Players'}</button>)}</div>
      {help && game && <Modal title={game.title} onClose={() => setHelp(false)}><Rules id={game.id} /></Modal>}
      {settings && <Settings onClose={() => setSettings(false)} />}
      {v.status !== 'running' && showResult && <Results v={v} room={id} onClose={() => setShowResult(false)} />}
    </div>
  );
}

function Players({ v, room, presence, className }: { v: MatchView; room: string; presence: Record<string, boolean>; className: string }) {
  const [menu, setMenu] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<Set<string>>(new Set());
  const g: any = v.game;
  // Show the game's primary resource: credits where they exist, otherwise the first one declared.
  const key = v.resources.cr ? 'cr' : Object.keys(v.resources).find((k) => v.resources[k].kind === 'currency') ?? '';
  const hasCr = !!key;
  const crPublic = v.resources[key]?.visibility === 'public';
  const deciding = v.status === 'running' && !v.phase.readyAdvance;
  const status = (pid: string) => (deciding ? g.submitted?.[pid] ?? g.sealedStatus?.[pid] : undefined);
  return (
    <div className={`panel players ${className}`} style={{ overflow: 'auto' }}>
      <div className="panel-h"><span className="caps">Participants</span></div>
      {v.players.map((p) => {
        const st = status(p.id);
        return (
          <div key={p.id} className={`p ${p.id === v.me ? 'me' : ''}`}>
            <span className={`dot ${presence[p.id] ? 'on' : ''}`} title={presence[p.id] ? 'Connected' : 'Disconnected'} />
            <span className="nm" style={{ cursor: p.id !== v.me ? 'pointer' : undefined, opacity: p.active ? 1 : 0.5 }} onClick={() => p.id !== v.me && setMenu(menu === p.id ? null : p.id)}>
              {p.name}{!p.active && ' (left)'}{blocked.has(p.id) && ' · muted'}
            </span>
            <span className="num">{hasCr && (crPublic || p.id === v.me) ? v.accounts[p.id]?.[key] ?? 0 : ''}</span>
            {st && st !== 'none' && <span className="sub">{st === 'locked' ? <><span className="dot lock" /> decision locked</> : <><span className="dot" /> decision pending</>}</span>}
            {menu === p.id && (
              <div className="sub row wrap" style={{ gap: 4, paddingTop: 4 }}>
                <button className="btn sm" onClick={() => { set({ wsTab: 'comms' }); window.dispatchEvent(new CustomEvent('quorum:dm', { detail: p.id })); setMenu(null); }}>Message</button>
                <button className="btn sm" onClick={() => { set({ wsTab: 'contracts' }); window.dispatchEvent(new CustomEvent('quorum:contract-with', { detail: p.id })); setMenu(null); }}>Propose contract</button>
                <button className="btn sm" onClick={() => { const on = !blocked.has(p.id); send({ t: 'block', room, pid: p.id, on }); const b = new Set(blocked); on ? b.add(p.id) : b.delete(p.id); setBlocked(b); setMenu(null); toast(on ? `You will no longer see messages from ${p.name}.` : `${p.name} unmuted.`); }}>{blocked.has(p.id) ? 'Unmute' : 'Mute'}</button>
              </div>
            )}
          </div>
        );
      })}
      <div className="panel-b col small">
        {!crPublic && hasCr && <span className="dim tiny">Balances are private in this game.</span>}
        {v.me && v.status === 'running' && <button className="btn ghost sm danger" onClick={() => confirm('Forfeit and leave the match? Your pending decisions will resolve by default.') && act(room, { kind: 'leave' })}>Forfeit</button>}
      </div>
    </div>
  );
}

function Results({ v, room, onClose }: { v: MatchView; room: string; onClose: () => void }) {
  const r = v.result;
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-bg">
      <div className="modal panel revealing" style={{ width: 'min(820px, 100%)' }}>
        <div className="panel-h"><div><div className="caps">{v.status === 'finished' ? 'The match has concluded' : 'Match abandoned'}</div><h2 style={{ fontSize: 30 }}>{r?.summary ?? 'No result.'}</h2></div><button className="btn ghost right" onClick={onClose}>✕</button></div>
        <div className="panel-b col" style={{ gap: 14 }}>
          {r && <table className="t"><thead><tr><th>Rank</th><th>Participant</th><th>Score</th><th /></tr></thead><tbody>
            {r.ranking.map((x) => <tr key={x.player} className={x.player === v.me ? 'me' : ''}><td className="num">{x.rank}</td><td>{nameOf(v, x.player)}</td><td className="num">{x.score}</td>
              <td>{r.winners.includes(x.player) && <span className="badge gold">victor</span>} {x.qualified && <span className="badge ok">qualified</span>}</td></tr>)}
          </tbody></table>}
          <ScoreChart history={v.scoreHistory} players={v.players} />
          {v.highlights.length > 0 && <div><div className="caps">Turning points</div><ul className="small">{v.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul></div>}
          <div className="row">
            <button className="btn primary" onClick={() => go({ name: 'replay', id: room })}>Open full analysis & replay</button>
            <button className="btn" onClick={onClose}>Inspect the final board</button>
            <button className="btn ghost right" onClick={() => go({ name: 'hall' })}>Return to the Hall</button>
          </div>
        </div>
      </div>
    </div>
  );
}
