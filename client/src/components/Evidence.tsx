import { useEffect, useRef, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act, set, useStore } from '../net';
import { draftRecordSale } from './Contracts';
import { nameOf, PlayerSelect } from './ui';

async function sha256hex(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function Evidence({ v, room }: { v: MatchView; room: string }) {
  const [filter, setFilter] = useState<'mine' | 'public' | 'catalog'>('mine');
  const focus = useStore((s) => s.focus);
  const recs = v.evidence as any[];
  const mine = recs.filter((r) => !r.sealed && v.me && r.holders?.includes(v.me));
  const pub = recs.filter((r) => !r.sealed && r.public);
  const catalog = recs.filter((r) => r.sealed || (r.catalogPublic && !(v.me && r.holders?.includes(v.me))));
  const list = filter === 'mine' ? mine : filter === 'public' ? pub : catalog;
  useEffect(() => { if (focus?.kind === 'evidence') { const r = recs.find((x) => x.id === focus.id); if (r) setFilter(r.sealed ? 'catalog' : v.me && r.holders?.includes(v.me) ? 'mine' : 'public'); } }, [focus]);
  return (
    <div className="col">
      <div className="dim small">A <strong>verified record</strong> is authored by the system and cannot be forged. A <strong>claim</strong> in conversation is only a player’s word. The catalog shows who holds what kind of record — never its content.</div>
      <div className="row">
        {(['mine', 'public', 'catalog'] as const).map((k) => <button key={k} className={`btn sm ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>{k === 'mine' ? `My records (${mine.length})` : k === 'public' ? `Public (${pub.length})` : `Catalog (${catalog.length})`}</button>)}
      </div>
      {list.length === 0 && <div className="empty">Nothing here.</div>}
      {list.map((r) => <Record key={r.id} v={v} room={room} r={r} focused={focus?.kind === 'evidence' && focus.id === r.id} />)}
      <Commitments v={v} room={room} />
    </div>
  );
}

function Record({ v, room, r, focused }: { v: MatchView; room: string; r: any; focused: boolean }) {
  const [to, setTo] = useState(''); const [buyer, setBuyer] = useState(''); const [price, setPrice] = useState(3);
  const [open, setOpen] = useState<'give' | 'sell' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'center' }); }, [focused]);
  const mine = v.me && r.holders?.includes(v.me);
  return (
    <div ref={ref} className={`rec ${r.sealed ? 'sealed' : 'verified'}`} style={focused ? { boxShadow: '0 0 0 2px var(--gold)' } : undefined}>
      <div className="caps">{r.id} · {r.catalog}</div>
      {r.sealed ? <div className="body dim">Sealed — held by {r.holders?.map((h: string) => nameOf(v, h)).join(', ')}</div> : <div className="body">{r.body}</div>}
      {!r.sealed && <div className="tiny dim">{r.title} · holders: {r.holders.map((h: string) => nameOf(v, h)).join(', ') || '—'}{r.public && ' · public'} · provenance: {r.provenance.map((p: any) => `${p.from === 'system' ? 'system' : nameOf(v, p.from)}→${p.to === 'public' ? 'public' : nameOf(v, p.to)}`).join(', ')}</div>}
      {v.status === 'running' && v.me && (
        <div className="row wrap" style={{ marginTop: 6 }}>
          {mine && <button className="btn sm" onClick={() => setOpen(open === 'give' ? null : 'give')}>Disclose…</button>}
          {mine && <button className="btn sm" onClick={() => setOpen(open === 'sell' ? null : 'sell')}>Offer for sale…</button>}
          <button className="btn ghost sm" onClick={() => { set({ wsTab: 'comms' }); setTimeout(() => dispatchEvent(new CustomEvent('quorum:attach', { detail: { kind: 'evidence', id: r.id } })), 0); }}>Attach to message</button>
          {r.sealed && <button className="btn ghost sm" onClick={() => { set({ wsTab: 'contracts' }); setTimeout(() => dispatchEvent(new CustomEvent('quorum:contract-draft', { detail: { ...draftRecordSale(v, r.id, v.me!, 3), title: `Purchase of record ${r.id}`, parties: [r.holders[0]], deposits: [{ from: v.me, resource: 'cr', amount: 3 }], clauses: [{ trigger: 'onActive', conds: [], join: 'and', then: [{ kind: 'transfer', from: 'escrow', to: r.holders[0], resource: 'cr', amount: 3, record: '' }, { kind: 'disclose', record: r.id, from: r.holders[0], to: v.me, resource: 'cr', amount: 1 }], else: [] }] } })), 0); }}>Propose to buy…</button>}
        </div>
      )}
      {open === 'give' && <div className="row" style={{ marginTop: 6 }}><PlayerSelect v={v} value={to} onChange={setTo} exclude={[v.me!]} allowPublic /><button className="btn primary sm" disabled={!to} onClick={async () => { if (await act(room, { kind: 'evidence.disclose', record: r.id, to }, 'Record disclosed.')) setOpen(null); }}>Disclose now</button><span className="dim tiny">Irreversible.</span></div>}
      {open === 'sell' && <div className="row" style={{ marginTop: 6 }}><PlayerSelect v={v} value={buyer} onChange={setBuyer} exclude={[v.me!]} placeholder="buyer…" /><input type="number" min={1} value={price} onChange={(e) => setPrice(+e.target.value)} /><button className="btn sm" disabled={!buyer} onClick={() => { set({ wsTab: 'contracts' }); setTimeout(() => dispatchEvent(new CustomEvent('quorum:contract-draft', { detail: draftRecordSale(v, r.id, buyer, price) })), 0); }}>Draft escrowed sale</button></div>}
    </div>
  );
}

function Commitments({ v, room }: { v: MatchView; room: string }) {
  const [text, setText] = useState('');
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  useEffect(() => {
    for (const c of v.commitments) if (c.revealedAt && c.text != null && c.salt && verified[c.id] === undefined)
      sha256hex(`${c.salt}:${c.text}`).then((h) => setVerified((x) => ({ ...x, [c.id]: h === c.digest })));
  }, [v.commitments]);
  return (
    <div style={{ marginTop: 14 }}>
      <hr />
      <div className="caps">Sealed commitments</div>
      <div className="dim small">Seal a statement now; reveal it later. Everyone sees that you committed, and when — and on reveal, your browser checks the text against the published digest.</div>
      {v.me && v.status === 'running' && <div className="row" style={{ marginTop: 6 }}><input className="grow" value={text} onChange={(e) => setText(e.target.value)} maxLength={400} placeholder="e.g. “In round 5 I will choose B.”" /><button className="btn sm" disabled={!text.trim()} onClick={async () => { if (await act(room, { kind: 'commit.seal', text }, 'Commitment sealed.')) setText(''); }}>Seal</button></div>}
      {v.commitments.map((c) => (
        <div key={c.id} className="card" style={{ marginTop: 6 }}>
          <div className="row small"><strong>{c.id}</strong><span className="dim">by {nameOf(v, c.by)} at {new Date(c.at).toLocaleTimeString()}</span><span className="mono tiny dim right">{c.digest.slice(0, 16)}…</span></div>
          {c.revealedAt ? <div className="small">“{c.text}” {verified[c.id] === true ? <span className="badge ok">digest verified</span> : verified[c.id] === false ? <span className="badge bad">digest mismatch</span> : null}</div>
            : c.text != null ? <div className="small dim">Your sealed text: “{c.text}” {v.status === 'running' && <button className="btn sm" onClick={() => act(room, { kind: 'commit.reveal', id: c.id })}>Reveal</button>}</div>
            : <div className="small dim">Sealed.</div>}
        </div>
      ))}
    </div>
  );
}
