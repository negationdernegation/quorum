// Protocol client for integration tests: real HTTP against the real service, polling like the browser.
export class TC {
  token = ''; user: any; raw: string[] = []; views = new Map<string, any>(); rooms = new Map<string, any>(); versions = new Map<string, string>(); notes = new Map<string, any>();
  constructor(public base: string, public name: string) {}
  async http(path: string, body?: unknown, method?: string) {
    const r = await fetch(this.base + path, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); this.raw.push(text);
    const j = text ? JSON.parse(text) : {};
    if (!r.ok) throw Object.assign(new Error(j.error ?? `HTTP ${r.status}`), { status: r.status });
    return j;
  }
  async guest() { const j = await this.http('/api/guest', { name: this.name }); this.token = j.token; this.user = j.user; return this; }
  private take(room: string, m: any) { if (!m || m.unchanged) return; this.versions.set(room, m.version); this.rooms.set(room, m.room); if (m.view) this.views.set(room, m.view); }
  async sync(room: string) { const v = this.versions.get(room); const m = await this.http(`/api/rooms/${room}/sync${v ? `?v=${encodeURIComponent(v)}` : ''}`); this.take(room, m); return m; }
  async cmd(room: string, cmd: any, nonce = `n${Date.now()}${Math.random().toString(36).slice(2)}`) { const r = await this.http(`/api/rooms/${room}/cmd`, { nonce, cmd }); this.take(room, r.sync); return r; }
  async tryCmd(room: string, cmd: any) { try { await this.cmd(room, cmd); return null; } catch (e: any) { return e.message as string; } }
  view(room: string) { return this.views.get(room); }
  async until(room: string, pred: (v: any) => boolean, ms = 30000) {
    const t0 = Date.now();
    for (;;) { await this.sync(room); const v = this.views.get(room); if (v && pred(v)) return v; if (Date.now() - t0 > ms) throw new Error(`${this.name}: timeout waiting`); await new Promise((r) => setTimeout(r, 60)); }
  }
}
