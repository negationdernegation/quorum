import { useEffect, useMemo, useState } from 'react';
import { CustomDef, Field, TEMPLATES, validateDef } from '@shared/games/custom/compile';
import { api, go, request, toast } from '../net';
import { Modal } from './ui';

const BLANK: CustomDef = {
  title: 'Untitled Chamber', tagline: '', players: { min: 3, max: 8 }, rounds: 3,
  resources: [{ key: 'cr', label: 'Credits', start: 20 }],
  negotiateSec: 60, submit: { seconds: 45, fields: [{ name: 'pick', label: 'Your choice', type: 'choice', options: ['A', 'B'] }] },
  reveal: 'all', lets: [], payouts: [{ resource: 'cr', amount: '5', where: "my.pick == best('pick', count(p.pick == $))", source: 'bank' }],
  remainder: 'carry', score: "balance('cr')", win: { type: 'highest' },
};
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

const REFERENCE: [string, string][] = [
  ['N, round, rounds', 'number of players, the current round, the number of rounds'],
  ['my.<field>', 'this player’s submission (in per-player rules)'],
  ["balance('cr'), pot('cr')", 'this player’s balance; the pot of a resource'],
  ['count(cond), sum(x, cond?), avg(x, cond?)', 'over all players, with p.<field> naming each player’s submission'],
  ['maxof(x), minof(x), rank(x)', 'highest / lowest value over players; this player’s rank by x (1 = highest)'],
  ["best('field', score), worst(...)", 'the option of a choice field that maximises score; $ is the option'],
  ['min max floor ceil round abs if(c,a,b)', 'arithmetic helpers; also ?:, && || !, == != < <= > >='],
];

export function Architect({ id }: { id?: string }) {
  const [def, setDef] = useState<CustomDef>(clone(BLANK));
  const [docId, setDocId] = useState<string | undefined>(undefined);
  const [doc, setDoc] = useState<any>(null);
  const [mine, setMine] = useState<any[]>([]);
  const [server, setServer] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [json, setJson] = useState<string | null>(null);
  const readOnly = !!doc && !doc.owner;

  const loadMine = () => api('/api/custom/mine').then((r) => setMine(r.designs)).catch(() => {});
  useEffect(() => { loadMine(); }, []);
  useEffect(() => {
    if (!id) { setDoc(null); setDocId(undefined); return; }
    api(`/api/custom/${id}`).then((d) => { setDoc(d); setDocId(d.owner ? d.id : undefined); setDef(clone(d.versions.at(-1).def)); setServer(null); }).catch((e) => toast(e.message, 'bad'));
  }, [id]);

  const local = useMemo(() => { try { return validateDef(def, { simulate: false }); } catch (e: any) { return { errors: [e.message], warnings: [], info: [] }; } }, [def]);
  const upd = (f: (d: CustomDef) => void) => { if (readOnly) return; const n = clone(def); f(n); setDef(n); setServer(null); };

  const simulate = async () => { setBusy(true); try { setServer(await api('/api/custom/validate', { def })); } catch (e: any) { toast(e.message, 'bad'); } setBusy(false); };
  const save = async () => {
    setBusy(true);
    try { const r = await api('/api/custom', { id: docId, def }); setDocId(r.id); toast(`Saved as version ${r.version}.`); loadMine(); setDoc(await api(`/api/custom/${r.id}`)); if (location.hash !== `#/architect/${r.id}`) history.replaceState(null, '', `#/architect/${r.id}`); }
    catch (e: any) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const publish = async () => {
    if (!docId || !doc) return;
    setBusy(true);
    try { await api(`/api/custom/${docId}/publish`, { version: doc.versions.at(-1).v }); toast('Published to the Community Chambers.', 'gold'); setDoc(await api(`/api/custom/${docId}`)); }
    catch (e: any) { toast(e.message, 'bad'); }
    setBusy(false);
  };
  const playtest = async (v?: number) => {
    const target = doc?.owner ? `custom:${docId}@${v ?? doc.versions.at(-1).v}` : `custom:${doc.id}@${doc.published}`;
    try { const r = await request({ t: 'room.create', opts: { gameId: target, visibility: 'private', allowSpectators: true, name: `${def.title} — test table` } }); go({ name: 'room', id: r.room }); }
    catch (e: any) { toast(e.message, 'bad'); }
  };
  const rate = async (stars: number) => { try { await api(`/api/custom/${doc.id}/rate`, { stars }); setDoc(await api(`/api/custom/${doc.id}`)); toast('Rating recorded.'); } catch (e: any) { toast(e.message, 'bad'); } };
  const fork = () => { setDoc(null); setDocId(undefined); setDef({ ...clone(def), title: `${def.title} (variant)`.slice(0, 60) }); history.replaceState(null, '', '#/architect'); toast('A private copy is open in the editor. Save it to keep it.'); };

  const report = server ?? local;
  const dirtySinceSave = !!doc?.owner && JSON.stringify(doc.versions.at(-1).def) !== JSON.stringify(def);

  return (
    <div className="hall architect">
      <div className="hall-h">
        <div><div className="caps">The Game Architect</div><h2>{readOnly ? def.title : 'Design a chamber'}</h2>
          {doc && <div className="dim small">{doc.featured ? 'Featured example · ' : ''}by {doc.ownerName}{doc.published ? ` · published version ${doc.published}` : ' · unpublished draft'}{doc.votes ? ` · ★ ${doc.rating} (${doc.votes})` : ''}</div>}</div>
        <div className="row right wrap">
          {!readOnly && <select aria-label="Start from" value="" onChange={(e) => { const t = e.target.value; if (!t) return; setDoc(null); setDocId(undefined); history.replaceState(null, '', '#/architect'); setDef(clone(t === 'blank' ? BLANK : TEMPLATES[t])); setServer(null); }}>
            <option value="">Start from…</option><option value="blank">A blank chamber</option>
            {Object.entries(TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.title}</option>)}
          </select>}
          {mine.length > 0 && <select aria-label="Your designs" value={docId ?? ''} onChange={(e) => e.target.value && go({ name: 'architect', id: e.target.value })}>
            <option value="">Your designs…</option>{mine.map((m) => <option key={m.id} value={m.id}>{m.title} (v{m.versions}{m.published ? `, live v${m.published}` : ''})</option>)}
          </select>}
          <button className="btn ghost sm" onClick={() => setJson(JSON.stringify(def, null, 2))}>{readOnly ? 'View definition' : 'Edit as text'}</button>
        </div>
      </div>

      <div className="arch-grid">
        <div className="col" style={{ gap: 14 }}>
          <Section title="Identity">
            <Row label="Title"><input style={{ flex: 1 }} value={def.title} maxLength={60} disabled={readOnly} onChange={(e) => upd((d) => { d.title = e.target.value; })} /></Row>
            <Row label="Tagline"><input style={{ flex: 1 }} value={def.tagline ?? ''} maxLength={120} disabled={readOnly} onChange={(e) => upd((d) => { d.tagline = e.target.value; })} /></Row>
            <Row label="Players"><Num v={def.players.min} min={2} max={20} ro={readOnly} on={(n) => upd((d) => { d.players.min = n; })} /> to <Num v={def.players.max} min={2} max={20} ro={readOnly} on={(n) => upd((d) => { d.players.max = n; })} /></Row>
            <Row label="Rounds"><Num v={def.rounds} min={1} max={30} ro={readOnly} on={(n) => upd((d) => { d.rounds = n; })} /></Row>
            <Row label="Negotiation per round (s)"><Num v={def.negotiateSec ?? 0} min={0} max={900} ro={readOnly} on={(n) => upd((d) => { d.negotiateSec = n; })} /></Row>
            <Row label="Contracts and transfers"><label className="small"><input type="checkbox" disabled={readOnly} checked={def.contracts !== false} onChange={(e) => upd((d) => { d.contracts = e.target.checked; d.transfers = e.target.checked; })} /> allowed</label></Row>
          </Section>

          <Section title="Resources" add={!readOnly && def.resources.length < 4 ? () => upd((d) => { d.resources.push({ key: `r${d.resources.length + 1}`, label: 'Tokens', start: 0 }); }) : undefined}>
            {def.resources.map((r, i) => (
              <div className="arch-item" key={i}>
                <input className="mono" style={{ width: 70 }} value={r.key} disabled={readOnly} aria-label="Key" onChange={(e) => upd((d) => { d.resources[i].key = e.target.value; })} />
                <input value={r.label} disabled={readOnly} aria-label="Label" onChange={(e) => upd((d) => { d.resources[i].label = e.target.value; })} />
                <span className="dim small">start</span><Expr v={String(r.start)} ro={readOnly} w={70} on={(x) => upd((d) => { d.resources[i].start = /^\d+$/.test(x) ? +x : x; })} />
                <select disabled={readOnly} value={r.visibility ?? 'public'} onChange={(e) => upd((d) => { d.resources[i].visibility = e.target.value as any; })}><option value="public">public</option><option value="private">private</option></select>
                {!readOnly && def.resources.length > 1 && <button className="btn ghost sm" onClick={() => upd((d) => { d.resources.splice(i, 1); })}>✕</button>}
              </div>
            ))}
          </Section>

          <Section title="At the start of each round" add={!readOnly ? () => upd((d) => { (d.roundStart ??= []).push({ resource: d.resources[0].key, amount: '5' }); }) : undefined}>
            {(def.roundStart ?? []).length === 0 && <div className="dim small">No grants. Add one to give players resources every round.</div>}
            {(def.roundStart ?? []).map((g, i) => (
              <div className="arch-item" key={i}>
                <span className="small">give</span><Expr v={g.amount} ro={readOnly} on={(x) => upd((d) => { d.roundStart![i].amount = x; })} />
                <ResSel def={def} v={g.resource} ro={readOnly} on={(x) => upd((d) => { d.roundStart![i].resource = x; })} />
                <span className="small">if</span><Expr v={g.to ?? ''} ro={readOnly} ph="(everyone)" on={(x) => upd((d) => { d.roundStart![i].to = x || undefined; })} />
                {!readOnly && <button className="btn ghost sm" onClick={() => upd((d) => { d.roundStart!.splice(i, 1); })}>✕</button>}
              </div>
            ))}
          </Section>

          <Section title={`Secret submission (${def.submit.seconds}s)`} add={!readOnly && def.submit.fields.length < 6 ? () => upd((d) => { d.submit.fields.push({ name: `f${d.submit.fields.length + 1}`, type: 'number', min: 0, max: 10 }); }) : undefined}>
            <Row label="Time to submit (s)"><Num v={def.submit.seconds} min={10} max={900} ro={readOnly} on={(n) => upd((d) => { d.submit.seconds = n; })} /></Row>
            {def.submit.fields.map((f, i) => <FieldEd key={i} f={f} def={def} ro={readOnly} on={(fn) => upd((d) => fn(d.submit.fields[i]))} del={() => upd((d) => { d.submit.fields.splice(i, 1); })} />)}
            <Row label="After each round reveal"><select disabled={readOnly} value={def.reveal ?? 'all'} onChange={(e) => upd((d) => { d.reveal = e.target.value as any; })}><option value="all">every submission</option><option value="aggregate">only totals</option><option value="none">nothing</option></select></Row>
          </Section>

          <Section title="Definitions" add={!readOnly && (def.lets ?? []).length < 10 ? () => upd((d) => { (d.lets ??= []).push({ name: `v${(d.lets?.length ?? 0) + 1}`, expr: 'count(true)' }); }) : undefined}>
            {(def.lets ?? []).length === 0 && <div className="dim small">Named values computed once per round, after everyone submits. Each may use the ones above it.</div>}
            {(def.lets ?? []).map((l, i) => (
              <div className="arch-item" key={i}>
                <input className="mono" style={{ width: 90 }} value={l.name} disabled={readOnly} onChange={(e) => upd((d) => { d.lets![i].name = e.target.value; })} /><span>=</span>
                <Expr v={l.expr} ro={readOnly} grow on={(x) => upd((d) => { d.lets![i].expr = x; })} />
                {!readOnly && <button className="btn ghost sm" onClick={() => upd((d) => { d.lets!.splice(i, 1); })}>✕</button>}
              </div>
            ))}
          </Section>

          <Section title="Payouts (applied in order)" add={!readOnly && def.payouts.length < 12 ? () => upd((d) => { d.payouts.push({ resource: d.resources[0].key, amount: '1', source: 'bank' }); }) : undefined}>
            {def.payouts.map((p, i) => (
              <div className="arch-item" key={i}>
                <span className="small">pay</span><Expr v={p.amount} ro={readOnly} on={(x) => upd((d) => { d.payouts[i].amount = x; })} />
                <ResSel def={def} v={p.resource} ro={readOnly} on={(x) => upd((d) => { d.payouts[i].resource = x; })} />
                <select disabled={readOnly} value={p.source ?? 'pot'} onChange={(e) => upd((d) => { d.payouts[i].source = e.target.value as any; })}><option value="pot">from the pot</option><option value="bank">from the bank</option></select>
                <span className="small">to players where</span><Expr v={p.where ?? ''} ro={readOnly} grow ph="(everyone)" on={(x) => upd((d) => { d.payouts[i].where = x || undefined; })} />
                {!readOnly && def.payouts.length > 1 && <button className="btn ghost sm" onClick={() => upd((d) => { d.payouts.splice(i, 1); })}>✕</button>}
              </div>
            ))}
            {def.submit.fields.some((f) => f.pay) && <Row label="Pot leftovers"><select disabled={readOnly} value={def.remainder ?? 'carry'} onChange={(e) => upd((d) => { d.remainder = e.target.value as any; })}><option value="carry">carry to next round</option><option value="split">split equally</option><option value="burn">destroy</option></select></Row>}
          </Section>

          <Section title="Victory">
            <Row label="Score"><Expr v={def.score} ro={readOnly} grow on={(x) => upd((d) => { d.score = x; })} /></Row>
            <Row label="Winner"><select disabled={readOnly} value={def.win?.type ?? 'highest'} onChange={(e) => upd((d) => { d.win = e.target.value === 'threshold' ? { type: 'threshold', expr: 'score >= 50' } : { type: 'highest' }; })}><option value="highest">highest score</option><option value="threshold">everyone meeting a condition</option></select>
              {def.win?.type === 'threshold' && <Expr v={def.win.expr} ro={readOnly} grow on={(x) => upd((d) => { (d.win as any).expr = x; })} />}</Row>
          </Section>
        </div>

        <div className="col" style={{ gap: 14 }}>
          <div className="panel">
            <div className="panel-h"><span className="caps">Validation</span><span className={`badge right ${report.errors.length ? 'bad' : 'ok'}`}>{report.errors.length ? `${report.errors.length} error${report.errors.length > 1 ? 's' : ''}` : server ? 'valid · simulated' : 'valid'}</span></div>
            <div className="panel-b col" style={{ gap: 6 }}>
              {report.errors.map((e: string, i: number) => <div key={i} className="small bad">✕ {e}</div>)}
              {report.warnings.map((e: string, i: number) => <div key={i} className="small" style={{ color: 'var(--gold-2)' }}>! {e}</div>)}
              {report.info.map((e: string, i: number) => <div key={i} className="small dim">· {e}</div>)}
              {!server && <div className="dim tiny">Static checks run as you type. The simulation plays 24 random matches on the server to check termination, conservation and reachable victory.</div>}
              <div className="row wrap" style={{ marginTop: 6 }}>
                <button className="btn" disabled={busy || local.errors.length > 0} onClick={simulate}>Validate and simulate</button>
                {!readOnly && <button className="btn" disabled={busy || local.errors.length > 0} onClick={save}>{docId ? 'Save a new version' : 'Save draft'}</button>}
                {!readOnly && docId && <button className="btn primary" disabled={busy || dirtySinceSave || local.errors.length > 0} title={dirtySinceSave ? 'Save first' : ''} onClick={publish}>{doc?.published === doc?.versions.at(-1).v ? 'Published' : `Publish version ${doc?.versions.at(-1).v}`}</button>}
                {(docId || doc?.published) && <button className="btn" disabled={dirtySinceSave} onClick={() => playtest()}>Open a test table</button>}
                {readOnly && <button className="btn" onClick={fork}>Copy into my editor</button>}
              </div>
              {readOnly && doc?.published && <div className="row small" style={{ gap: 4 }}>Rate it: {[1, 2, 3, 4, 5].map((n) => <button key={n} className={`btn ghost sm ${doc.myRating >= n ? 'active' : ''}`} onClick={() => rate(n)} aria-label={`${n} stars`}>★</button>)}</div>}
            </div>
          </div>
          <div className="panel">
            <div className="panel-h"><span className="caps">The rules, as players will read them</span></div>
            <ol className="rules panel-b" style={{ margin: 0, paddingLeft: 32 }}>{(report.rules ?? []).map((r: string, i: number) => <li key={i} className="small">{r.split('`').map((part, j) => j % 2 ? <code key={j} className="mono gold">{part}</code> : part)}</li>)}</ol>
          </div>
          {doc?.owner && <div className="panel"><div className="panel-h"><span className="caps">Versions</span></div>
            <div className="panel-b col" style={{ gap: 4 }}>{[...doc.versions].reverse().map((v: any) => <div key={v.v} className="row small"><span className="grow">Version {v.v} · {new Date(v.at).toLocaleString()}{doc.published === v.v && <span className="badge gold" style={{ marginLeft: 6 }}>live</span>}</span><button className="btn ghost sm" onClick={() => { setDef(clone(v.def)); setServer(null); }}>Load</button></div>)}</div></div>}
          <div className="panel"><div className="panel-h"><span className="caps">Rule language</span></div>
            <div className="panel-b col" style={{ gap: 5 }}>{REFERENCE.map(([a, b]) => <div key={a} className="small"><code className="mono gold">{a}</code> <span className="dim">— {b}</span></div>)}
              <div className="dim tiny">No loops and no recursion; definitions may only refer to earlier definitions; every evaluation is capped at 20,000 steps; payouts from a pot can never exceed it. Rules run only on the server.</div></div></div>
        </div>
      </div>
      {json !== null && (
        <Modal title="Definition (JSON)" onClose={() => setJson(null)}>
          <div className="col">
            <textarea className="mono" style={{ height: '58vh', fontSize: 12 }} value={json} readOnly={readOnly} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
            {!readOnly && <button className="btn primary" onClick={() => { try { const d = JSON.parse(json); setDef(d); setServer(null); setJson(null); } catch (e: any) { toast('Not valid JSON: ' + e.message, 'bad'); } }}>Apply</button>}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Section({ title, add, children }: { title: string; add?: () => void; children: any }) {
  return <div className="panel"><div className="panel-h"><span className="caps">{title}</span>{add && <button className="btn ghost sm right" onClick={add}>+ add</button>}</div><div className="panel-b col" style={{ gap: 8 }}>{children}</div></div>;
}
const Row = ({ label, children }: { label: string; children: any }) => <div className="arch-item"><span className="small" style={{ minWidth: 150 }}>{label}</span>{children}</div>;
const Num = ({ v, min, max, on, ro }: { v: number; min: number; max: number; on: (n: number) => void; ro: boolean }) => <input type="number" style={{ width: 70 }} value={v} min={min} max={max} disabled={ro} onChange={(e) => on(Math.round(+e.target.value))} />;
const Expr = ({ v, on, ro, ph, w, grow }: { v: string; on: (s: string) => void; ro: boolean; ph?: string; w?: number; grow?: boolean }) => <input className="mono" style={{ width: w ?? (grow ? undefined : 150), flex: grow ? 1 : undefined, minWidth: 0, fontSize: 12 }} value={v} placeholder={ph} disabled={ro} spellCheck={false} onChange={(e) => on(e.target.value)} />;
const ResSel = ({ def, v, on, ro }: { def: CustomDef; v: string; on: (s: string) => void; ro: boolean }) => <select disabled={ro} value={v} onChange={(e) => on(e.target.value)}>{def.resources.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select>;

function FieldEd({ f, def, ro, on, del }: { f: Field; def: CustomDef; ro: boolean; on: (fn: (f: Field) => void) => void; del: () => void }) {
  return (
    <div className="arch-item" style={{ flexWrap: 'wrap' }}>
      <input className="mono" style={{ width: 80 }} value={f.name} disabled={ro} aria-label="Field name" onChange={(e) => on((x) => { x.name = e.target.value; })} />
      <input style={{ width: 130 }} value={f.label ?? ''} placeholder="label" disabled={ro} onChange={(e) => on((x) => { x.label = e.target.value || undefined; })} />
      <select disabled={ro} value={f.type} onChange={(e) => on((x) => { x.type = e.target.value as any; if (x.type === 'choice') { x.options = x.options ?? ['A', 'B']; delete x.pay; } })}><option value="choice">choice</option><option value="number">number</option></select>
      {f.type === 'choice'
        ? <input style={{ flex: 1, minWidth: 120 }} value={(f.options ?? []).join(', ')} disabled={ro} placeholder="options, comma separated" onChange={(e) => on((x) => { x.options = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); })} />
        : <><span className="small">from</span><Expr v={String(f.min ?? 0)} w={60} ro={ro} on={(s) => on((x) => { x.min = /^\d+$/.test(s) ? +s : s; })} /><span className="small">to</span><Expr v={String(f.max ?? 100)} w={110} ro={ro} on={(s) => on((x) => { x.max = /^\d+$/.test(s) ? +s : s; })} />
          <select disabled={ro} value={f.pay ?? ''} onChange={(e) => on((x) => { x.pay = e.target.value || undefined; })}><option value="">not paid</option>{def.resources.map((r) => <option key={r.key} value={r.key}>paid into the {r.label} pot</option>)}</select></>}
      {!ro && def.submit.fields.length > 1 && <button className="btn ghost sm" onClick={del}>✕</button>}
    </div>
  );
}
