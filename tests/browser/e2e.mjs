// Multi-browser end-to-end test: three independent Chrome contexts play a full
// Minority Paradox match through the real UI against the real server.
// Usage: node tests/browser/e2e.mjs   (requires `npm run build` first)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const pw = await import(process.env.PLAYWRIGHT_PATH ?? 'playwright'); const chromium = pw.chromium ?? pw.default.chromium;

const PORT = 8800 + Math.floor(Math.random() * 100);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quorum-e2e-'));
const shots = process.env.SHOTS_DIR ?? path.join(process.cwd(), 'test-results/screens');
fs.mkdirSync(shots, { recursive: true });
// SERVER=vercel runs the exact Vercel artefact (.vercel/output) through scripts/vercel-emulate.mjs.
const entry = process.env.SERVER === 'vercel' ? ['scripts/vercel-emulate.mjs', String(PORT)] : ['dist/server.js'];
const server = spawn('node', entry, { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => server.stdout.on('data', (d) => String(d).includes('listening') && r()));
const URL = `http://127.0.0.1:${PORT}/`;
const log = (...a) => console.log('[e2e]', ...a);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); log(ok ? 'PASS' : 'FAIL', name, extra); };

try {
  const names = ['Ada', 'Brahe', 'Cato'];
  const ctxs = await Promise.all(names.map((n, i) => browser.newContext({ viewport: i === 2 ? { width: 390, height: 844 } : { width: 1440, height: 900 } })));
  const pages = await Promise.all(ctxs.map((c) => c.newPage()));
  const errors = [];
  pages.forEach((p, i) => p.on('pageerror', (e) => errors.push(`${names[i]}: ${e.message}`)));
  for (const [i, p] of pages.entries()) {
    await p.goto(URL);
    await p.getByLabel('The name others will know you by').fill(names[i]);
    await p.getByRole('button', { name: 'Enter', exact: true }).click();
    await p.getByText('Choose a chamber').waitFor();
  }
  await pages[0].screenshot({ path: `${shots}/01-hall.png` });
  check('three guests reach the Hall', true);

  const host = pages[0];
  await host.locator('.chamber', { hasText: 'The Minority Paradox' }).getByRole('button', { name: 'Open a room' }).click();
  await host.getByRole('button', { name: 'Open the room' }).click();
  const code = (await host.locator('.code-big').textContent()).trim();
  check('host opens a room with a 6-character code', /^[A-Z0-9]{6}$/.test(code), code);
  for (const p of pages.slice(1)) {
    await p.getByLabel('Room code').fill(code);
    await p.getByRole('button', { name: 'Join', exact: true }).click();
    await p.getByRole('button', { name: 'I am ready' }).click();
  }
  await host.locator('.badge', { hasText: /^ready$/ }).nth(2).waitFor();
  await host.screenshot({ path: `${shots}/02-room-lobby.png` });
  await host.getByRole('button', { name: 'Begin the match' }).click();
  for (const p of pages) await p.locator('.match-h .phase-label').waitFor();
  check('all three enter the match', true);
  await host.screenshot({ path: `${shots}/03-match-negotiation.png` });

  // Conversation: public message visible to others.
  await host.getByPlaceholder('Message').fill('Coalition of two on B, anyone?');
  await host.getByRole('button', { name: 'Send' }).click();
  await pages[1].getByText('Coalition of two on B, anyone?').waitFor();
  check('public message delivered to another browser', true);

  // Contract: host drafts a Payment to Brahe; Brahe signs; it becomes binding.
  await host.getByRole('tab', { name: /Contracts/ }).click();
  await host.getByRole('button', { name: 'Draft a contract' }).click();
  await host.getByRole('button', { name: 'Payment', exact: true }).click();
  await host.screenshot({ path: `${shots}/04-contract-builder.png` });
  await host.getByRole('button', { name: 'Propose & sign' }).click();
  await pages[1].getByRole('tab', { name: /Contracts/ }).click();
  await pages[1].getByRole('button', { name: /^Sign/ }).first().click();
  await pages[1].locator('.k .badge', { hasText: 'completed' }).first().waitFor();
  check('contract proposed in one browser, signed in another, executed by the server', true);

  // Refresh resilience: Cato (mobile) reloads mid-match and returns to the same match.
  const roundBefore = await pages[2].locator('.match-h .phase-label').textContent();
  await pages[2].reload();
  await pages[2].locator('.match-h .phase-label').waitFor();
  check('reload restores the match', (await pages[2].locator('.match-h .phase-label').textContent()) === roundBefore, roundBefore);
  await pages[2].screenshot({ path: `${shots}/05-mobile-board.png` });

  // Play every round through the UI.
  const sides = ['A', 'A', 'B'];
  for (let r = 1; r <= 8; r++) {
    for (const p of pages) { const b = p.getByRole('button', { name: /^Ready/ }); if (await b.isVisible().catch(() => false) && !(await b.textContent()).includes('✓')) await b.click(); }
    for (const p of pages) await p.locator('.phase-label', { hasText: 'Decision' }).waitFor({ timeout: 20000 });
    if (r === 1) await pages[1].screenshot({ path: `${shots}/06-decision.png` });
    for (const [i, p] of pages.entries()) {
      await p.locator('.half', { hasText: (r + i) % 3 === 0 ? 'B' : sides[i] }).first().click();
      await p.getByRole('button', { name: 'Lock decision' }).click();
    }
    for (const p of pages) await p.locator('.phase-label', { hasText: /Revelation|concluded/ }).waitFor({ timeout: 20000 });
    if (r === 1) await host.screenshot({ path: `${shots}/07-revelation.png` });
    if (r === 8) break;
    for (const p of pages) { const b = p.getByRole('button', { name: /^Ready/ }); if (await b.isVisible().catch(() => false)) await b.click(); }
    for (const p of pages) await p.locator('.phase-label', { hasText: `Round ${r + 1}` }).waitFor({ timeout: 25000 });
  }
  for (const p of pages) await p.getByText('Open full analysis & replay').waitFor({ timeout: 30000 });
  await host.screenshot({ path: `${shots}/08-results.png` });
  check('eight rounds played through the UI to a final result', true);

  await host.getByRole('button', { name: 'Open full analysis & replay' }).click();
  await host.getByText('Reconstructing').waitFor({ state: 'detached', timeout: 20000 });
  await host.getByText('Score trajectory').waitFor();
  await host.screenshot({ path: `${shots}/09-replay.png`, fullPage: true });
  check('replay & analysis view renders', true);
  check('no uncaught page errors', errors.length === 0, errors.join(' | '));
} catch (e) {
  check('unexpected failure', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  server.kill();
  const failed = results.filter((r) => !r.ok);
  log(`${results.length - failed.length}/${results.length} checks passed`);
  fs.writeFileSync(path.join(path.dirname(shots), 'browser-e2e.json'), JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
}
