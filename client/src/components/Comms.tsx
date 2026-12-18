import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchView } from '@shared/engine/project';
import { act, send, set, toast } from '../net';
import { nameOf } from './ui';

export function Comms({ v, room }: { v: MatchView; room: string }) {
  const [ch, setCh] = useState('public');
  const [text, setText] = useState('');
  const [kind, setKind] = useState<'chat' | 'claim' | 'promise'>('chat');
  const [attach, setAttach] = useState<{ kind: string; id: string }[]>([]);
  const [newGroup, setNewGroup] = useState(false);
  const [gName, setGName] = useState(''); const [gMembers, setGMembers] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const f = (e: any) => setCh(`to:${e.detail}`); addEventListener('quorum:dm', f); return () => removeEventListener('quorum:dm', f); }, []);
  useEffect(() => { const f = (e: any) => { setAttach((a) => [...a, e.detail]); }; addEventListener('quorum:attach', f); return () => removeEventListener('quorum:attach', f); }, []);

  // Resolve a pending "to:<pid>" into the actual DM channel once it exists.
  const resolved = useMemo(() => {
    if (!ch.startsWith('to:')) return ch;
    const other = ch.slice(3);
    return v.channels.find((c) => c.kind === 'dm' && (c.members as string[]).includes(other))?.id ?? ch;
  }, [ch, v.channels]);
  const channel = v.channels.find((c) => c.id === resolved);
  const msgs = channel?.messages ?? [];
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length, resolved]);
  const pol = v.phase.comms;
  const allowed = !channel ? pol.private : channel.kind === 'public' ? pol.public : channel.kind === 'dm' ? pol.private : channel.kind === 'group' ? pol.groups : pol.anon;
  const label = (c: (typeof v.channels)[number]) => c.kind === 'dm' ? nameOf(v, (c.members as string[]).find((m) => m !== v.me)) : c.name;

  const sendMsg = async () => {
    if (!text.trim()) return;
    const ok = await act(room, { kind: 'chat', channel: resolved, text, msgKind: kind, attach: attach.length ? attach : undefined });
    if (ok) { setText(''); setAttach([]); if (kind !== 'chat') setKind('chat'); }
  };
  const mine = v.evidence.filter((r: any) => !r.sealed && (r.holders?.includes(v.me) || r.public));
  const myContracts = v.contracts.filter((c) => v.me && c.parties.includes(v.me) || c.visibility === 'public');

  return (
    <div className="comms">
      <div className="chlist">
        {v.channels.map((c) => <button key={c.id} className={resolved === c.id ? 'on' : ''} onClick={() => setCh(c.id)}>{c.kind === 'anon' ? '◌ ' : c.kind === 'group' ? '◇ ' : c.kind === 'dm' ? '· ' : '§ '}{label(c)}</button>)}
        {ch.startsWith('to:') && !channel && <button className="on">· {nameOf(v, ch.slice(3))}</button>}
        {v.me && <>
          <select value="" onChange={(e) => e.target.value && setCh(`to:${e.target.value}`)} style={{ width: '100%', marginTop: 6, fontSize: 12 }} aria-label="Start a private conversation">
            <option value="">+ Private…</option>
            {v.players.filter((p) => p.id !== v.me).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button onClick={() => setNewGroup(!newGroup)}>+ Group…</button>
        </>}
      </div>
      <div className="col" style={{ minHeight: 0 }}>
        {newGroup && (
          <div className="card col">
            <input placeholder="Group name" value={gName} onChange={(e) => setGName(e.target.value)} maxLength={40} />
            <div className="row wrap">{v.players.filter((p) => p.id !== v.me).map((p) => <label key={p.id} className="row small"><input type="checkbox" checked={gMembers.includes(p.id)} onChange={(e) => setGMembers(e.target.checked ? [...gMembers, p.id] : gMembers.filter((x) => x !== p.id))} />{p.name}</label>)}</div>
            <button className="btn sm" onClick={async () => { if (await act(room, { kind: 'group.create', name: gName || 'Group', members: gMembers })) { setNewGroup(false); setGName(''); setGMembers([]); } }}>Create group</button>
          </div>
        )}
        {channel?.kind === 'group' && <div className="dim tiny">Members: {(channel.members as string[]).map((m) => nameOf(v, m)).join(', ')} <button className="btn ghost sm" onClick={() => act(room, { kind: 'group.leave', channel: channel.id })}>Leave group</button></div>}
        {channel?.kind === 'anon' && <div className="dim tiny">Messages here are shown without your name. Moderation can still identify authors of reported abuse.</div>}
        <div className="msgs" aria-live="polite" ref={box}>
          {msgs.length === 0 && <div className="empty">No messages yet.</div>}
          {msgs.map((m: any) => (
            <div key={m.id} className={`msg ${m.kind}`}>
              {m.kind === 'promise' && <div className="caps gold" style={{ fontSize: 9 }}>Unenforced promise — not a contract{m.to?.length ? ` · to ${m.to.map((p: string) => nameOf(v, p)).join(', ')}` : ''}</div>}
              {m.kind === 'claim' && <span className="badge info" style={{ marginRight: 6 }}>claim · unverified</span>}
              {m.kind !== 'system' && <span className="who">{m.mine ? 'You (anonymous)' : nameOf(v, m.from)}</span>}
              <span>{m.text}</span>
              <span className="t">{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              {m.kind !== 'system' && m.from !== v.me && !m.mine && <button className="btn ghost sm rep" title="Report this message" onClick={() => { const reason = prompt('Why are you reporting this message?'); if (reason) { send({ t: 'report', room, messageId: m.id, reason }); toast('Report received. Thank you.'); } }}>⚑</button>}
              {m.attach?.length > 0 && <div>{m.attach.map((a: any) => <span key={a.kind + a.id} className="chip" onClick={() => set({ focus: { kind: a.kind === 'contract' ? 'contract' : 'evidence', id: a.id }, wsTab: a.kind === 'contract' ? 'contracts' : 'evidence' })}>{a.kind === 'contract' ? '§ contract' : a.kind === 'evidence' ? '▣ record' : '◈ sealed'} {a.id}</span>)}</div>}
            </div>
          ))}
        </div>
        {v.me && v.status === 'running' && (
          allowed ? (
            <form className="col" onSubmit={(e) => { e.preventDefault(); sendMsg(); }} style={{ gap: 6 }}>
              {attach.length > 0 && <div>{attach.map((a, i) => <span key={i} className="chip" onClick={() => setAttach(attach.filter((_, j) => j !== i))}>{a.kind} {a.id} ✕</span>)}</div>}
              <div className="row">
                <select value={kind} onChange={(e) => setKind(e.target.value as any)} aria-label="Message type" title="A claim is an unverified statement. A promise is visibly marked as unenforced.">
                  <option value="chat">Say</option><option value="claim">Claim</option><option value="promise">Promise</option>
                </select>
                <input className="grow" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} placeholder={kind === 'promise' ? 'A promise others can see — the server does not enforce it' : kind === 'claim' ? 'A statement you do not back with a record' : 'Message'} />
                <select value="" onChange={(e) => { const [k, id] = e.target.value.split(':'); if (id) setAttach([...attach, { kind: k, id }]); }} aria-label="Attach a contract, record or commitment" title="Attach" style={{ width: 52 }}>
                  <option value="">+</option>
                  <optgroup label="Contracts">{myContracts.map((c) => <option key={c.id} value={`contract:${c.id}`}>{c.id} · {c.title}</option>)}</optgroup>
                  <optgroup label="Records">{mine.map((r: any) => <option key={r.id} value={`evidence:${r.id}`}>{r.id} · {r.title}</option>)}</optgroup>
                  <optgroup label="Sealed commitments">{v.commitments.map((c) => <option key={c.id} value={`commitment:${c.id}`}>{c.id} · {nameOf(v, c.by)}</option>)}</optgroup>
                </select>
                <button className="btn" type="submit">Send</button>
              </div>
            </form>
          ) : <div className="dim small">This conversation is closed during the current phase.</div>
        )}
      </div>
    </div>
  );
}
