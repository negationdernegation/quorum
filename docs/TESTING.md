# Test results

These are results from the final run on 2026-12-18, against the code in this repository. Reproduce them with `npm test`, `node tests/browser/e2e.mjs` (add `SERVER=vercel` to test the Vercel artefact) and `npm run sim`.

## Summary

| Suite | What it exercises | Result |
|---|---|---|
| `tests/engine.test.ts` (20 tests) | Ledger, contracts, projections, the Archive generator, and full simulated matches of the original four games | **20 / 20 pass** |
| `tests/server.test.ts` (5 tests) | The real HTTP service with independent clients: concurrent rooms, isolation, refresh, abuse, restart, lazy deadlines | **5 / 5 pass** |
| `tests/platform.test.ts` (4 tests) | Best-of series, ranked matchmaking and Glicko-2, the Grand Circuit, the Game Architect end to end | **4 / 4 pass** |
| `tests/kv.test.ts` (3 tests) | Storage drivers against one conformance suite: files, Redis over the Upstash REST protocol, real PostgreSQL | **3 / 3 pass** |
| `tests/browser/e2e.mjs` (9 checks) | Three Chrome sessions (two desktop, one 390×844 mobile) play a full match through the UI | **9 / 9 pass**, on the Node server, on the bundled Vercel function with files, and on the bundled function with PostgreSQL |
| `sim/visual-capture.ts` | One real browser plus HTTP bots through every new chamber, the Duel Wing, a circuit, a community game, standings and profiles; saves screenshots | **no page errors** |
| `npm run typecheck` | Strict TypeScript across shared, server, client, tests and sim | **clean** |
| `npm run sim` | Exhaustive and Monte Carlo analysis of every chamber, written to `BALANCE.md` | completed |

## What specifically is verified

**Complete matches of all fourteen modules.** Every game runs to completion from its own rules: the original four across 6 seeds at two table sizes in `engine.test.ts`; the six newer chambers and three duels across 30 seeds at two table sizes in `npm run sim`, each replayed from its log and compared; the Grand Circuit through the HTTP service in `platform.test.ts`. The QA agents propose, sign and reject random contracts throughout.

**Private information isolation.** Projections never carry another player's undisclosed choice, private conversation, parties-only contract, sealed record body, private balance or the Archive solution. Over the network, every response each client received in a four-room concurrent run was scanned for unique secrets sent in private conversations and in parties-only contract titles; only the intended recipient ever received them, and Archive clue texts never reached a non-holder while the match was running.

**Concurrency and storage.** Twelve concurrent read-modify-write updates to one key lose nothing on every driver, including real PostgreSQL; stale versions and create-only writes are refused. This test found and fixed a real race in the file store, where two writes interleaving across an `await` could both succeed. A dropped idle Postgres connection no longer crashes the process (also found by these tests).

**Lazy deadlines.** With an injected clock and no timers at all, a phase whose deadline has passed is closed by the first read that touches the room, and the match then proceeds. Matches survive a full process restart.

**Series.** A best-of-three duel series creates each rematch automatically with the seats swapped and a different variant, replays drawn games, ends with a champion, and awards the Champion distinction.

**Ranked play.** Two players queuing for a duel are matched into a ranked room. On completion, both appear on the game's board and on the *All duels* board, with deviations reduced from 350; ranks are withheld until three games.

**Grand Circuit.** A short circuit with three players creates linked stage rooms, plays each stage as a real match, feeds every stage result back, and finishes with a champion. Every stage room links back to its circuit.

**Game Architect.** The three featured designs validate and pass simulation. Cyclic definitions, an unreachable victory threshold and an execution-budget overflow are each detected. Through the service: an invalid design is refused, a draft is invisible to other players, publishing lists it in the Community Chambers, a three-player match of it plays to a result, authors cannot rate their own design, other players can, and publishing awards the Architect distinction.

**Invalid and unauthorised actions.** Duplicate nonces are acknowledged as duplicates and not reapplied. Spectator actions, wrong passwords, malformed input, actions in the wrong phase and requests without a session are all refused without changing state. Contact details are masked on the server.

**The Vercel artefact.** `npm run build:vercel` produces the Build Output directory. `scripts/vercel-emulate.mjs` serves it with the same routes, and the browser test passes against the bundled function, both with the file store and with real PostgreSQL. In the Postgres run, `/api/health` reported `store: postgres`, rows were written to the `kv` table, and query strings survived the `/api/*` rewrite.

## Not verified

* **Two-player play on Vercel itself.** The production deployment (https://quorum-sand.vercel.app, built by Vercel from this repository) was checked on 2026-12-18 with one browser: the API, guest sign-in, room creation, lobby polling and a server-side Architect simulation (24/24 matches) all worked, with no runtime errors logged. A full two-player match has not yet been played there; the other deployment addresses are behind Vercel Authentication, so a second independent session was not available.
* **Vercel Blob under concurrent play, and a live Upstash Redis.** The Blob driver served the single-browser checks above, but not concurrent writers. The Redis driver was tested against a local double of the Upstash REST protocol, which runs the Lua compare-and-set as its JavaScript equivalent; the script itself has not been executed by Redis.
* **High-latency connections**, browsers other than Chrome, and real mobile devices.
* **Load** beyond the concurrency shown here (four simultaneous rooms with sixteen clients).
* **The Docker image.** No Docker daemon was available in the build environment.
* **Human playtesting has not taken place.**
