# Known limitations and remaining priorities

This document separates what exists and works from what the specification asks for but is missing or only partly built. Nothing listed as missing is presented in the interface as if it exists.

## What is built and verified

* **Phase I — Foundation.** Authoritative stateless service; one deterministic reducer; seeded randomness inside the state; command log with full replay; rooms with codes, links, passwords, public or private listing, ready checks, host configuration and kick; guest and password accounts; restore after refresh; spectators who see only public information; server-enforced deadlines; abandonment of empty matches.
* **Phase II — Strategic infrastructure.** Contracts with escrow, multi-party signatures, conditional and delayed clauses, record delivery, expiry, bounded-liability defaults and refusal of impossible escrow obligations. Unenforced promises and claims, visibly distinct. Verified records with provenance. Sealed commitments. The strategic workspace (conversation, contract builder and manager, records archive, timeline, relationship board, notebook, calculator).
* **Phase III — Games.** All ten: the Minority Paradox, the Sovereign Auction, the Blind Archive, the Empty Throne, the Double Ledger, the Mirror Protocol, the Last Reservation, the Sealed Verdict, the Impossible Partnership and the Final Axiom. Simulation-tested, not human-tested.
* **Phase IV — Competition.** Three dedicated duel formats beside the Mirror Protocol, best-of-three/five/seven series with altered rematches, the Grand Circuit (three formats, privileges, cut, cross-stage contracts), ranked queues, Glicko-2 ratings on per-game and combined boards, eight ranks, quarterly seasons, nine distinctions, profiles with sigil, accent and privacy, history and replays.
* **Phase V — The Game Architect.** A declarative rule language, a structured editor with a text view, live static validation, server-side simulation, plain-language rules, versions, publishing, inspection, copying, ratings and Community Chambers.

## Missing or partial

| Specification item | Status |
|---|---|
| Game Architect as a **visual node editor** | Partial. The editor is a structured form (sections for resources, grants, submissions, definitions, payouts and victory) plus a JSON view, not a node graph. The rule language covers simultaneous-submission games with pots, grants and payouts; it cannot express sequential turns, auctions with multiple lots, hidden roles or custom phases. |
| Grand Circuit **consolation matches** | Not built. Eliminated players keep their contracts and can watch, but no side bracket exists. |
| Ranked **Grand Circuit** | Not built. Circuits are unranked; their stages are not rated individually. |
| 3D chamber environments; licensed soundscapes | Not built. Chambers are CSS and SVG compositions with short synthesised audio cues. |
| Password reset, email verification, age-appropriate settings | Not built. There is no age gating. Safety means contact-detail masking (including in custom game text), mute, reports, and keeping negotiation inside the game. There is no moderation dashboard; reports are stored under `reports/` keys. |
| Moderation of community designs | Not built beyond masking. A published design cannot be reported or taken down from the interface. |
| Data-retention policy | Not implemented. See DEPLOY.md → Data retention. |
| Regional infrastructure | One region, wherever the function and the database run. |

## Technical limitations

* **Polling, not push.** Clients poll about once a second. Each poll costs one store read and one function invocation, so cost and quota grow with the number of connected players, not with activity. On a Vercel Hobby plan, function invocations, active CPU and the store's allowance bound how many matches a month are possible; on Vercel Blob that bound is a handful of matches, which is why Blob is documented as a stopgap.
* **Rate limits are per instance.** The token buckets live in memory, so on Vercel each function instance has its own. They slow abuse but do not cap it globally; a store-backed limiter or the Vercel Firewall would.
* **Presence is approximate on serverless.** "Who is here" comes from the instance that served the poll; different instances can disagree for a few seconds.
* **Full projections, not diffs.** When a room changes, each poll returns the viewer's whole projection. Unchanged rooms return a tiny response.
* **Room records grow with the log.** Long matches reach tens to a few hundred kilobytes per read. Fine at this scale; a snapshot-and-truncate step would be needed for very long sessions.
* **Deep Archive generation** takes about 0.3–0.6 s of CPU at match start and on replay.
* **Browser coverage.** End-to-end tests ran in desktop Chrome and a Chrome mobile viewport. Not Safari, Firefox, real devices or throttled networks.
* **Accessibility.** Keyboard operation of core controls, ARIA labels, reduced motion and text alternatives for colour signals; no screen-reader audit or formal contrast measurement.
* **Contract facts referring to non-existent rounds or lots** are accepted and evaluate as unknown (false); the builder does not warn in advance.

## No human playtesting has occurred

Every balance claim comes from exhaustive search of small decision spaces and from simulated agents, and those agents do not negotiate, which is where these games are meant to be won. The open questions are listed at the end of `BALANCE.md`.

## Recommended next steps, in order

1. Deploy with a Postgres store and run human playtests of every chamber; replays already capture everything needed for analysis.
2. Act on the balance questions: the Auction decree, the Archive's redundancy, the Double Ledger's cost-5 handicap, the Empty Throne's amendment bar.
3. Report and takedown for community designs, then a moderation view for reports.
4. Server-sent events or a managed realtime channel to replace polling when the player count justifies it.
5. Extend the rule language toward sequential turns and hidden roles, then a node view over the same definitions.
6. Consolation brackets and ranked circuits.
