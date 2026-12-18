// Connection + app store. The client is a thin view over server-authored projections:
// it never holds or derives hidden information.
import { useSyncExternalStore } from 'react';
import type { MatchView } from '@shared/engine/project';
import { cue } from './audio';

export interface GameInfo { id: string; title: string; chamber: string; tagline: string; minPlayers: number; maxPlayers: number; duration: string; skills: string[]; rulesShort: string[]; defaultConfig: Record<string, any>; configFields: any[] }
export interface LobbyRoom {
  id: string; code: string; name: string; gameId: string; config: Record<string, any>; hostId: string; visibility: string; hasPassword: boolean;
  allowSpectators: boolean; status: string; members: { userId: string; name: string; ready: boolean; pid?: string }[];
  you: { userId: string; pid: string | null; spectator: boolean }; result?: any;
}
export interface RoomEntry { room: LobbyRoom & { [k: string]: any }; view?: MatchView; presence?: Record<string, boolean>; notes?: any; clockOffset: number }
export interface Toast { id: number; text: string; kind?: 'bad' | 'gold' }
interface State {
  token: string | null; user: { id: string; name: string; guest: boolean; username?: string; profile?: any } | null;
  inQueue?: string[]; queues?: Record<string, number>;
  conn: 'idle' | 'connecting' | 'open' | 'closed';
  games: GameInfo[]; lobby: any[]; myRooms: any[];
  rooms: Record<string, RoomEntry>;
  route: { name: 'hall' } | { name: 'room'; id: string } | { name: 'replay'; id: string } | { name: 'history' } | { name: 'profile'; id: string } | { name: 'leaders' } | { name: 'architect'; id?: string };
  toasts: Toast[];
  focus: { kind: 'contract' | 'evidence'; id: string } | null;
  wsTab: string;
}

let state: State = {
  token: localStorage.getItem('quorum.token'), user: null, conn: 'idle', games: [], lobby: [], myRooms: [], rooms: {},
  route: parseRoute(), toasts: [], focus: null, wsTab: 'comms',
};
const subs = new Set<() => void>();
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) };
  subs.forEach((f) => f());
}
export function get() { return state; }
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sel(state));
}

function parseRoute(): State['route'] {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'room' && b) return { name: 'room', id: b };
  if (a === 'replay' && b) return { name: 'replay', id: b };
  if (a === 'history') return { name: 'history' };
  if (a === 'profile' && b) return { name: 'profile', id: b };
  if (a === 'leaders') return { name: 'leaders' };
  if (a === 'architect') return { name: 'architect', id: b || undefined };
  if (a === 'join' && b) { pendingJoin = b.toUpperCase(); return { name: 'hall' }; }
  return { name: 'hall' };
}
let pendingJoin: string | null = null;
export function go(r: State['route']) {
  const prev = state.route;
  set({ route: r });
  if (r.name === 'room') syncRoom(r.id);
  location.hash = r.name === 'hall' ? '/' : r.name === 'history' || r.name === 'leaders' ? `/${r.name}` : `/${r.name}/${(r as any).id ?? ''}`;
}
window.addEventListener('hashchange', () => { const r = parseRoute(); if (JSON.stringify(r) !== JSON.stringify(state.route)) { set({ route: r }); if (r.name === 'room') syncRoom(r.id); } });

let toastId = 0;
export function toast(text: string, kind?: Toast['kind']) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, kind }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'bad' ? 6000 : 4200);
}

// ───────────── HTTP ─────────────
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? `Request failed (${r.status})`);
  return data;
}
export function setSession(token: string, user: State['user']) {
  localStorage.setItem('quorum.token', token);
  set({ token, user });
  connect();
}
export function logout() {
  api('/api/logout', {}).catch(() => {});
  localStorage.removeItem('quorum.token');
  set({ token: null, user: null, rooms: {}, conn: 'idle' });
}

// ───────────── Transport: HTTP + adaptive polling (works on serverless hosts) ─────────────
let started = false;
const versions: Record<string, string> = {};
let pollTimer: number | undefined, lobbyTimer: number | undefined;

export function connect() {
  if (!state.token) return;
  set({ conn: 'connecting' });
  Promise.all([api('/api/me'), api('/api/games')]).then(([me, games]) => {
    set({ conn: 'open', user: me.user, games });
    if (!started) { started = true; loop(); lobbyLoop(); }
    if (pendingJoin) { const code = pendingJoin; pendingJoin = null; request({ t: 'room.join', code }).then((r) => go({ name: 'room', id: r.room })).catch((e) => toast(e.message, 'bad')); }
  }).catch((e) => {
    if (/Sign in/.test(e.message)) { localStorage.removeItem('quorum.token'); set({ token: null, user: null, conn: 'idle' }); }
    else { set({ conn: 'closed' }); setTimeout(connect, 3000); }
  });
}

function applySync(id: string, m: any) {
  if (m.unchanged) {
    set((s) => s.rooms[id] ? { rooms: { ...s.rooms, [id]: { ...s.rooms[id], presence: m.presence, clockOffset: m.serverNow - Date.now() } } } : {});
    return;
  }
  versions[id] = m.version;
  // Custom (Architect) games are not in the static catalogue: learn their metadata from the room.
  if (m.room?.game && !state.games.some((g) => g.id === m.room.gameId)) set((s) => ({ games: [...s.games, m.room.game] }));
  const prev = state.rooms[id];
  if (prev?.view && m.view) announce(prev.view, m.view);
  set((s) => ({ rooms: { ...s.rooms, [id]: { ...(s.rooms[id] ?? {}), room: m.room, view: m.view, presence: m.presence, clockOffset: m.serverNow - Date.now() } } }));
}

export async function syncRoom(id: string) {
  try {
    const m = await api(`/api/rooms/${id}/sync${versions[id] ? `?v=${encodeURIComponent(versions[id])}` : ''}`);
    applySync(id, m);
    if (state.conn !== 'open') set({ conn: 'open' });
    if (!state.rooms[id]?.notes) api(`/api/rooms/${id}/notes`).then((n) => set((s) => ({ rooms: { ...s.rooms, [id]: { ...s.rooms[id], notes: n } } }))).catch(() => {});
  } catch (e: any) {
    if (/Failed to fetch|NetworkError|Load failed/.test(e.message)) set({ conn: 'closed' });
    else if (!state.rooms[id]) { toast(e.message, 'bad'); go({ name: 'hall' }); }
  }
}

function loop() {
  const r = state.route;
  const go2 = async () => { if (r.name === 'room') await syncRoom(r.id); };
  go2().finally(() => {
    const active = state.route.name === 'room' && state.rooms[(state.route as any).id]?.room?.status;
    const hidden = document.visibilityState === 'hidden';
    pollTimer = window.setTimeout(loop, hidden ? 4000 : active === 'running' || active === 'lobby' ? 900 : 3000);
  });
}
function lobbyLoop() {
  const run = async () => {
    if (state.route.name === 'hall' || state.route.name === 'room') {
      try {
        const m = await api('/api/lobby');
        set({ lobby: m.rooms, myRooms: m.myRooms, inQueue: m.inQueue, queues: m.queues } as any);
        if (m.matched) { toast('A ranked table is ready — entering the chamber.', 'gold'); cue('announce'); go({ name: 'room', id: m.matched }); }
      } catch { /* transient */ }
    }
  };
  run().finally(() => { lobbyTimer = window.setTimeout(lobbyLoop, state.route.name === 'hall' ? 3000 : 6000); });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && started) { clearTimeout(pollTimer); loop(); } });

/** Compatibility layer for the former socket messages. */
export function send(m: any) { request(m).catch((e) => toast(e.message, 'bad')); }
export async function request(m: any): Promise<any> {
  const id = m.room ?? m.roomId;
  switch (m.t) {
    case 'lobby.list': { const r = await api('/api/lobby'); set({ lobby: r.rooms, myRooms: r.myRooms } as any); return r; }
    case 'room.create': return api('/api/rooms', m.opts);
    case 'room.join': { const r = await api('/api/rooms/join', { code: m.code, roomId: m.roomId, password: m.password, spectate: m.spectate }); await syncRoom(r.room); return r; }
    case 'room.unwatch': return null;
    case 'room.leave': return api(`/api/rooms/${id}/leave`, {});
    case 'room.ready': { const r = await api(`/api/rooms/${id}/ready`, { ready: m.ready }); delete versions[id]; syncRoom(id); return r; }
    case 'room.config': { const r = await api(`/api/rooms/${id}/config`, m); delete versions[id]; syncRoom(id); return r; }
    case 'room.kick': { const r = await api(`/api/rooms/${id}/kick`, { user: m.user }); syncRoom(id); return r; }
    case 'room.start': { const r = await api(`/api/rooms/${id}/start`, {}); delete versions[id]; await syncRoom(id); return r; }
    case 'notes.save': return api(`/api/rooms/${id}/notes`, { notes: m.notes });
    case 'block': { const r = await api(`/api/rooms/${id}/block`, { pid: m.pid, on: m.on }); delete versions[id]; syncRoom(id); return r; }
    case 'report': return api(`/api/rooms/${id}/report`, { messageId: m.messageId, reason: m.reason });
    default: throw new Error('Unknown request');
  }
}

const nonce = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '');
/** Sends a match command; resolves on server acceptance, rejects with the server's rule message.
 *  The nonce makes retries safe: a repeated request is acknowledged but never applied twice. */
export async function cmd(room: string, c: Record<string, unknown>): Promise<void> {
  const n = nonce();
  let lastErr: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await api(`/api/rooms/${room}/cmd`, { nonce: n, cmd: c });
      if (r.sync) applySync(room, r.sync);
      return;
    } catch (e: any) {
      lastErr = e;
      if (!/busy|Failed to fetch|NetworkError|Load failed|Internal/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw lastErr;
}
/** Fire-and-report helper for UI handlers. */
export async function act(room: string, c: Record<string, unknown>, ok?: string) {
  try { await cmd(room, c); if (ok) toast(ok); return true; } catch (e: any) { toast(e.message, 'bad'); return false; }
}

/** Sound and toasts for meaningful transitions, derived from consecutive authorised views. */
function announce(a: MatchView, b: MatchView) {
  if (a.phase.key !== b.phase.key || a.phase.round !== b.phase.round) cue(b.phase.key === 'reveal' || b.phase.key === 'council' ? 'reveal' : 'phase');
  if (a.status === 'running' && b.status !== 'running') cue('end');
  const lastSeq = a.timeline.at(-1)?.seq ?? 0;
  for (const t of b.timeline.filter((x) => x.seq > lastSeq)) {
    if (t.kind === 'contract' && /now binding/.test(t.text)) { cue('contract'); toast(t.text, 'gold'); }
    else if (t.kind === 'contract' && /proposed by/.test(t.text) && b.me && !t.text.includes(`proposed by ${b.players.find((p) => p.id === b.me)?.name}`)) { cue('announce'); toast(t.text); }
    else if (t.kind === 'contract' && /DEFAULT/.test(t.text)) toast(t.text, 'bad');
    else if (t.kind === 'evidence' && b.me && Array.isArray(t.actors) && t.actors.slice(1).includes(b.me)) { cue('reveal'); toast(t.text, 'gold'); }
    else if (t.kind === 'promise' && b.me && !t.actors?.includes(b.me)) cue('announce');
  }
}
