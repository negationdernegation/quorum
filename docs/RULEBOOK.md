# QUORUM — Rulebook

All competition is fictional. Every resource is a virtual game resource with no cash value, nothing can be bought, and nothing leaves the match.

## The shared toolkit (every game)

**Conversation.** Every match has a public Assembly channel, private two-person conversations, groups you can create and invite people to, and (in the Minority Paradox) an Anonymous Bulletin. A phase may close some channels, and the interface tells you when one is closed. Contact details and links are removed from everything you type: negotiation stays inside the game.

**Three kinds of statement.** They look different on screen because they mean different things:

| Kind | What it is | Enforced? |
|---|---|---|
| Message | Anything you say. | No |
| Claim (blue) | A factual statement you are making without backing it with a record. | No — a claim is only your word |
| Promise (gold, dashed) | A public commitment addressed to named players. | **No.** Marked “Unenforced promise — not a contract.” |

**Verified records.** Some information is issued by the system as an authentic record, such as an Archive clue or a sector fundamental. A record cannot be forged. You may disclose it to one player, several, or everyone. Disclosure is irreversible, and every record keeps its provenance (who passed it to whom). In some games the **catalog** is public: everyone can see what *kind* of record each player holds, but not what it says.

**Contracts.** A contract is executed by the server exactly as written.
- **Parties** are everyone who must sign. Proposing a contract signs it for you.
- **Deposits** are locked in the contract's escrow the moment each party signs, so a signature costs something. Withdrawing your signature before everyone has signed returns your deposit. If the contract is rejected, withdrawn, or not fully signed before its deadline, every deposit is returned.
- **Clauses** fire when everyone has signed, or at a named future game event (such as “end of round 3” or “lot 5 settles”). A clause may carry conditions on objectively verifiable facts (“Ada's choice in round 3 is A”, “the winner of lot 5 is Brahe”, “Cato's balance ≥ 30”), combined with *all* or *any*, and an *otherwise* branch.
- **Effects** transfer any transferable resource (credits, or asset shares in the Auction), or deliver a verified record.
- **Guarantees.** A payment from escrow is guaranteed: the server refuses any contract whose escrow could ever be asked for more than it will hold. A payment from a party's own balance is *not* guaranteed. When it falls due, it is paid up to that party's balance, and any shortfall is recorded as a **default** that everyone who can see the contract can see. Balances never go negative.
- **Visibility.** A contract is either public, or visible to its parties only. Transfers of public resources still show up in public balances.
- **Remainders.** Escrow that is never spent goes back to its depositors in proportion to what they put in, unless the contract names a recipient.
- At the end of the match, any clause still pending lapses, any unsigned offer is voided, and all remaining escrow is released before scores are counted.

**Sealed commitments.** Seal a statement now and reveal it later. Everyone sees *that* you committed and *when*. When you reveal it, every browser checks the text against the digest published at sealing time.

**Readiness.** In phases that allow it, the phase ends early once every active participant has marked **Ready**. A decision phase also ends early once every decision is **locked**. A choice you have not locked can be changed until the deadline; a locked choice cannot.

**Leaving.** You can forfeit at any time. Your pending decisions then resolve by default (usually as an abstention), and you cannot be removed from the match by anyone else.

---

## I. The Minority Paradox · 3–20 players · 15–35 min

**Each round.** Everyone pays the round's stake into the pot, then secretly chooses **A**, **B**, or **abstain**. The side with fewer choosers splits the pot equally. Integer remainders roll over to the next round. If the sides tie, or one side is empty, nobody wins and the whole pot rolls over (on the final round it is lost). An abstainer pays the stake and counts for neither side. If you make no choice in time, you abstain.

**Round modifiers** (the full schedule is public from the first round):

| Modifier | Effect |
|---|---|
| Standard | The minority splits the pot. |
| Lean Harvest | No stakes this round; the Treasury doubles its bonus. |
| Heavy Stakes | Stakes are tripled. (Always the final round.) |
| Solitude Premium | If the minority has at most ⌊N/5⌋ players (at least 1), the Treasury doubles the pot. |
| Concord | If the sides differ by exactly one, every participant shares the pot equally instead. |
| Margin Dividend | The Treasury bonus equals the margin between the sides × ⌈N/4⌉. |

The Treasury adds a bonus of N credits in standard rounds (2N in Lean).

**Revelation.** Every individual choice is published after each round. Contracts can therefore depend on them: *choice(player, round)*, *won(player, round)*, *sideCount(side, round)*, *minoritySide(round)*, *payout(player, round)*.

**Winning.** Everyone starts with 20 credits. The **qualification line** Q is the guaranteed money supply divided by 0.6N, so at most about 60% of the table could qualify even if the money were spread perfectly. Players at or above Q qualify and rank above everyone else, ordered by credits. If nobody qualifies, the highest balance wins.

**Why it is hard.** Any split that puts the largest possible minority on one side is stable, so the question is *who* gets to be in the minority. A coalition that recruits too many members turns itself into the majority. Votes can be bought and sold through contracts that depend on choices. A player with no credits still has a vote that can swing a round.

---

## II. The Sovereign Auction · 3–12 players · 20–40 min

**Assets.** There are N + 5 lots (between 8 and 14), one asset per lot. Every asset belongs to one of four sectors — Exchange ◇, Archive ▢, Forum △, Foundry ○ — and has a base value, 10 shares, and one property:

| Property | Effect |
|---|---|
| Yield k | After every lot, pays k credits to its shareholders in proportion to their shares. |
| Seat k | k council votes, split by shares. |
| Lens | The winning bidder privately receives one sector fundamental they did not know. |
| Guild | +8 base value to every other owned asset in its sector. |
| Toll | Receives 15% of every later winning bid in its sector. |
| Mandate | Its largest shareholder may set the next lot's auction format during negotiation. |
| (none) | Only base value — and a high one. |

**Each lot.** Negotiation comes first, then the auction. The format is announced in advance:
- **Open ascending:** bids go up in steps of at least 5%. The high bid is held from the bidder's credits and released if someone outbids them. A bid in the last 10 seconds extends the clock. Once every player has marked done, the lot closes early, and any new bid reopens it.
- **Sealed first-price:** the highest bid wins and pays its own amount.
- **Sealed second-price:** the highest bid wins and pays the second-highest bid (minimum 1).
- A sealed bid is capped at your credits when you submit it. If at the close it exceeds what you hold, it is void, you are fined 10% of it, and the next valid bid wins.
- Prices go to the Treasury and are destroyed, except for the toll share. If nobody makes a valid bid, the asset is retired.

**Information.** Each sector has a hidden **fundamental** multiplier: ×0.5, ×1, ×1.5 and ×2 are dealt among the four sectors. Every player starts with a verified record of one sector's fundamental. The public catalog shows who holds which sector's record, but not its value.

**Councils.** Council I sits after about 45% of the lots and grants one sector a **yield charter**: its yields are doubled for the rest of the match. Council II sits after the final lot and decrees one sector **elevated (×2)** and another **diminished (×½)**. Each seat holder casts their whole weight in secret, and the plurality wins. A tie means no effect.

**Score.** Your score is your credits plus, for each asset, ⌊(base + guild bonuses) × fundamental × decree × your shares ÷ 10⌋. Highest score wins. True scores are hidden until the end; everyone can see public *book* wealth, which ignores the hidden multipliers.

**Contracts here** can transfer shares, finance a bid (“I pay you 20 now; if you win lot 5 you give me 4 shares, otherwise you repay 20”), buy votes (conditional on *charterVote*, *elevateVote* or *diminishVote*), or sell fundamental records.

---

## III. The Blind Archive · 3–10 players · 20–35 min

**The puzzle.** Four scholars (five in Deep mode) each have exactly one wing, one manuscript and one century. The system generates the grid at random and proves that the full set of clues has exactly one solution.

**Your hand.** You receive a few authentic clue records. Some clues are dealt to two players on purpose. No hand can answer more than about one question on its own. The public catalog shows which categories each clue concerns (“Concerns: Manuscript · Century”) and who holds it.

**Phases.** *Study* (no conversation) → *Archive open* (everything allowed) → *Last call* → sealed.

**Questions.** There are six by default, for example “Which manuscript does the scholar of the 13th century keep?” You may answer each question once, at any time while the Archive is open, and the answer is irreversible. Everyone sees *that* you answered and in what order, but not *what* you answered.

**Scoring.** Correct answers score by arrival order among correct answers: 10, 7, 5, 4, 3, 2. A wrong answer costs 5. Two questions are privately **commissioned** to you, and their positive points are doubled. Your 20 credits are private, and each one counts as a point at the end.

**Inquiries.** For 6 credits (at most 4 per player), ask the Archive whether two entries belong to the same scholar. The answer arrives as a verified record that you may keep, disclose or sell.

**Contracts here** can sell records with guaranteed delivery, or settle bets on correctness at the end of the match (*correct(player, question)*, *points(player)*).

---

## VI. The Mirror Protocol · 2–8 players · 15–30 min

**Each round** a ring is drawn at random. You *watch* one player and are watched by another; with two players, you watch each other. In secret, you:
1. choose a number from 1 to 5, and
2. predict the number the player you watch will choose.

You **bank your number** — unless your watcher predicted it exactly, in which case **they** bank it instead.

**Round types** (the schedule is public):

| Type | Effect |
|---|---|
| Plain Mirror | As above. |
| Second Mirror | Also guess what your watcher predicted about you; +2 if you are exactly right. |
| Accord | If every participant chooses the same number, nobody can be read and everyone banks it +2. |
| Echo | All gains doubled. (Always the final round.) |

Everyone starts with 10 credits, and the most credits wins. Choices and predictions are revealed after each round, and contracts may depend on them (*choice*, *predicted*, *wasRead*, *earned*, *accord*). An Accord can be made binding with collateral.

In a **best-of series**, each rematch rotates the round schedule (the game's *variant*), and the seats are swapped.

---

## IV. The Empty Throne · 4–16 players · 25–45 min

Nobody sits on the throne; the council writes its own rules, and whoever writes them well does not need to.

- **Treasury.** Over six sessions the council distributes 10 credits per member each session, plus any rollover.
- **Tabling.** Each session, every member may table one distribution: a share for every member, totalling exactly the Treasury, none negative and none above the *maximum share*. It is tabled with an *agenda bid* of at least the *fee*; the bid is destroyed. A member may also table one constitutional amendment.
- **Ballot.** Ballots are secret. You may approve any number of proposals. They are taken in *agenda order*, and the first to win more than the *quota* of all members passes. If none passes, the *fallback* applies.
- **The constitution.** It starts at: quota 50%, maximum share 35%, fee 2, agenda by highest bid, fallback *equal shares*. Each can be amended: the quota; the maximum share; the fee (0, 2 or 4); the agenda order (highest bid first, poorest author first, or drawn at random); the fallback (shared equally, rolled into the next session, or lapsed). An amendment needs two thirds of all members and takes effect next session. The fairness constraints (no negative shares, the whole Treasury allocated) cannot be amended.
- Ballots are published after each session, so contracts can depend on how people voted (*approved*, *author of the passed proposal*, *credits received*). Most credits at the end wins.

## V. The Double Ledger · 3–12 players · 20–40 min

Everyone publishes the totals. Nobody publishes the books.

- You run a firm. Your cash, inventory, capacity and unit cost (3, 4 or 5) are private. Each quarter you secretly choose how much to produce (up to capacity, paid at unit cost), your sale price, and whether to build one more unit of capacity (25 credits, ready next quarter).
- **The market.** Buyers take the cheapest offers first, up to that quarter's demand, and never above the public price cap. Unsold goods carry over and cost 1 credit per unit per quarter to store.
- **Information.** You receive a private demand forecast, accurate to ±2, as a verified record. Only aggregates are published: total demand, production and sales, the average price, the number of sellers, and a concentration index.
- Contracts can move cash and inventory between firms: supply deals, loans, cartels, information sales.
- **Score:** cash + 2 per unit of inventory + 12 per unit of capacity.

## VII. The Last Reservation · 4–16 players · 20–40 min

There are not enough seats. There were never going to be enough seats.

- Three departures, each with four routes. Together the routes have fewer seats than there are players. Each player privately learns what each route is worth *to them*.
- **Booking.** Submit one sealed order: a route, a quantity and the most you will pay per seat. Orders are filled one seat at a time in a random rotation. Every seat sold raises that route's price by 2, and orders of three or more seats get 20% off.
- **Exchange.** Seats are transferable tokens. Sell them, swap them, or bundle them with credits, through contracts or direct transfers.
- **Departure.** Choose which seat to use. You score that route's value to you; missing a departure costs 5 points. Unused seats are refunded at 30% of the base fare.
- **Score:** credits + the value of the journeys you took.

## VIII. The Sealed Verdict · 4–10 players · 20–35 min

The evidence is consistent. The people presenting it are not.

- Someone took the Seal. The case is generated so that all of the evidence together implicates exactly one suspect, and each player holds a few verified records.
- **Briefs (private).** *Seeker*: score 12 if the verdict is true. *Advocate for a named suspect*: score 12 if that suspect is convicted, whether or not they are guilty.
- **Three hearings.** Exhibit records publicly; make *assertions* about the case ("the person in the Cellar is not the person holding the Lantern"); *challenge* other players' assertions. Challenged assertions are checked against the truth when the hearing ends. If the assertion is true, its author gains 2 credibility per challenger and each challenger loses 2. If it is false, its author loses 3 and each challenger gains 2.
- **Petitions.** For 3 credits, the court rules publicly on any pairing.
- **Verdict.** A secret ballot weighted by credibility; a tie is a hung jury. **Score:** your brief's payoff + your final credibility + your credits.

## IX. The Impossible Partnership · 3–12 players · 25–40 min

Nobody can finish alone. Everyone can finish richer.

- Five materials; everyone's holdings are public. Your project recipe is private: build it once, for 20 points. Nobody starts with what their own recipe needs.
- **Grand Works.** Two public Works need many materials from many players and pay 60 or more. A Work is built when the pledges cover its whole recipe in one round. The units it needs are then drawn from the pledges *in proportion to what each player pledged*, and its value is paid to contributors in proportion to the units used. Pledges to a Work that is not completed are returned. Contracts can arrange any other split.
- **Rounds (four).** A trade phase (contracts and direct transfers of materials and credits), then a sealed build phase: build your project, pledge materials to a Work, or both.
- **Score:** project points + credits + 1 per leftover material unit.

## X. The Final Axiom · 2–6 players · 30–60 min

The last act brings no new rules. It only decides which of your first choices were law.

- **Act I — Premise.** Secretly inscribe one axiom from the five public candidates, and secretly decide how many of your 30 credits to turn into sigils (4 credits each).
- **Act II — Proof.** Three rounds in a ring, played like the Mirror Protocol: choose a number from 1 to 5 and predict the number of the player you watch. You bank your number unless your watcher predicted it; then they bank it and gain a **witness**. Witnesses cannot be transferred. You can negotiate and contract between rounds.
- **Act III — Ratification.** Everyone votes for up to two axioms, each vote weighing 1 + witnesses. The two most supported axioms *that someone actually inscribed* become law. Before the vote you are shown which axioms were inscribed, but not by whom.
- **Score.** Base score is credits + 2 per sigil. The ratified axioms then change the count: Scarcity, Austerity, Testimony, Covenant, Inversion, Equilibrium, Primacy, Debt (each one's exact effect is listed in the chamber). Highest final score wins.

---

## The Duel Wing

Four formats are played one against one, as a single game or as a **best-of-three, best-of-five or best-of-seven series**. Each rematch is created automatically under **altered initial conditions** (the game's *variant* changes: a rotated schedule, a different card range or pot, a different tract order), and the seats are swapped. A drawn game does not count; up to two drawn games are replayed. If the series is still level after that, whoever has more wins takes it, and a fully level series is recorded as undecided.

**The Mirror Protocol** (above) is the first duel format. The other three:

**The Attrition Ledger** · 10–15 min. Nine tracts are contested one at a time. The current tract's value is public; the order of the rest is not. Both players bid secretly from a private reserve. The higher bid takes the tract, and *both* bids are spent; a tie wastes the tract. You learn only who won and whether the margin was narrow (≤ 3), clear (4–10) or crushing (> 10). Most tract value wins; ties are broken by the reserve remaining.

**The Assertion** · 10–20 min. Each round both players privately receive a card from 1 to 9 (the range changes between games in a series). Players take turns. On your turn, either claim "our two cards sum to at least X" (higher than the standing claim), or call the standing claim. On a call the cards are revealed: if the claim holds, the claimant takes the pot, otherwise the caller does. The pot is 2, plus one per claim made. Taking too long on your turn counts as a call. Eight rounds; most credits wins.

**The Ultimatum Chamber** · 10–20 min. Six rounds; the proposer alternates. Each round has a pot of 12 (it changes between games in a series), and both players privately learn their outside option for the round. After negotiation, the proposer makes one offer of how much goes to the responder. If the responder accepts, the pot is split as offered; if not, both take their outside options. Sealed commitments ("I will reject anything under 5") and contracts are allowed. Most credits wins.

## The Grand Circuit · 3–16 players · 30 minutes to several hours

One evening, several games, and every agreement follows you to the next door.

- A circuit is a sequence of **stages**, each a full match of another game, played in its own linked room by the same people. Formats: *short* (Mirror Protocol → Minority Paradox), *standard* (Minority Paradox → Sovereign Auction → Blind Archive), *extended* (Minority Paradox → Empty Throne → Sovereign Auction → Sealed Verdict → Final Axiom).
- **Circuit credits.** Each stage awards 5 circuit credits per player you finish above, plus 10 for winning the stage. The final stage counts double.
- **Intermissions.** Between stages, contracts can be written on stage results ("if I finish above you in stage 2, you pay me 10 cc"), and they stay in force across stages. A few **privileges** are auctioned by sealed bid in circuit credits: *Endowment* (+25% starting resources in the next stage) and *Insight* (an extra private record, where the next game supports one). Nobody may win more than one per intermission.
- **The cut.** In circuits of three or more stages, the bottom third is eliminated after the qualification stage. Any stage winner is exempt. Eliminated players keep their contracts and can watch.
- Finalists rank above eliminated players, each group ordered by circuit credits.

## Ranked play

Every chamber except the Grand Circuit has a **ranked queue** in the Hall. A table starts as soon as the game's ideal number of players is waiting (two for duels). If fewer are waiting but at least the minimum, it starts once the longest waiter has waited 45 seconds. When more players are waiting than the table needs, the queue seats the longest waiter with the group of players closest to one another in rating. Ranked results update a **Glicko-2** rating on that game's board and on an *All duels* or *All group games* board. A multiplayer match counts as a set of pairwise results, each weighted 1/(N−1). Leaderboards are ordered by *rating − 2 × deviation*, so a few lucky wins do not top the table. Ranks run **Initiate → Observer → Analyst → Strategist → Architect → Arbiter → Sovereign → Paradox**; a rank needs at least three ranked games. Seasons are quarterly, and each new season widens every player's deviation (to at least 200) without erasing their rating.

**Distinctions** are earned in play: First Victory, Above the Line, Unread, Covenant, From Last Place, Champion, Grand Circuit, Architect and Clean Hands. Your profile shows your sigil and accent colour, your ratings and recent matches; you may hide your ratings and history.

---

## The Game Architect

Anyone can design a game. A design is **data, never code**: a declarative definition that the server validates and then runs on the same engine as the built-in chambers, with the same contracts, conversation, records and replays.

**What a definition contains.**
- Identity: title, tagline, 2–20 players, 1–30 rounds, an optional negotiation phase per round, and whether contracts and transfers are allowed.
- Up to four **resources**, each public or private, with a starting amount (a number or an expression).
- **Round grants**: each round, give each player (or each player meeting a condition) an amount computed by an expression.
- The **secret submission**: up to six fields, each a *choice* among 2–8 options or a *number* between two bounds (which may be expressions). A number field can be *paid*: the submitted amount moves from the player into that resource's **pot**.
- What is **revealed** after each round: every submission, only totals, or nothing.
- **Definitions**: named values computed once per round after everyone submits. Each may use only the ones above it, which rules out cycles.
- **Payouts**, applied in order: an amount per player, optionally only for players meeting a condition, paid from the pot (never more than the pot holds) or newly created by the bank. Pot leftovers carry over, are split equally, or are destroyed.
- **Victory**: a score expression; the highest score wins, or everyone meeting a condition wins (the highest score if nobody does).

**The rule language.** Expressions use numbers, `+ − × / % ^`, comparisons, `&& || !`, `?:`, and functions: `min max floor ceil round abs if`; `count(cond)`, `sum(x, cond)`, `avg`, `maxof`, `minof`, `rank(x)` over all players, where `p.<field>` names each player's submission; `best('field', score)` and `worst(...)`, the option of a choice field that maximises or minimises a score, where `$` stands for the option; and `balance('r')`, `pot('r')`. In per-player rules, `my.<field>` is that player's submission. `N`, `round` and `rounds` are always available.

**Validation, before anything can be saved or published.**
- *Structure and names:* bounds, unique lower-case names, known resources and fields, choice functions applied only to choice fields, and per-player names used only where a player exists.
- *Termination:* there are no loops and no recursion, definitions refer only to earlier definitions, every evaluation is capped at 20,000 steps, and a match ends after exactly the stated number of rounds. The editor reports the maximum length at full timers.
- *Conservation:* the report states, for each resource, where units can be created (round grants, bank payouts) and destroyed. Pot payouts are clamped to the pot, so a pot can never pay out more than was paid in, and no balance can go negative. The engine's ledger invariant is checked after every transition of every simulated match.
- *Visibility:* the report warns when hidden submissions can be inferred from public balances.
- *Simulation:* 24 random-play matches at the smallest, middle and largest table sizes must all finish with the invariants intact. A threshold victory that nobody reaches in any simulated match is reported as an **impossible victory condition**, and rules that never separate players' scores trigger a warning.

**Versions and publishing.** Every save creates a new version; publishing makes one chosen version live in the **Community Chambers**, and rooms always run the exact version they were opened with. Unpublished drafts are visible only to their author. Any player can inspect a published design, read its rules in plain language, open a test table, copy it into their own editor, and rate it from 1 to 5 stars (authors cannot rate their own). The Hall lists community games with their ratings; three featured examples (The Proposal Market from the specification, The Common Purse, and Two Thirds of the Average) are always available.
