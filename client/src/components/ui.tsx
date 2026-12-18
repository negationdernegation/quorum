import { ReactNode, useEffect, useState } from 'react';
import type { MatchView } from '@shared/engine/project';

export function Emblem({ id, className }: { id: string; className?: string }) {
  const s = { fill: 'none', stroke: 'var(--gold)', strokeWidth: 1.2 } as const;
  const i = { fill: 'none', stroke: 'var(--ivory)', strokeWidth: 0.8 } as const;
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden>
      {id === 'minority' && (<><path d="M50 10 A40 40 0 0 0 50 90" {...s} /><path d="M58 22 A28 28 0 0 1 58 78" {...i} /><line x1="54" y1="4" x2="54" y2="96" {...i} /></>)}
      {id === 'auction' && (<><circle cx="50" cy="50" r="40" {...s} /><circle cx="50" cy="50" r="27" {...i} /><circle cx="50" cy="50" r="14" {...s} /><line x1="10" y1="50" x2="90" y2="50" {...i} /></>)}
      {id === 'archive' && (<>{[0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={14 + c * 19} y={14 + r * 19} width="15" height="15" {...((r + c) % 3 ? i : s)} />))}</>)}
      {id === 'mirror' && (<><path d="M50 12 L82 50 L50 50 Z" {...s} /><path d="M50 88 L18 50 L50 50 Z" {...i} /><line x1="10" y1="50" x2="90" y2="50" {...s} /></>)}
      {id === 'throne' && (<><rect x="30" y="20" width="40" height="60" {...s} /><path d="M20 80 H80 M30 40 H70" {...i} /><circle cx="50" cy="30" r="5" {...s} /></>)}
      {id === 'ledger' && (<><path d="M15 80 L35 55 L55 65 L85 25" {...s} /><path d="M15 85 H85 M15 15 V85" {...i} /></>)}
      {id === 'reservation' && (<>{[0, 1, 2, 3].map((k) => <line key={k} x1="15" x2="85" y1={25 + k * 17} y2={25 + k * 17} {...(k % 2 ? i : s)} />)}<circle cx="70" cy="42" r="6" {...s} /></>)}
      {id === 'verdict' && (<><path d="M50 15 V85 M25 30 H75" {...s} /><path d="M25 30 L15 55 H35 Z M75 30 L65 55 H85 Z" {...i} /></>)}
      {id === 'partnership' && (<><circle cx="38" cy="50" r="24" {...s} /><circle cx="62" cy="50" r="24" {...i} /></>)}
      {id === 'axiom' && (<><rect x="20" y="15" width="16" height="70" {...s} /><rect x="42" y="30" width="16" height="55" {...i} /><rect x="64" y="45" width="16" height="40" {...s} /></>)}
      {id === 'attrition' && (<><path d="M15 50 H85" {...s} /><path d="M25 30 L45 50 L25 70 M75 30 L55 50 L75 70" {...i} /></>)}
      {id === 'assertion' && (<><rect x="18" y="25" width="28" height="40" {...s} /><rect x="54" y="35" width="28" height="40" {...i} /><path d="M32 80 L50 90 L68 80" {...s} /></>)}
      {id === 'ultimatum' && (<><circle cx="50" cy="50" r="34" {...i} /><path d="M50 16 V84" {...s} /><path d="M50 50 L76 28" {...s} /></>)}
      {id === 'circuit' && (<><circle cx="50" cy="50" r="36" {...s} />{[0, 1, 2, 3, 4].map((k) => <circle key={k} cx={50 + 36 * Math.cos((k * 2 * Math.PI) / 5 - Math.PI / 2)} cy={50 + 36 * Math.sin((k * 2 * Math.PI) / 5 - Math.PI / 2)} r="5" {...i} />)}</>)}
      {id === 'custom' && (<><path d="M20 20 H80 V80 H20 Z" {...i} /><path d="M20 50 H80 M50 20 V80" {...s} /></>)}
    </svg>
  );
}

export function useNow(intervalMs = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}

export function fmtClock(ms: number) {
  if (ms <= 0) return '0:00';
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function Modal({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal panel" role="dialog" aria-modal="true">
        <div className="panel-h"><h3 style={{ fontSize: 22 }}>{title}</h3><button className="btn ghost right" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="panel-b">{children}</div>
      </div>
    </div>
  );
}

export const nameOf = (v: Pick<MatchView, 'players'>, pid: string | null | undefined) =>
  pid === 'anonymous' ? 'Anonymous' : v.players.find((p) => p.id === pid)?.name ?? (pid === 'escrow' ? 'Escrow' : pid ?? '—');

export const credits = (v: MatchView, pid: string, res = 'cr') => v.accounts[pid]?.[res];

export function PlayerSelect({ v, value, onChange, exclude = [], allowPublic, allowEscrow, placeholder }: { v: MatchView; value: string; onChange: (s: string) => void; exclude?: string[]; allowPublic?: boolean; allowEscrow?: boolean; placeholder?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder ?? 'Choose…'}</option>
      {allowEscrow && <option value="escrow">Escrow</option>}
      {allowPublic && <option value="public">Everyone (public)</option>}
      {v.players.filter((p) => !exclude.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === v.me ? ' (you)' : ''}</option>)}
    </select>
  );
}

export function ScoreChart({ history, players, height = 160 }: { history: { label: string; scores: Record<string, number> }[]; players: { id: string; name: string }[]; height?: number }) {
  if (history.length < 2) return null;
  const W = 560, H = height, pad = 26;
  const all = history.flatMap((h) => Object.values(h.scores));
  const lo = Math.min(0, ...all), hi = Math.max(1, ...all);
  const x = (i: number) => pad + (i * (W - pad * 2)) / (history.length - 1);
  const y = (v: number) => H - pad - ((v - lo) * (H - pad * 2)) / (hi - lo || 1);
  const hues = ['#c9a45c', '#8aa5c9', '#86ab8f', '#c9735f', '#b39ddb', '#e0c07a', '#7fb3b0', '#d48fb0', '#a7b07f', '#c9c9c9'];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Score history">
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} stroke="var(--line-2)" />
      {players.map((p, k) => (
        <g key={p.id}>
          <polyline fill="none" stroke={hues[k % hues.length]} strokeWidth="1.6" points={history.map((h, i) => `${x(i)},${y(h.scores[p.id] ?? 0)}`).join(' ')} />
          <text x={W - pad + 2} y={y(history.at(-1)!.scores[p.id] ?? 0) + 3} fontSize="9" fill={hues[k % hues.length]}>{p.name.slice(0, 8)}</text>
        </g>
      ))}
      <text x={pad} y={12} fontSize="9" fill="var(--ivory-3)">{hi}</text>
      <text x={pad} y={H - 8} fontSize="9" fill="var(--ivory-3)">{history[0].label}</text>
      <text x={W - pad} y={H - 8} fontSize="9" fill="var(--ivory-3)" textAnchor="end">{history.at(-1)!.label}</text>
    </svg>
  );
}
