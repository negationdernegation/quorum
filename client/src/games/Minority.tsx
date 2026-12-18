import type { MatchView } from '@shared/engine/project';
import { act } from '../net';
import { cue } from '../audio';
import { nameOf } from '../components/ui';

export function MinorityBoard({ v, room, readOnly }: { v: MatchView; room: string; readOnly?: boolean }) {
  const g: any = v.game;
  const spec = g.schedule[g.round - 1];
  const submit = v.phase.key === 'submit';
  const pick = g.myPick;
  const last = g.results.at(-1);
  const choose = (side: string, lock = false) => { if (!readOnly && submit) { cue('confirm'); act(room, { kind: 'game', action: { type: 'choose', side, lock } }); } };
  const counts = { chosen: Object.values(g.submitted).filter((x) => x !== 'none').length, locked: Object.values(g.submitted).filter((x) => x === 'locked').length };
  const myBal = v.me ? v.accounts[v.me]?.cr ?? 0 : null;
  return (
    <>
      <div className="panel panel-b">
        <div className="row"><span className="caps grow">The schedule — public from the first round</span><span className="small dim">Qualification line <span className="num gold">{g.Q}</span></span></div>
        <div className="strip" style={{ marginTop: 8 }}>
          {g.schedule.map((r: any) => {
            const res = g.results.find((x: any) => x.round === r.round);
            return (
              <div key={r.round} className={`st ${r.round === g.round ? 'cur' : r.round < g.round ? 'past' : ''}`} title={r.modText}>
                <span className="dim">R{r.round}</span><b>{r.modName}</b>
                <span className="num">stake {r.stake} · bonus {r.mod === 'margin' ? '∝ margin' : r.bonus}</span>
                {res && <div className="num">{res.a}–{res.b} {res.outcome === 'minority' ? res.minority : res.outcome === 'concord' ? '≈' : '·'}</div>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="panel panel-b">
        <div className="row wrap" style={{ gap: 24, marginBottom: 12 }}>
          <div><div className="caps">Round {g.round}</div><div style={{ fontFamily: "var(--serif)", fontSize: 21 }}>{spec?.modName}</div><div className="dim small">{spec?.modText}</div></div>
          <div><div className="caps">Pot carried in</div><div className="big-stat">{g.carry}</div></div>
          <div><div className="caps">Stake</div><div className="big-stat">{spec?.stake}</div></div>
          {myBal != null && <div><div className="caps">Your credits</div><div className="big-stat gold">{myBal}</div><div className="tiny dim">{myBal >= g.Q ? 'above the line' : `${g.Q - myBal} below the line`}</div></div>}
          <div className="right"><div className="caps">Decisions</div><div className="big-stat">{counts.locked}<span className="dim" style={{ fontSize: 16 }}> locked / {counts.chosen} chosen / {v.players.length}</span></div></div>
        </div>
        <div className="halves">
          {(['A', 'B'] as const).map((side) => (
            <div key={side} className={`half ${pick?.side === side ? 'sel' : ''} ${!submit || readOnly || pick?.locked ? 'disabled' : ''}`} onClick={() => !pick?.locked && choose(side)} role="button" aria-pressed={pick?.side === side} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && choose(side)}>
              <div className="L" style={{ color: side === 'A' ? 'var(--info)' : 'var(--gold-2)' }}>{side}</div>
              {v.phase.key === 'reveal' && last && <div className="big-stat revealing">{side === 'A' ? last.a : last.b}</div>}
              {pick?.side === side && <div className="caps">{pick.locked ? 'locked' : 'your current choice'}</div>}
            </div>
          ))}
        </div>
        {submit && !readOnly && v.me && (
          <div className="row" style={{ marginTop: 12 }}>
            <button className={`btn ${pick?.side === 'abstain' ? 'active' : ''}`} disabled={pick?.locked} onClick={() => choose('abstain')}>Abstain (pay the stake, count for neither side)</button>
            <span className="grow" />
            <span className="dim small">{pick ? (pick.locked ? 'Your decision is final.' : 'Reversible until you lock or time runs out.') : 'No choice yet — if time runs out you abstain.'}</span>
            <button className="btn primary" disabled={!pick || pick.locked} onClick={() => choose(pick.side, true)}>Lock decision</button>
          </div>
        )}
        {v.phase.key === 'reveal' && last && (
          <div className="plain revealing" style={{ marginTop: 12 }}>
            {last.outcome === 'minority' && <>Minority <strong>{last.minority}</strong> — {last.winners.map((w: string) => nameOf(v, w)).join(', ')} — split <span className="num">{last.pot}</span>: <span className="num">{last.share}</span> each.</>}
            {last.outcome === 'concord' && <>Concord: the sides differ by one, so all {last.winners.length} participants receive <span className="num">{last.share}</span>.</>}
            {(last.outcome === 'tie' || last.outcome === 'empty') && <>No minority. <span className="num">{last.carryOut}</span> carries into the next round.</>}
          </div>
        )}
      </div>
      <div className="panel">
        <div className="panel-h"><span className="caps">Record of choices</span></div>
        <div className="panel-b scroll">
          {g.results.length === 0 ? <div className="empty">Choices are revealed after every round.</div> :
            <table className="t matrix">
              <thead><tr><th>Participant</th>{g.results.map((r: any) => <th key={r.round}>R{r.round}</th>)}<th>Credits</th></tr></thead>
              <tbody>{v.players.map((p) => (
                <tr key={p.id} className={p.id === v.me ? 'me' : ''}><td>{p.name}</td>
                  {g.results.map((r: any) => { const c = r.choices[p.id]; const won = r.winners.includes(p.id); return <td key={r.round} className={`${c} ${won ? 'win' : ''}`} title={won ? `+${r.payouts[p.id]}` : ''}>{c === 'abstain' ? '—' : c}{won && <span className="tiny"> +{r.payouts[p.id]}</span>}</td>; })}
                  <td className="num">{v.accounts[p.id]?.cr ?? 0}</td></tr>
              ))}</tbody>
            </table>}
        </div>
      </div>
    </>
  );
}
