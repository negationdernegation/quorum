import { useEffect, useRef, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act, cmd, set, useStore } from '../net';
import { fmtClock, nameOf, PlayerSelect, useNow } from './ui';

type V = MatchView;
interface DEff { kind: 'transfer' | 'disclose'; from: string; to: string; resource: string; amount: number; record: string }
interface DCond { fact: string; args: Record<string, any>; op: string; value: any }
interface DClause { trigger: string; conds: DCond[]; join: 'and' | 'or'; then: DEff[]; else: DEff[] }
interface Draft { title: string; parties: string[]; visibility: 'public' | 'parties'; expiresIn: number; deposits: { from: string; resource: string; amount: number }[]; clauses: DClause[]; remainderTo: string; note: string }

const eff = (p: Partial<DEff> = {}): DEff => ({ kind: 'transfer', from: '', to: '', resource: 'cr', amount: 1, record: '', ...p });
const blank = (me: string): Draft => ({ title: '', parties: [], visibility: 'public', expiresIn: 120, deposits: [], clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [eff({ from: me })], else: [] }], remainderTo: 'depositors', note: '' });

const resLabel = (v: V, r: string) => v.resources[r]?.label ?? r;
const evLabel = (v: V, k: string) => (k === 'onActive' ? 'on signing' : k === 'match_end' ? 'at the end of the match' : v.events.find((e) => e.key === k)?.label.toLowerCase() ?? k);
const factLabel = (v: V, k: string) => v.facts.find((f) => f.key === k)?.label ?? k;

function valueOptions(v: V, fact: string): { value: string; label: string }[] | null {
  const f = v.facts.find((x) => x.key === fact);
  if (!f) return null;
  if (f.type === 'boolean') return [{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }];
  if (f.type !== 'string') return null;
  if (v.gameId === 'minority') return fact === 'choice' ? ['A', 'B', 'abstain'].map((x) => ({ value: x, label: x })) : ['A', 'B', 'none'].map((x) => ({ value: x, label: x }));
  if (fact === 'lotWinner') return [...v.players.map((p) => ({ value: p.id, label: p.name })), { value: 'none', label: 'nobody' }];
  const g: any = v.game;
  if (g.sectors) return [...Object.entries(g.sectors).map(([k, s]: any) => ({ value: k, label: s.name })), { value: 'none', label: 'none' }];
  return null;
}

function describeCond(v: V, c: DCond) {
  const f = v.facts.find((x) => x.key === c.fact);
  const args = (f?.args ?? []).map((a) => (a.type === 'player' ? nameOf(v, c.args[a.name]) : String(c.args[a.name] ?? '?'))).join(', ');
  const val = f?.type === 'string' && v.players.some((p) => p.id === c.value) ? nameOf(v, c.value) : String(c.value);
  return `${factLabel(v, c.fact)} (${args}) ${c.op === '==' ? 'is' : c.op === '!=' ? 'is not' : c.op} ${val}`;
}
function describeEff(v: V, e: any) {
  if (e.kind === 'disclose') return `${nameOf(v, e.from)} discloses record ${e.record} to ${e.to === 'public' ? 'everyone' : nameOf(v, e.to)}`;
  return `${e.from === 'escrow' ? 'escrow pays' : `${nameOf(v, e.from)} pays`} ${nameOf(v, e.to)} ${e.amount} ${resLabel(v, e.resource)}`;
}
/** Plain-language rendering of a server contract or a draft (same shape after conversion). */
export function describeContract(v: V, c: { parties: string[]; deposits: any[]; clauses: any[]; remainderTo?: string }) {
  const lines: string[] = [];
  if (c.deposits.length) lines.push(`On signing, ${c.deposits.map((d) => `${nameOf(v, d.from)} locks ${d.amount} ${resLabel(v, d.resource)}`).join('; ')} in escrow.`);
  for (const cl of c.clauses) {
    const when = cl.trigger.kind === 'onActive' ? 'Once everyone has signed' : `At ${evLabel(v, cl.trigger.event)}`;
    const cond = cl.condition ? flatten(cl.condition) : null;
    const condText = cond ? `, if ${cond.list.map((x: DCond) => describeCond(v, x)).join(cond.join === 'and' ? ' and ' : ' or ')}` : '';
    lines.push(`${when}${condText}: ${cl.then.map((e: any) => describeEff(v, e)).join('; ') || 'nothing happens'}.${cl.else?.length ? ` Otherwise: ${cl.else.map((e: any) => describeEff(v, e)).join('; ')}.` : ''}`);
  }
  lines.push(`Unspent escrow returns ${c.remainderTo && c.remainderTo !== 'depositors' ? `to ${nameOf(v, c.remainderTo)}` : 'to whoever deposited it'}. Payments from a party’s own balance are only as good as that balance when due.`);
  return lines;
}
function flatten(c: any): { join: 'and' | 'or'; list: DCond[] } {
  if (c.kind === 'fact') return { join: 'and', list: [c] };
  if (c.kind === 'and' || c.kind === 'or') return { join: c.kind, list: c.of.filter((x: any) => x.kind === 'fact') };
  return { join: 'and', list: [] };
}

function toServer(d: Draft) {
  const mapEff = (e: DEff) => (e.kind === 'disclose' ? { kind: 'disclose', record: e.record, from: e.from, to: e.to } : { kind: 'transfer', from: e.from, to: e.to, resource: e.resource, amount: Number(e.amount) });
  return {
    title: d.title, parties: d.parties, visibility: d.visibility, expiresIn: d.expiresIn, note: d.note || undefined,
    remainderTo: d.remainderTo, deposits: d.deposits.map((x) => ({ ...x, amount: Number(x.amount) })),
    clauses: d.clauses.map((c) => {
      const conds = c.conds.map((x) => ({ kind: 'fact', fact: x.fact, args: x.args, op: x.op, value: x.value }));
      return {
        trigger: c.trigger === 'onActive' ? { kind: 'onActive' } : { kind: 'event', event: c.trigger },
        condition: conds.length === 0 ? undefined : conds.length === 1 ? conds[0] : { kind: c.join, of: conds },
        then: c.then.map(mapEff), else: c.conds.length ? c.else.map(mapEff) : [],
      };
    }),
  };
}

export function Contracts({ v, room }: { v: V; room: string }) {
  const [building, setBuilding] = useState<Draft | null>(null);
  const focus = useStore((s) => s.focus);
  const now = useNow(1000);
  useEffect(() => {
    const f = (e: any) => setBuilding({ ...blank(v.me!), parties: [e.detail] });
    const g = (e: any) => setBuilding(e.detail);
    addEventListener('quorum:contract-with', f); addEventListener('quorum:contract-draft', g);
    return () => { removeEventListener('quorum:contract-with', f); removeEventListener('quorum:contract-draft', g); };
  }, [v.me]);
  const mineToSign = v.contracts.filter((c) => c.status === 'proposed' && v.me && c.parties.includes(v.me) && !c.signatures[v.me]);
  const proposed = v.contracts.filter((c) => c.status === 'proposed' && !mineToSign.includes(c));
  const active = v.contracts.filter((c) => c.status === 'active');
  const done = v.contracts.filter((c) => c.status === 'completed' || c.status === 'void').slice().reverse();
  const section = (title: string, list: typeof v.contracts) => list.length > 0 && (
    <div><div className="caps" style={{ margin: '10px 0 6px' }}>{title} · {list.length}</div>{list.map((c) => <ContractCard key={c.id} v={v} room={room} c={c} now={now} focused={focus?.kind === 'contract' && focus.id === c.id} />)}</div>
  );
  if (building) return <Builder v={v} room={room} draft={building} setDraft={setBuilding} />;
  return (
    <div>
      <div className="row">
        <span className="dim small grow">Contracts are executed by the server exactly as written. Escrowed amounts are guaranteed; anything else is only as good as the payer’s balance.</span>
        {v.me && v.status === 'running' && v.config.contracts !== false && <button className="btn primary sm" onClick={() => setBuilding(blank(v.me!))}>Draft a contract</button>}
      </div>
      {section('Awaiting your signature', mineToSign)}
      {section('Open proposals', proposed)}
      {section('Binding', active)}
      {section('Concluded', done)}
      {v.contracts.length === 0 && <div className="empty">No agreements yet.</div>}
    </div>
  );
}

function ContractCard({ v, room, c, now, focused }: { v: V; room: string; c: V['contracts'][number]; now: number; focused: boolean }) {
  const [hist, setHist] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'center' }); }, [focused]);
  const me = v.me;
  const party = me && c.parties.includes(me);
  const signed = me && c.signatures[me];
  const escrow = v.accounts[`c:${c.id}`] ?? {};
  return (
    <div ref={ref} className={`k ${c.status === 'active' ? 'active' : ''} ${focused ? 'focus' : ''}`}>
      <div className="row">
        <strong className="grow">{c.id} · {c.title}</strong>
        <span className={`badge ${c.status === 'active' ? 'gold' : c.status === 'completed' ? 'ok' : c.status === 'void' ? 'bad' : ''}`}>{c.status === 'active' ? 'binding' : c.status}</span>
        <span className="badge">{c.visibility === 'public' ? 'public' : 'parties only'}</span>
      </div>
      <div className="small dim">Parties: {c.parties.map((p) => <span key={p} style={{ marginRight: 8 }}>{nameOf(v, p)} {c.signatures[p] ? <span className="ok">✓</span> : <span className="dim">…</span>}</span>)}
        {c.status === 'proposed' && <> · signing closes in <span className="num">{fmtClock(c.expiresAt - now)}</span></>}</div>
      {describeContract(v, c).map((l, i) => <div key={i} className="clause" style={{ borderLeftColor: 'var(--line-2)' }}>{l}</div>)}
      {c.status !== 'proposed' && c.clauses.map((cl) => cl.state !== 'pending' && <div key={cl.id} className={`clause ${cl.state === 'lapsed' ? 'lapsed' : 'done'}`}>Clause {cl.id}: {cl.state === 'executed-then' ? 'executed (condition met or unconditional)' : cl.state === 'executed-else' ? 'executed — “otherwise” branch' : 'lapsed'}</div>)}
      {Object.keys(escrow).length > 0 && <div className="small">In escrow: {Object.entries(escrow).map(([r, n]) => `${n} ${resLabel(v, r)}`).join(', ')}</div>}
      {c.defaults.length > 0 && <div className="small bad">Defaults: {c.defaults.map((d, i) => <span key={i}>{nameOf(v, d.party)} paid {d.paid} of {d.owed} {resLabel(v, d.resource)}. </span>)}</div>}
      {c.voidReason && <div className="small dim">Void: {c.voidReason}</div>}
      {c.note && <div className="small dim">Note (not enforced): {c.note}</div>}
      <div className="row wrap" style={{ marginTop: 8 }}>
        {c.status === 'proposed' && party && !signed && <button className="btn primary sm" onClick={() => act(room, { kind: 'contract.sign', id: c.id }, 'Signed.')}>Sign{c.deposits.some((d) => d.from === me) ? ' & lock deposit' : ''}</button>}
        {c.status === 'proposed' && party && signed && <button className="btn sm" onClick={() => act(room, { kind: 'contract.unsign', id: c.id })}>Withdraw signature</button>}
        {c.status === 'proposed' && party && c.author !== me && <button className="btn sm danger" onClick={() => act(room, { kind: 'contract.reject', id: c.id })}>Reject</button>}
        {c.status === 'proposed' && c.author === me && <button className="btn sm danger" onClick={() => act(room, { kind: 'contract.withdraw', id: c.id })}>Withdraw proposal</button>}
        {v.me && <button className="btn ghost sm" onClick={() => { set({ wsTab: 'comms' }); setTimeout(() => dispatchEvent(new CustomEvent('quorum:attach', { detail: { kind: 'contract', id: c.id } })), 0); }}>Attach to message</button>}
        <button className="btn ghost sm right" onClick={() => setHist(!hist)}>{hist ? 'Hide' : 'History'}</button>
      </div>
      {hist && <ol className="tiny dim">{c.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleTimeString()} — {h.text}</li>)}</ol>}
    </div>
  );
}

function templates(v: V): { name: string; make: () => Draft }[] {
  const me = v.me!, other = v.players.find((p) => p.id !== me)?.id ?? '';
  const ev = v.events[0]?.key ?? 'match_end';
  const t: { name: string; make: () => Draft }[] = [
    { name: 'Payment', make: () => ({ ...blank(me), title: 'Payment', parties: [other], clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [eff({ from: me, to: other, amount: 5 })], else: [] }] }) },
    { name: 'Escrowed wager', make: () => ({ ...blank(me), title: 'Wager', parties: [other], deposits: [{ from: me, resource: 'cr', amount: 5 }, { from: other, resource: 'cr', amount: 5 }],
      clauses: [{ trigger: ev, conds: [{ fact: v.facts[1]?.key ?? 'balance', args: {}, op: '==', value: '' }], join: 'and', then: [eff({ from: 'escrow', to: me, amount: 10 })], else: [eff({ from: 'escrow', to: other, amount: 10 })] }] }) },
    { name: 'Collateralised commitment', make: () => ({ ...blank(me), title: 'Binding commitment', parties: [other], deposits: [{ from: me, resource: 'cr', amount: 8 }],
      clauses: [{ trigger: ev, conds: [{ fact: v.facts[1]?.key ?? 'balance', args: { player: me }, op: '==', value: '' }], join: 'and', then: [eff({ from: 'escrow', to: me, amount: 8 })], else: [eff({ from: 'escrow', to: other, amount: 8 })] }] }) },
    { name: 'Buy a record', make: () => ({ ...blank(me), title: 'Record sale', parties: [other], deposits: [{ from: me, resource: 'cr', amount: 4 }],
      clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [eff({ from: 'escrow', to: other, amount: 4 }), eff({ kind: 'disclose', from: other, to: me })], else: [] }] }) },
  ];
  if (v.gameId === 'auction') {
    const lot = (v.game as any).lot;
    t.push({ name: 'Finance a bid for shares', make: () => ({ ...blank(me), title: 'Financing', parties: [other], deposits: [{ from: me, resource: 'cr', amount: 20 }],
      clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [eff({ from: 'escrow', to: other, amount: 20 })], else: [] },
        { trigger: `lot_settle:${lot}`, conds: [{ fact: 'lotWinner', args: { lot }, op: '==', value: other }], join: 'and', then: [eff({ from: other, to: me, resource: `a:${(v.game as any).current?.asset?.id}`, amount: 4 })], else: [eff({ from: other, to: me, amount: 20 })] }] }) });
  }
  return t;
}

function Builder({ v, room, draft: d, setDraft }: { v: V; room: string; draft: Draft; setDraft: (d: Draft | null) => void }) {
  const [err, setErr] = useState('');
  const upd = (p: Partial<Draft>) => setDraft({ ...d, ...p });
  const updClause = (i: number, p: Partial<DClause>) => upd({ clauses: d.clauses.map((c, j) => (j === i ? { ...c, ...p } : c)) });
  const me = v.me!;
  const parties = Array.from(new Set([me, ...d.parties]));
  const transferable = Object.values(v.resources).filter((r) => r.transferable);
  const records = v.evidence.filter((r: any) => r.holders?.length);
  const submit = async () => {
    setErr('');
    try { await cmd(room, { kind: 'contract.propose', draft: toServer({ ...d, parties: parties.filter((p) => p !== me) }) }); setDraft(null); }
    catch (e: any) { setErr(e.message); }
  };
  // Plain render functions (not components) so inputs keep focus across re-renders.
  const EffRow = ({ e, onChange, onDel, k }: { e: DEff; onChange: (e: DEff) => void; onDel: () => void; k: number }) => (
    <div className="eff" key={k}>
      <select value={e.kind} onChange={(x) => onChange({ ...e, kind: x.target.value as any })}><option value="transfer">Transfer</option><option value="disclose">Disclose record</option></select>
      {e.kind === 'transfer' ? <>
        <select value={e.from} onChange={(x) => onChange({ ...e, from: x.target.value })}><option value="">from…</option><option value="escrow">Escrow</option>{parties.map((p) => <option key={p} value={p}>{nameOf(v, p)}</option>)}</select>
        <span className="dim">→</span>
        <PlayerSelect v={v} value={e.to} onChange={(to) => onChange({ ...e, to })} placeholder="to…" />
        <input type="number" min={1} value={e.amount} onChange={(x) => onChange({ ...e, amount: +x.target.value })} style={{ width: 70 }} />
        <select value={e.resource} onChange={(x) => onChange({ ...e, resource: x.target.value })}>{transferable.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
      </> : <>
        <select value={e.record} onChange={(x) => { const rec: any = records.find((r: any) => r.id === x.target.value); onChange({ ...e, record: x.target.value, from: rec?.holders?.find((h: string) => parties.includes(h)) ?? e.from }); }}>
          <option value="">record…</option>{records.map((r: any) => <option key={r.id} value={r.id}>{r.id} · {r.catalog} · held by {r.holders.map((h: string) => nameOf(v, h)).join('/')}</option>)}</select>
        <select value={e.from} onChange={(x) => onChange({ ...e, from: x.target.value })}><option value="">by…</option>{parties.map((p) => <option key={p} value={p}>{nameOf(v, p)}</option>)}</select>
        <span className="dim">→</span>
        <PlayerSelect v={v} value={e.to} onChange={(to) => onChange({ ...e, to })} allowPublic placeholder="to…" />
      </>}
      <button className="btn ghost sm" onClick={onDel} aria-label="Remove effect">✕</button>
    </div>
  );
  const CondRow = ({ c, onChange, onDel, k }: { c: DCond; onChange: (c: DCond) => void; onDel: () => void; k: number }) => {
    const f = v.facts.find((x) => x.key === c.fact);
    const opts = valueOptions(v, c.fact);
    const g: any = v.game;
    return (
      <div className="eff" key={k}>
        <select value={c.fact} onChange={(x) => onChange({ ...c, fact: x.target.value, args: {}, value: '' })}><option value="">fact…</option>{v.facts.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
        {f?.args.map((a) => (
          <span key={a.name} className="row" style={{ gap: 4 }}><span className="dim tiny">{a.name}</span>
            {a.type === 'player' ? <PlayerSelect v={v} value={c.args[a.name] ?? ''} onChange={(p) => onChange({ ...c, args: { ...c.args, [a.name]: p } })} />
              : a.type === 'resource' ? <select value={c.args[a.name] ?? ''} onChange={(x) => onChange({ ...c, args: { ...c.args, [a.name]: x.target.value } })}><option value="">…</option>{Object.values(v.resources).map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
              : a.type === 'side' ? <select value={c.args[a.name] ?? ''} onChange={(x) => onChange({ ...c, args: { ...c.args, [a.name]: x.target.value } })}><option value="">…</option><option>A</option><option>B</option></select>
              : a.type === 'question' ? <select value={c.args[a.name] ?? ''} onChange={(x) => onChange({ ...c, args: { ...c.args, [a.name]: x.target.value } })}><option value="">…</option>{(g.questions ?? []).map((q: any) => <option key={q.id} value={q.id}>{q.id}</option>)}</select>
              : <input type="number" style={{ width: 60 }} value={c.args[a.name] ?? ''} onChange={(x) => onChange({ ...c, args: { ...c.args, [a.name]: +x.target.value } })} />}
          </span>
        ))}
        {f && <select value={c.op} onChange={(x) => onChange({ ...c, op: x.target.value })}>{(f.type === 'number' ? ['==', '!=', '<', '<=', '>=', '>'] : ['==', '!=']).map((o) => <option key={o} value={o}>{o === '==' ? 'is' : o === '!=' ? 'is not' : o}</option>)}</select>}
        {f && (opts ? <select value={String(c.value)} onChange={(x) => onChange({ ...c, value: f.type === 'boolean' ? x.target.value === 'true' : x.target.value })}><option value="">…</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          : <input type={f.type === 'number' ? 'number' : 'text'} style={{ width: 80 }} value={c.value} onChange={(x) => onChange({ ...c, value: f.type === 'number' ? +x.target.value : x.target.value })} />)}
        <button className="btn ghost sm" onClick={onDel} aria-label="Remove condition">✕</button>
      </div>
    );
  };
  const preview = describeContract(v, { ...toServer({ ...d, parties }), parties } as any);
  return (
    <div className="builder col">
      <div className="row"><h3 className="grow" style={{ fontSize: 22 }}>Draft a contract</h3><button className="btn ghost sm" onClick={() => setDraft(null)}>Cancel</button></div>
      <div className="row wrap"><span className="dim small">Start from a structure:</span>{templates(v).map((t) => <button key={t.name} className="btn sm" onClick={() => setDraft(t.make())}>{t.name}</button>)}</div>
      <input placeholder="Title" value={d.title} onChange={(e) => upd({ title: e.target.value })} maxLength={80} />
      <div className="blk">
        <div className="caps">Parties who must sign</div>
        <div className="row wrap">{v.players.filter((p) => p.id !== me).map((p) => <label key={p.id} className="row small"><input type="checkbox" checked={d.parties.includes(p.id)} onChange={(e) => upd({ parties: e.target.checked ? [...d.parties, p.id] : d.parties.filter((x) => x !== p.id) })} />{p.name}</label>)}</div>
        <div className="row wrap small" style={{ marginTop: 6 }}>
          <label className="row"><input type="radio" checked={d.visibility === 'public'} onChange={() => upd({ visibility: 'public' })} />Public</label>
          <label className="row"><input type="radio" checked={d.visibility === 'parties'} onChange={() => upd({ visibility: 'parties' })} />Visible to parties only</label>
          <label className="row right">Open for signature <input type="number" min={15} max={1800} value={d.expiresIn} onChange={(e) => upd({ expiresIn: +e.target.value })} style={{ width: 70 }} /> s</label>
        </div>
      </div>
      <div className="blk">
        <div className="row"><span className="caps grow">Escrow deposits — locked at each party’s signature</span><button className="btn sm" onClick={() => upd({ deposits: [...d.deposits, { from: me, resource: 'cr', amount: 1 }] })}>+ Deposit</button></div>
        {d.deposits.map((x, i) => (
          <div className="eff" key={i}>
            <select value={x.from} onChange={(e) => upd({ deposits: d.deposits.map((y, j) => (j === i ? { ...y, from: e.target.value } : y)) })}>{parties.map((p) => <option key={p} value={p}>{nameOf(v, p)}</option>)}</select>
            <span className="dim">locks</span><input type="number" min={1} value={x.amount} onChange={(e) => upd({ deposits: d.deposits.map((y, j) => (j === i ? { ...y, amount: +e.target.value } : y)) })} style={{ width: 70 }} />
            <select value={x.resource} onChange={(e) => upd({ deposits: d.deposits.map((y, j) => (j === i ? { ...y, resource: e.target.value } : y)) })}>{transferable.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
            <button className="btn ghost sm" onClick={() => upd({ deposits: d.deposits.filter((_, j) => j !== i) })}>✕</button>
          </div>
        ))}
      </div>
      {d.clauses.map((c, i) => (
        <div className="blk" key={i}>
          <div className="row"><span className="caps grow">Clause {i + 1}</span><button className="btn ghost sm" onClick={() => upd({ clauses: d.clauses.filter((_, j) => j !== i) })}>Remove clause</button></div>
          <div className="eff"><span className="dim small">When</span>
            <select value={c.trigger} onChange={(e) => updClause(i, { trigger: e.target.value })}><option value="onActive">everyone has signed</option>{v.events.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}<option value="match_end">the match ends</option></select>
          </div>
          {c.conds.map((x, k) => CondRow({ k, c: x, onChange: (n) => updClause(i, { conds: c.conds.map((y, j) => (j === k ? n : y)) }), onDel: () => updClause(i, { conds: c.conds.filter((_, j) => j !== k) }) }))}
          <div className="row small">
            <button className="btn sm" onClick={() => updClause(i, { conds: [...c.conds, { fact: '', args: {}, op: '==', value: '' }] })}>+ Condition</button>
            {c.conds.length > 1 && <select value={c.join} onChange={(e) => updClause(i, { join: e.target.value as any })}><option value="and">all must hold</option><option value="or">any may hold</option></select>}
          </div>
          <div className="dim small" style={{ marginTop: 6 }}>{c.conds.length ? 'If so:' : 'Then:'}</div>
          {c.then.map((e, k) => EffRow({ k, e, onChange: (n) => updClause(i, { then: c.then.map((y, j) => (j === k ? n : y)) }), onDel: () => updClause(i, { then: c.then.filter((_, j) => j !== k) }) }))}
          <button className="btn sm" onClick={() => updClause(i, { then: [...c.then, eff({ from: me })] })}>+ Effect</button>
          {c.conds.length > 0 && <>
            <div className="dim small" style={{ marginTop: 6 }}>Otherwise:</div>
            {c.else.map((e, k) => EffRow({ k, e, onChange: (n) => updClause(i, { else: c.else.map((y, j) => (j === k ? n : y)) }), onDel: () => updClause(i, { else: c.else.filter((_, j) => j !== k) }) }))}
            <button className="btn sm" onClick={() => updClause(i, { else: [...c.else, eff({ from: me })] })}>+ Effect</button>
          </>}
        </div>
      ))}
      <button className="btn sm" onClick={() => upd({ clauses: [...d.clauses, { trigger: v.events[0]?.key ?? 'match_end', conds: [], join: 'and', then: [eff({ from: me })], else: [] }] })}>+ Clause</button>
      <label className="row small">Unspent escrow goes to <select value={d.remainderTo} onChange={(e) => upd({ remainderTo: e.target.value })}><option value="depositors">its depositors</option>{parties.map((p) => <option key={p} value={p}>{nameOf(v, p)}</option>)}</select></label>
      <textarea rows={2} placeholder="Note to the other parties (not enforced)" value={d.note} onChange={(e) => upd({ note: e.target.value })} maxLength={400} />
      <div className="caps">In plain language</div>
      <div className="plain">{preview.map((l, i) => <div key={i}>{l}</div>)}</div>
      {err && <div className="err">{err}</div>}
      <div className="row"><button className="btn primary" onClick={submit}>Propose & sign</button><span className="dim tiny">Proposing signs it for you{d.deposits.some((x) => x.from === me) ? ' and locks your deposit' : ''}. The server validates everything before it exists.</span></div>
    </div>
  );
}

export function draftRecordSale(v: V, record: string, buyer: string, price: number): Draft {
  const me = v.me!;
  return { ...blank(me), title: `Sale of record ${record}`, parties: [buyer], deposits: [{ from: buyer, resource: 'cr', amount: price }],
    clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [eff({ from: 'escrow', to: me, amount: price }), eff({ kind: 'disclose', record, from: me, to: buyer })], else: [] }] };
}
