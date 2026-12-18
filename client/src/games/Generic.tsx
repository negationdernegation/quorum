// Renders a server-authored board schema. The server builds the schema per viewer inside the
// projection, so it can only ever contain information that viewer is entitled to.
import { useEffect, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import type { BoardBlock, FormField } from '@shared/engine/types';
import { act } from '../net';
import { cue } from '../audio';

function Field({ f, value, set }: { f: FormField; value: any; set: (v: any) => void }) {
  if (f.type === 'number') return <input type="number" min={f.min} max={f.max} value={value ?? ''} onChange={(e) => set(e.target.value === '' ? '' : +e.target.value)} />;
  if (f.type === 'text') return <input value={value ?? ''} onChange={(e) => set(e.target.value)} maxLength={200} />;
  if (f.type === 'choice') return <div className="row wrap">{(f.options ?? []).map((o) => <button key={String(o.value)} type="button" className={`btn sm ${value === o.value ? 'active' : ''}`} onClick={() => set(o.value)}>{o.label}</button>)}</div>;
  if (f.type === 'multiselect') { const v: any[] = value ?? []; return <div className="row wrap">{(f.options ?? []).map((o) => <label key={String(o.value)} className="row small"><input type="checkbox" checked={v.includes(o.value)} onChange={(e) => set(e.target.checked ? [...v, o.value] : v.filter((x) => x !== o.value))} />{o.label}</label>)}</div>; }
  if (f.type === 'allocation') {
    const v: Record<string, number> = value ?? {};
    const sum = Object.values(v).reduce((a, b) => a + (Number(b) || 0), 0);
    return (
      <div className="col" style={{ gap: 4 }}>
        {(f.options ?? []).map((o) => <label key={String(o.value)} className="row small"><span className="grow">{o.label}</span><input type="number" min={0} max={f.total} value={v[String(o.value)] ?? ''} onChange={(e) => set({ ...v, [String(o.value)]: e.target.value === '' ? 0 : +e.target.value })} style={{ width: 80 }} /></label>)}
        {f.total ? <div className={`small ${sum === f.total ? 'ok' : 'bad'}`}>Allocated {sum} of {f.total}</div> : <div className="small dim">Total {sum}</div>}
      </div>
    );
  }
  return <select value={value ?? ''} onChange={(e) => { const o = f.options?.find((x) => String(x.value) === e.target.value); set(o ? o.value : e.target.value); }}><option value="">Choose…</option>{(f.options ?? []).map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}</select>;
}

function Form({ b, room, readOnly }: { b: Extract<BoardBlock, { t: 'form' }>; room: string; readOnly?: boolean }) {
  const init = () => Object.fromEntries(b.fields.map((f) => [f.name, f.default]));
  const [vals, setVals] = useState<Record<string, any>>(init);
  useEffect(() => setVals(init()), [b.id, JSON.stringify(b.fields.map((f) => f.default))]);
  const submit = async () => {
    if (b.confirm && !confirm(b.confirm)) return;
    cue('confirm');
    await act(room, { kind: 'game', action: { ...b.action, ...vals } });
  };
  return (
    <div className="panel panel-b col">
      <div className="caps">{b.title}</div>
      {b.note && <div className="dim small">{b.note}</div>}
      {b.fields.map((f) => <label key={f.name} className="field">{f.label}<Field f={f} value={vals[f.name]} set={(v) => setVals({ ...vals, [f.name]: v })} /></label>)}
      <div className="row"><button className="btn primary" disabled={readOnly || b.disabled} onClick={submit}>{b.submit}</button></div>
    </div>
  );
}

export function Blocks({ blocks, room, readOnly }: { blocks: BoardBlock[]; room: string; readOnly?: boolean }) {
  return <>{blocks.map((b, i) => <Block key={i} b={b} room={room} readOnly={readOnly} />)}</>;
}

function Block({ b, room, readOnly }: { b: BoardBlock; room: string; readOnly?: boolean }) {
  switch (b.t) {
    case 'stats': return <div className="panel panel-b"><div className="row wrap" style={{ gap: 22 }}>{b.items.map((x, i) => <div key={i}><div className="caps">{x.label}</div><div className={`big-stat ${x.accent ? 'gold' : ''}`}>{x.value}</div>{x.sub && <div className="tiny dim">{x.sub}</div>}</div>)}</div></div>;
    case 'strip': return <div className="panel panel-b">{b.title && <div className="caps">{b.title}</div>}<div className="strip" style={{ marginTop: 6 }}>{b.items.map((x, i) => <div key={i} className={`st ${x.state ?? ''}`}><span className="dim">{x.label}</span><b>{x.title}</b>{x.sub && <span className="num">{x.sub}</span>}</div>)}</div></div>;
    case 'text': return <div className={b.tone === 'dim' ? 'dim small' : b.tone === 'warn' ? 'panel panel-b bad small' : 'plain'}>{b.title && <div className="caps" style={{ marginBottom: 4 }}>{b.title}</div>}<span style={{ whiteSpace: 'pre-line' }}>{b.text}</span></div>;
    case 'table': return (
      <div className="panel"><div className="panel-h"><span className="caps">{b.title}</span></div><div className="panel-b scroll">
        {b.rows.length === 0 ? <div className="empty">Nothing yet.</div> : <table className="t"><thead><tr>{b.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead><tbody>{b.rows.map((r, i) => <tr key={i} className={b.highlight?.includes(i) ? 'me' : ''}>{r.map((c, j) => <td key={j} className={typeof c === 'number' ? 'num' : ''}>{c}</td>)}</tr>)}</tbody></table>}
        {b.note && <div className="tiny dim" style={{ marginTop: 6 }}>{b.note}</div>}
      </div></div>
    );
    case 'cards': return (
      <div className="panel panel-b">{b.title && <div className="caps" style={{ marginBottom: 6 }}>{b.title}</div>}
        <div className="col">{b.items.map((c, i) => <div key={i} className="card" style={c.tone === 'gold' ? { borderColor: 'var(--gold-dim)' } : c.tone === 'bad' ? { borderColor: 'rgba(201,115,95,.5)' } : undefined}>
          <div className="row"><strong className="grow">{c.title}</strong>{c.badges?.map((x) => <span key={x} className="badge">{x}</span>)}</div>
          {c.body && <div className="small" style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{c.body}</div>}
        </div>)}</div>
      </div>
    );
    case 'form': return <Form b={b} room={room} readOnly={readOnly} />;
    case 'row': return <div className="row wrap" style={{ alignItems: 'stretch', gap: 12 }}>{b.blocks.map((x, i) => <div key={i} style={{ flex: '1 1 300px', minWidth: 0 }} className="col"><Block b={x} room={room} readOnly={readOnly} /></div>)}</div>;
  }
}

export function GenericBoard({ v, room, readOnly }: { v: MatchView & { board?: { blocks: BoardBlock[] } }; room: string; readOnly?: boolean }) {
  if (!v.board) return <div className="empty">This chamber has no board.</div>;
  return <Blocks blocks={v.board.blocks} room={room} readOnly={readOnly} />;
}
