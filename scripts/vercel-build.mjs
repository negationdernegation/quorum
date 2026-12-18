// Builds QUORUM for Vercel using the Build Output API (https://vercel.com/docs/build-output-api):
//   .vercel/output/static/                    the client (Vite build)
//   .vercel/output/functions/api/index.func/  one bundled Node function serving every /api/* route
//   .vercel/output/config.json                routes and security headers
// The function is bundled with esbuild into a single ES module, so nothing depends on how a
// platform resolves TypeScript or extensionless imports at runtime.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { build } from 'esbuild';

const out = '.vercel/output';
fs.rmSync(out, { recursive: true, force: true });
execSync('npm run build:client', { stdio: 'inherit' });
fs.cpSync('dist/client', `${out}/static`, { recursive: true });

const fn = `${out}/functions/api/index.func`;
await build({
  entryPoints: ['server/vercel.ts'], outfile: `${fn}/index.mjs`,
  bundle: true, platform: 'node', target: 'node22', format: 'esm', minify: true, legalComments: 'none',
  external: ['pg-native'], // optional native addon of `pg`; never loaded
  banner: { js: "import { createRequire as __qcr } from 'node:module'; const require = __qcr(import.meta.url);" },
  logLevel: 'info',
});
fs.writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'module' }));
fs.writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 30 }, null, 2));

const csp = "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'";
const security = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': csp };
fs.writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/(.*)$', headers: security, continue: true },
    { src: '^/api/(.*)$', dest: '/api/index?__path=$1' },
    { handle: 'filesystem' },
    { src: '^/(.*)$', dest: '/index.html' },
  ],
}, null, 2));
const kb = (f) => Math.round(fs.statSync(f).size / 1024);
console.log(`\nBuild Output ready: function ${kb(`${fn}/index.mjs`)} KB, static ${fs.readdirSync(`${out}/static/assets`).length} assets.`);
