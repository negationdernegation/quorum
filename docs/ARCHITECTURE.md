# QUORUM — Architecture

## Stack and why

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript everywhere | The engine, the games and the Architect's rule compiler are shared by server, client and tests. The editor validates designs in the browser with the same code the server runs. |
| Server | A stateless HTTP service (`server/service.ts`) | The same service runs as one Node process (`server/index.ts`) or as a single Vercel Function (`server/vercel.ts`). No request depends on memory left by an earlier one. |
| Transport | JSON over HTTP; clients poll | Serverless platforms cannot hold WebSockets. A client polls its room about every 0.9 s (4 s when the tab is hidden) and sends the version it already has; unchanged rooms return almost nothing. |
| Client | React 19 + Vite | A thin view over server projections. Built-in games have bespoke boards; newer games describe their board as data (`ui()`), drawn by one generic renderer. |
| Storage | One versioned key–value interface with four drivers | PostgreSQL, Redis (Upstash REST), Vercel Blob or local files, chosen from the environment. Every write is compare-and-set. |
| Auth | Guest sessions, or username + scrypt password | Session tokens are 256-bit random values, stored only as SHA-256 hashes. |

## Layout

```
shared/engine/        types, ledger, contracts, core reducer, per-viewer projection
shared/games/         14 game modules, kit.ts (shared helpers), index.ts (registry)
shared/games/custom/  expr.ts (rule language: parser, bounded evaluator, static analysis),
                      compile.ts (Architect definitions → GameModule, validation, simulation, examples)
server/               service.ts (all routes and rules of the platform), kv.ts (storage drivers, Store),
                      ratings.ts (Glicko-2, seasons, ranks), http.ts, index.ts (Node server), vercel.ts
client/src/           net.ts (HTTP + polling store), App, components/ (Hall, match shell, workspace,
                      Architect, standings, profiles, replay), games/ (boards; Generic.tsx renders ui())
scripts/              vercel-build.mjs (Build Output API), vercel-emulate.mjs (local Vercel router)
sim/                  harness (QA agents), run.ts (balance report), visual-capture.ts
tests/                engine, server, platform, storage drivers, browser e2e
```

## The authoritative model

```
client ──POST /api/rooms/:id/cmd {cmd, nonce}──▶ service.command
                                                   │ session → member → pid; spectators refused
                                                   │ rate limit; contact masking; nonce window
                                                   ▼
            Store.mutate(rooms/<id>, rec ⇒ {            ← compare-and-set, retried on conflict
               advance(rec)                              ← apply any deadline that has passed (tick)
               draft = clone(rec.state); applyCommand(draft, {…cmd, by: pid, at: now})  ← may throw RuleError
               rec.state = draft; rec.log.push(cmd)
            })
                                                   ▼
            afterChange: lobby index, finalisation (history, ratings, achievements, series, circuit)

client ──GET /api/rooms/:id/sync?v=<version>──▶ read (≤ 600 ms cache), advance if a deadline passed,
                                                project(state, viewer) only if the version changed
```

* **One reducer.** `applyCommand` is the only state transition. Time comes from `cmd.at`, which the server sets; randomness comes from the seeded `sfc32` generator stored inside the state. Replaying the log reproduces the match exactly, and the tests assert this for every game across many seeds.
* **Commit only on success.** A command is applied to a clone inside a compare-and-set. A rejected command never changes state and is never logged. If two requests race, one write wins and the other is retried against the new version, so a decision can never be lost or applied twice.
* **Lazy deadlines, no timers.** Phases and contract offers carry absolute deadlines. There are no background timers (a serverless platform has none to offer): the first request to touch a room after a deadline applies the `tick`. Every client polls, so a deadline is processed within about a second of passing, even when nobody acts. No client clock is trusted.
* **Hidden information.** `project()` is the only way state leaves the server. It removes other players' undisclosed choices, bids, votes, private balances, private conversations, parties-only contracts, sealed record bodies and unrevealed commitments, and masks authors on the anonymous channel. Nothing is hidden with CSS. The board schema of a game is computed per viewer on the server too.
* **Post-match disclosure.** When a match ends, the game's `view(…, reveal = true)` decides what becomes visible to everyone. Private conversations are never disclosed.

## Engine primitives (shared by all games)

* **Ledger.** Integer balances per account (`p:<pid>`, `c:<contract>` for escrow, `x:*` for game accounts such as pots). Supply is tracked per resource, and the invariant *Σ accounts = supply* is checked after every transition in tests and simulations. Balances can never go negative.
* **Contracts.** Parties, deposits locked at signature, clauses fired on activation or at a future game event, conditions over registered facts, `then`/`else` effects (transfers of any transferable resource, record delivery). A proposal is refused if escrow could ever be asked for more than it will hold. Payments from a party's own balance are best-effort and record defaults.
* **Facts and events.** Each game registers typed facts (`choice(player, round)`, `stageRank(player, stage)`, …) and an event catalogue, which contracts reference by name.
* **Evidence, conversation, commitments.** Verified records with provenance; public, private, group and anonymous channels; claims and promises as distinct message kinds; sealed commitments whose digest is checked in the browser.

A game is a `GameModule` (`shared/engine/types.ts`): resources, setup, phase transitions, actions, projection, facts, events, scoring and highlights. Optional hooks: `ui()` returns its board as data; `qa()` supplies moves for test agents; `serverAction` handles commands only the platform may send (used by the Grand Circuit); `duel` and `ideal` inform matchmaking.

## The platform layer (`server/service.ts`)

**Records.** Each room is one record holding its metadata, the current state snapshot, the full command log, per-user nonce windows and mute lists. The snapshot saves replaying on every request; the log remains authoritative for replays and audits. Other keys: `users/<id>`, `sessions/<sha256>`, `usernames/<name>`, `codes/<CODE>`, `notes/<room>/<user>`, `index/lobby`, `queue/<game>`, `ratings/<user>`, `index/leaders/<board>`, `series/<id>`, `custom/<id>`, `index/custom`, `reports/<ts>`.

**Finalisation** runs once per finished match, guarded by a claim flag written inside the compare-and-set. It appends to each player's history, awards distinctions, updates ratings if the room was ranked, advances a series, or feeds a stage result back to its circuit.

**Ratings.** Glicko-2 per game, plus *duel* and *group* boards. A multiplayer result becomes pairwise outcomes weighted 1/(N−1). A new season re-inflates the deviation to at least 200. Ranks are assigned on the conservative rating r − 2·RD, after at least three games.

**Matchmaking.** `queue/<game>` holds waiting players with their ratings. Matching runs when someone joins and whenever a queued player polls the lobby. A full table starts at once; a smaller one (at least the minimum) once the longest waiter has waited 45 s. When there is a choice of players, the group with the narrowest rating spread that contains the longest waiter is seated.

**Series.** A best-of room carries a series id. On finalisation the series records the winner, and the next game is created automatically with the seats swapped and `config.variant` incremented. Each duel uses the variant to change its initial conditions.

**The Grand Circuit** is itself a game module whose stages are real matches. When the circuit reaches a stage, it sets `stageRequest`; the service creates the linked stage room with the same players (seat ids mapped), passes privileges as `config.startAdjust` and `config.insight`, and when the stage finishes, it sends the ranking back as a server-only `stageResult` command. Contracts in the circuit room can therefore reference stage outcomes and survive from stage to stage.

**The Game Architect.** A design is JSON (`CustomDef`). `validateDef` checks it and `compileCustom` turns it into an ordinary `GameModule`, so custom games get contracts, conversation, records, replays and the same projection rules. The rule language (`expr.ts`) has no loops, no recursion and no assignment; each evaluation runs under a 20,000-step budget; definitions may only reference earlier ones. Rooms reference a design as `custom:<id>@<version>` and always run that exact version.

## Storage drivers (`server/kv.ts`)

| Driver | Selected when | Compare-and-set |
|---|---|---|
| `PgKV` | `DATABASE_URL` or `POSTGRES_URL` | `UPDATE … WHERE version = $n` / `INSERT … ON CONFLICT DO NOTHING` |
| `RedisKV` | `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or the `UPSTASH_REDIS_REST_*` pair) | one Lua script per write (`CAS_SCRIPT`), atomic on the server |
| `BlobKV` | `BLOB_READ_WRITE_TOKEN` | conditional `put` with `ifMatch` (ETag) / `allowOverwrite: false` |
| `FileKV` | otherwise (`DATA_DIR`, default `data/`) | synchronous check-and-write inside one process |

`Store` adds a short per-instance read cache (used only for polling reads; every mutation reads fresh) and `mutate(key, fn)` with retries on conflict. Values above 96 KB are gzipped in Redis and always gzipped in Blob.

## Security and integrity

* Every action is validated on the server; clients send intents, never results.
* Nonces: a replayed nonce (window of 200 per user per room) is acknowledged as a duplicate and not applied again.
* Rate limits: POSTs are limited per session (10/s, burst 60); sign-up, login and guest creation per IP (3/s, burst 40). Bodies are capped at 128 KB. On a serverless platform the buckets are per function instance, so they are a brake, not a guarantee (see LIMITATIONS).
* Security headers on every response: CSP (`connect-src 'self'`), nosniff, frame denial, no-referrer.
* Moderation: per-player mute (applied in the projection), message reports (stored with a snapshot of the message), and masking of contact details and links in all player-written text, including custom game titles.
* Passwords use scrypt with timing-safe comparison; unknown-user logins still pay a dummy hash.

## Scaling

Every request is independent, and correctness rests only on the store's compare-and-set, so any number of instances can run at once: Vercel scales the function on demand, and several Node processes behind a load balancer need nothing extra. Contention is per room, which is the natural unit. The limits are the store's request budget and latency (each poll is one read, each command one read and one write) and the size of a room record, which grows with its log; long matches are tens to a few hundred kilobytes.
