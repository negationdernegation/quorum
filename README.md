# QUORUM — The Architecture of Deception

An online multiplayer platform for intellectual strategy games, in the tradition of *Liar Game*, *Usogui*, *One Outs* and *Kaiji*. Each game's rules fit in a few minutes. The depth comes from what players do to one another inside them: coalitions, binding contracts, informational asymmetries, credible commitments and reversals.

All competition is fictional. Resources are virtual and have no cash value. Nothing can be bought.

**Live:** https://quorum-sand.vercel.app

## What is here

* **An authoritative, stateless engine.** One deterministic reducer, server-enforced deadlines processed lazily (no timers), per-viewer projections (clients never receive hidden information), a command log with deterministic replay, and compare-and-set storage on PostgreSQL, Redis, Vercel Blob or local files. It runs as a single Vercel Function or as a Node process.
* **The strategic layer shared by every game.** Public, private, group and anonymous conversation; server-enforced multi-party **contracts** with escrow, conditions on verifiable facts, delayed transfers and bounded-liability defaults; unenforced **promises** and **claims**; **verified records** with provenance; **sealed commitments**; a personal **workspace**.
* **Ten games.** The Minority Paradox, the Sovereign Auction, the Blind Archive, the Empty Throne, the Double Ledger, the Mirror Protocol, the Last Reservation, the Sealed Verdict, the Impossible Partnership and the Final Axiom.
* **The Duel Wing.** The Mirror Protocol plus the Attrition Ledger, the Assertion and the Ultimatum Chamber, as single games or best-of-three/five/seven series. Each rematch alters the initial conditions and swaps the seats.
* **The Grand Circuit.** Several games in linked rooms, with circuit credits, privileges auctioned between stages, a cut after qualification, and contracts that follow players from stage to stage.
* **Ranked play.** Matchmaking queues, Glicko-2 ratings per game and overall, ranks from Initiate to Paradox, quarterly seasons, distinctions, and profiles.
* **The Game Architect.** Design a game in a declarative rule language, validate it (structure, termination, conservation, visibility, impossible victory), simulate it, version it, publish it to the Community Chambers, and let others play, copy and rate it.
* **Post-match analysis.** Replays from your own or an omniscient perspective, score trajectories and turning points.

Read in this order: [`docs/RULEBOOK.md`](docs/RULEBOOK.md) · [`docs/BALANCE.md`](docs/BALANCE.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DEPLOY.md`](docs/DEPLOY.md) · [`docs/TESTING.md`](docs/TESTING.md) · [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md)

| | |
|---|---|
| ![Hall](docs/screens/hall.jpg) | ![Game Architect](docs/screens/architect.jpg) |
| ![Empty Throne](docs/screens/throne.jpg) | ![Sealed Verdict](docs/screens/verdict.jpg) |
| ![Grand Circuit](docs/screens/circuit.jpg) | ![A community game](docs/screens/custom-game.jpg) |
| ![Sovereign Auction](docs/screens/auction.jpg) | ![Contract builder](docs/screens/contract-builder.jpg) |

## Run it

```bash
npm ci
npm run build && npm start            # → http://localhost:8080
```
Open the address in two or more browser windows (use a private window for the second guest), open a room in one, and join it with the code from the others. Or queue for a ranked table from both windows.

To deploy on Vercel, see [`docs/DEPLOY.md`](docs/DEPLOY.md): import the repository, connect a Neon Postgres (or Upstash Redis) store, deploy.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev:server` / `npm run dev:client` | Hot-reload development (client on :5173 proxies to :8080) |
| `npm run build` | Client → `dist/client`, server → `dist/server.js` |
| `npm run build:vercel` | Vercel Build Output → `.vercel/output` (client + one bundled function) |
| `node scripts/vercel-emulate.mjs 3000` | Serve `.vercel/output` locally with Vercel's routing |
| `npm test` | Engine, service, platform (series, ranking, circuit, Architect) and storage-driver tests |
| `node tests/browser/e2e.mjs` | Three Chrome sessions play a full match through the UI (`SERVER=vercel` to test the Vercel artefact) |
| `npx tsx sim/visual-capture.ts` | One browser plus bots through every new chamber; saves screenshots |
| `npm run sim` | Regenerates `docs/BALANCE.md` |
| `npm run typecheck` | Strict TypeScript across the whole project |

## Status

Every game, the Duel Wing, the Grand Circuit, ranked play and the Game Architect are built and pass their tests; see [`docs/TESTING.md`](docs/TESTING.md). What is partial is listed in [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md): notably, the Architect is a structured editor rather than a node graph, and there are no consolation brackets. **No human playtesting has taken place**, and the balance findings come from simulation only.
