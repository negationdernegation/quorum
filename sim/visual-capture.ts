// Dev tool: drives one real browser (the host) plus HTTP bot clients through several chambers
// and saves screenshots for visual review. Usage: npm run build && npx tsx sim/visual-capture.ts
setTimeout(() => { console.log('HARD TIMEOUT'); process.exit(2); }, 180000);
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { TC } from '../tests/client';
import { decide } from '../tests/helpers';
const pw: any = await import((process.env.PLAYWRIGHT_PATH ?? 'playwright') as any); const chromium = pw.chromium ?? pw.default.chromium;
const PORT = 8900 + Math.floor(Math.random() * 90); const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qv-'));
const server = spawn('node', ['dist/server.js'], { cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout!.on('data', (d: Buffer) => String(d).includes('listening') && r(0)));
const base = `http://127.0.0.1:${PORT}`; const out = process.env.SHOTS_DIR ?? 'test-results/screens';
fs.mkdirSync(out, { recursive: true });
const only = process.env.ONLY?.split(',');
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors: string[] = [];

async function enter(w = 1440, h = 900) {
  const p = await (await b.newContext({ viewport: { width: w, height: h } })).newPage();
  p.on('pageerror', (e: any) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  await p.goto(base + '/'); await p.getByLabel('The name others will know you by').fill('Ada'); await p.getByRole('button', { name: 'Enter', exact: true }).click();
  await p.getByText('Choose a chamber').waitFor();
  return p;
}
async function scene(wing: string | null, chamber: string, bots: number, opts: { button?: string; prep?: (p: any) => Promise<void> } = {}) {
  console.log('scene', chamber);
  const p = await enter();
  if (wing) await p.getByRole('button', { name: wing }).click();
  await p.locator('.chamber', { hasText: chamber }).getByRole('button', { name: opts.button ?? 'Open a room' }).click();
  await opts.prep?.(p);
  await p.getByRole('button', { name: 'Open the room' }).click();
  const code = (await p.locator('.code-big').textContent()).trim();
  const cs = await Promise.all(['Brahe', 'Cato', 'Dido', 'Euler', 'Fermi'].slice(0, bots).map((n) => new TC(base, n).guest()));
  let room = '';
  for (const c of cs) { const r = await c.http('/api/rooms/join', { code }); room = r.room; await c.http(`/api/rooms/${room}/ready`, { ready: true }); }
  await p.locator('.badge', { hasText: /^ready$/ }).nth(bots).waitFor();
  await p.getByRole('button', { name: 'Begin the match' }).click();
  await p.locator('.match-h .phase-label').waitFor();
  for (const c of cs) await c.sync(room);
  return { p, cs, room };
}
/** Let the bots play their QA moves (and press ready) until the host page shows `label`. */
async function botsUntil(p: any, cs: TC[], room: string, label: RegExp, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    if (await p.locator('.match-h .phase-label', { hasText: label }).count()) return;
    for (const c of cs) { await c.sync(room); for (const a of decide(c.view(room))) await c.tryCmd(room, a); }
    const rb = p.getByRole('button', { name: /^Ready/ });
    if (await rb.count()) await rb.first().click({ timeout: 1000 }).catch(() => {});
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + label);
    await p.waitForTimeout(300);
  }
}
const run = (k: string) => !only || only.includes(k);

if (run('hall')) {
  const p = await enter();
  await p.screenshot({ path: `${out}/01-hall.png` });
  await p.getByRole('button', { name: 'The Duel Wing' }).click(); await p.waitForTimeout(150); await p.screenshot({ path: `${out}/02-hall-duels.png` });
  await p.getByRole('button', { name: 'Community Chambers' }).click(); await p.locator('.roomrow', { hasText: 'Proposal Market' }).waitFor(); await p.screenshot({ path: `${out}/03-hall-community.png` });
  await p.getByRole('button', { name: 'Architect', exact: true }).first().click(); await p.getByText('Design a chamber').waitFor();
  await p.locator('select[aria-label="Start from"]').selectOption('proposalMarket'); await p.waitForTimeout(150);
  await p.getByRole('button', { name: 'Validate and simulate' }).click(); await p.getByText(/random-play matches completed/).waitFor();
  await p.screenshot({ path: `${out}/04-architect.png`, fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(200); await p.screenshot({ path: `${out}/05-architect-mobile.png` });
  await p.context().close();
}
if (run('throne')) {
  const { p, cs, room } = await scene(null, 'The Empty Throne', 5);
  await botsUntil(p, cs, room, /Tabling/); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/20-throne-proposal.png` });
  await botsUntil(p, cs, room, /Secret ballot/); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/21-throne-ballot.png` });
  await p.context().close();
}
if (run('verdict')) {
  const { p, cs, room } = await scene(null, 'The Sealed Verdict', 4);
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/22-verdict.png` });
  await p.context().close();
}
if (run('ledger')) {
  const { p, cs, room } = await scene(null, 'The Double Ledger', 3);
  await botsUntil(p, cs, room, /Sealed decisions/); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/23-ledger.png` });
  await p.context().close();
}
if (run('reservation')) {
  const { p } = await scene(null, 'The Last Reservation', 4);
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/24-reservation.png` });
  await p.context().close();
}
if (run('partnership')) {
  const { p } = await scene(null, 'The Impossible Partnership', 3);
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/25-partnership.png` });
  await p.context().close();
}
if (run('axiom')) {
  const { p } = await scene(null, 'The Final Axiom', 2);
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/26-axiom.png` });
  await p.context().close();
}
if (run('duel')) {
  const { p, cs, room } = await scene('The Duel Wing', 'The Ultimatum Chamber', 1, { button: 'Issue a challenge', prep: async (p) => { await p.locator('.modal select').selectOption('3'); } });
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/27-duel-series.png` });
  await p.context().close();
}
if (run('circuit')) {
  const { p, cs, room } = await scene('The Grand Circuit', 'The Grand Circuit', 3, { button: 'Convene a circuit', prep: async (p) => { await p.locator('.modal select').selectOption('short'); } });
  await botsUntil(p, cs, room, /Stage|stage/); await p.waitForTimeout(800); await p.screenshot({ path: `${out}/28-circuit.png` });
  await p.context().close();
}
if (run('custom')) {
  console.log('scene custom');
  const p = await enter();
  await p.getByRole('button', { name: 'Community Chambers' }).click();
  await p.locator('.roomrow', { hasText: 'Two Thirds' }).getByRole('button', { name: 'Open a room' }).click();
  await p.getByRole('button', { name: 'Open the room' }).click();
  const code = (await p.locator('.code-big').textContent()).trim();
  const cs = await Promise.all(['Brahe', 'Cato'].map((n) => new TC(base, n).guest()));
  let room = '';
  for (const c of cs) { const r = await c.http('/api/rooms/join', { code }); room = r.room; await c.http(`/api/rooms/${room}/ready`, { ready: true }); }
  await p.locator('.badge', { hasText: /^ready$/ }).nth(2).waitFor();
  await p.getByRole('button', { name: 'Begin the match' }).click();
  await p.locator('.match-h .phase-label').waitFor();
  await p.waitForTimeout(300); await p.screenshot({ path: `${out}/29-custom-submit.png` });
  await p.locator('input[type=number]').first().fill('22'); await p.getByRole('button', { name: 'Submit and lock' }).click();
  await botsUntil(p, cs, room, /Results/); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/30-custom-results.png` });
  await p.context().close();
}
if (run('leaders')) {
  const p = await enter();
  await p.getByRole('button', { name: 'Standings' }).click(); await p.getByText('Leaderboards').waitFor(); await p.screenshot({ path: `${out}/31-leaders.png` });
  await p.locator('.topbar a').first().click(); await p.getByText('Distinctions').waitFor(); await p.waitForTimeout(200); await p.screenshot({ path: `${out}/32-profile.png` });
  await p.context().close();
}
await b.close(); server.kill();
console.log(errors.length ? `done with ${errors.length} page errors` : 'done, no page errors');
process.exit(errors.length ? 1 : 0);
