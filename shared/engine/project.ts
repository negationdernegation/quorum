// Per-viewer projection. This is the ONLY path by which match state leaves the server:
// hidden information is removed here, not hidden by the client.
import { channelVisible, nextDeadline } from './core';
import { GENERIC_FACTS } from './contracts';
import { Contract, FactSpec, GameModule, MatchState, PlayerId, Visibility } from './types';

function visTo(v: Visibility, viewer: PlayerId | null) {
  return v === 'public' || (viewer != null && v.includes(viewer));
}

export function contractVisibleTo(c: Contract, viewer: PlayerId | null) {
  return c.visibility === 'public' || (viewer != null && c.parties.includes(viewer));
}

export interface ProjectOpts { blocked?: Set<string> }

export function project(s: MatchState, game: GameModule, viewer: PlayerId | null, opts: ProjectOpts = {}) {
  const reveal = s.status !== 'running';
  const blocked = opts.blocked ?? new Set<string>();

  const accounts: Record<string, Record<string, number>> = {};
  for (const [acctId, holdings] of Object.entries(s.ledger.accounts)) {
    if (acctId.startsWith('p:')) {
      const pid = acctId.slice(2);
      const out: Record<string, number> = {};
      for (const [r, n] of Object.entries(holdings)) {
        if (s.ledger.resources[r]?.visibility === 'public' || pid === viewer || reveal) out[r] = n;
      }
      accounts[pid] = out;
    } else if (acctId.startsWith('c:')) {
      const c = s.contracts.find((x) => x.id === acctId.slice(2));
      if (c && contractVisibleTo(c, viewer)) accounts[acctId] = { ...holdings };
    }
  }

  const contracts = s.contracts.filter((c) => contractVisibleTo(c, viewer));

  const evidence = s.evidence.flatMap((r) => {
    if (r.public || reveal || (viewer && r.holders.includes(viewer))) return [{ ...r, sealed: false }];
    if (r.catalogPublic) return [{ id: r.id, kind: r.kind, title: r.title, catalog: r.catalog, holders: r.holders, public: false, catalogPublic: true, createdAt: r.createdAt, sealed: true }];
    return [];
  });

  const commitments = s.commitments.map((c) => ({
    id: c.id, by: c.by, at: c.at, digest: c.digest, revealedAt: c.revealedAt,
    text: c.revealedAt || c.by === viewer ? c.text : undefined,
    salt: c.revealedAt || c.by === viewer ? c.salt : undefined,
  }));

  const channels = s.channels.filter((ch) => channelVisible(ch, viewer)).map((ch) => ({
    ...ch,
    messages: ch.messages
      .filter((m) => m.from === 'system' || !blocked.has(m.from))
      .map((m) => (ch.kind === 'anon' ? { ...m, from: m.from === viewer ? viewer : 'anonymous', mine: m.from === viewer } : m)),
  }));

  const timeline = s.timeline.filter((t) => visTo(t.vis, viewer));

  const allFacts: Record<string, FactSpec> = { ...GENERIC_FACTS, ...game.facts };
  const facts = Object.entries(allFacts).map(([key, f]) => ({ key, label: f.label, args: f.args, type: f.type }));

  return {
    id: s.id, gameId: s.gameId, config: s.config, now: s.now, createdAt: s.createdAt,
    players: s.players, phase: s.phase, status: s.status, me: viewer, reveal,
    resources: s.ledger.resources, accounts, contracts, evidence, commitments, channels, timeline,
    events: s.status === 'running' ? game.eventCatalog(s) : [],
    facts,
    game: game.view(s, viewer, reveal),
    scores: reveal || game.scoresPublic !== false ? game.scores(s) : null,
    scoreHistory: reveal || game.scoresPublic !== false ? s.scoreHistory : [],
    result: s.result,
    highlights: reveal ? game.highlights?.(s) ?? [] : [],
    nextDeadline: nextDeadline(s),
  };
}

export type MatchView = ReturnType<typeof project>;
