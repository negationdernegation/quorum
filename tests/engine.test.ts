import { describe, expect, it } from 'vitest';
import { applyCommand, createMatch, invariantErrors } from '../shared/engine/core';
import { project } from '../shared/engine/project';
import { Command, MatchState, RuleError } from '../shared/engine/types';
import { GAMES } from '../shared/games';
import { randomAgent, replay, runMatch } from '../sim/harness';

const mk = (gameId: string, n: number, config: Record<string, any> = {}) => {
  const players = Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, seat: i, active: true }));
  return createMatch({ id: 'm', gameId, config, seed: 7, players, createdAt: 1_000_000 }, GAMES[gameId]);
};
let clock = 1_000_100;
const run = (s: MatchState, c: Partial<Command> & { kind: string; by: string }) => applyCommand(s, { at: clock += 10, ...c } as Command, GAMES[s.gameId]);
const tryRun = (s: MatchState, c: any) => { const d = structuredClone(s); try { run(d, c); return { ok: true, s: d }; } catch (e) { if (e instanceof RuleError) return { ok: false, msg: e.message, s }; throw e; } };
const cr = (s: MatchState, p: string) => s.ledger.accounts[`p:${p}`]?.cr ?? 0;
const toSubmit = (s: MatchState) => { for (const p of s.players) run(s, { kind: 'ready', by: p.id }); };

describe('ledger and contracts', () => {
  it('locks deposits at signature and returns them when a proposal is rejected', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'x', parties: ['p2'], deposits: [{ from: 'p1', resource: 'cr', amount: 5 }], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'escrow', to: 'p2', resource: 'cr', amount: 5 }] }], expiresIn: 60 } });
    expect(cr(s, 'p1')).toBe(15);
    expect(s.contracts[0].status).toBe('proposed');
    run(s, { kind: 'contract.reject', by: 'p2', id: 'K1' });
    expect(s.contracts[0].status).toBe('void');
    expect(cr(s, 'p1')).toBe(20);
    expect(invariantErrors(s)).toEqual([]);
  });

  it('executes immediately on full signature', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'gift', parties: ['p2'], deposits: [], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'p1', to: 'p2', resource: 'cr', amount: 7 }] }] } });
    run(s, { kind: 'contract.sign', by: 'p2', id: 'K1' });
    expect(cr(s, 'p1')).toBe(13); expect(cr(s, 'p2')).toBe(27);
    expect(s.contracts[0].status).toBe('completed');
  });

  it('rejects contracts whose escrow could be asked for more than it will hold', () => {
    const s = mk('minority', 5);
    const r = tryRun(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'bad', parties: ['p2'], deposits: [{ from: 'p1', resource: 'cr', amount: 3 }], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'escrow', to: 'p2', resource: 'cr', amount: 4 }] }] } });
    expect(r.ok).toBe(false);
    expect(r.msg).toMatch(/Escrow could be asked/);
  });

  it('evaluates choice-conditioned clauses at the round event (then / else branches)', () => {
    const s = mk('minority', 5);
    // p1 collateralises a commitment to choose A in round 1: if not A, p2 gets the collateral.
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'commit', parties: ['p2'], deposits: [{ from: 'p1', resource: 'cr', amount: 6 }],
      clauses: [{ trigger: { kind: 'event', event: 'round_end:1' }, condition: { kind: 'fact', fact: 'choice', args: { player: 'p1', round: 1 }, op: '==', value: 'A' },
        then: [{ kind: 'transfer', from: 'escrow', to: 'p1', resource: 'cr', amount: 6 }], else: [{ kind: 'transfer', from: 'escrow', to: 'p2', resource: 'cr', amount: 6 }] }] } });
    run(s, { kind: 'contract.sign', by: 'p2', id: 'K1' });
    toSubmit(s);
    expect(s.phase.key).toBe('submit');
    for (const [p, side] of [['p1', 'B'], ['p2', 'A'], ['p3', 'A'], ['p4', 'B'], ['p5', 'A']]) run(s, { kind: 'game', by: p, action: { type: 'choose', side, lock: true } });
    expect(s.phase.key).toBe('reveal');
    const k = s.contracts[0];
    expect(k.status).toBe('completed');
    expect(k.clauses[0].state).toBe('executed-else');
    expect(invariantErrors(s)).toEqual([]);
  });

  it('records a default when an unescrowed obligation exceeds the payer’s balance', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'iou', parties: ['p2'], deposits: [],
      clauses: [{ trigger: { kind: 'event', event: 'round_end:1' }, then: [{ kind: 'transfer', from: 'p1', to: 'p2', resource: 'cr', amount: 50 }] }] } });
    run(s, { kind: 'contract.sign', by: 'p2', id: 'K1' });
    toSubmit(s);
    for (const p of ['p1', 'p2', 'p3', 'p4', 'p5']) run(s, { kind: 'game', by: p, action: { type: 'choose', side: p === 'p5' ? 'B' : 'A', lock: true } });
    const k = s.contracts[0];
    expect(k.defaults.length).toBe(1);
    expect(k.defaults[0].owed).toBe(50);
    expect(cr(s, 'p1')).toBe(0);
    expect(invariantErrors(s)).toEqual([]);
  });

  it('voids unsigned offers at their deadline and refunds signers', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'slow', parties: ['p2'], deposits: [{ from: 'p1', resource: 'cr', amount: 2 }], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'escrow', to: 'p2', resource: 'cr', amount: 2 }] }], expiresIn: 15 } });
    applyCommand(s, { kind: 'tick', by: 'server', at: clock + 16_000 }, GAMES.minority);
    expect(s.contracts[0].status).toBe('void');
    expect(cr(s, 'p1')).toBe(20);
  });

  it('only lets parties withdraw signatures before activation', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'three', parties: ['p2', 'p3'], deposits: [{ from: 'p2', resource: 'cr', amount: 4 }], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'escrow', to: 'p1', resource: 'cr', amount: 4 }] }] } });
    run(s, { kind: 'contract.sign', by: 'p2', id: 'K1' });
    expect(cr(s, 'p2')).toBe(16);
    run(s, { kind: 'contract.unsign', by: 'p2', id: 'K1' });
    expect(cr(s, 'p2')).toBe(20);
    expect(tryRun(s, { kind: 'contract.sign', by: 'p4', id: 'K1' }).ok).toBe(false);
  });

  it('delivers records through contracts (escrowed information sale)', () => {
    const s = mk('archive', 4);
    const rec = s.evidence.find((r) => r.holders.includes('p2') && !r.holders.includes('p1'))!;
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'buy', parties: ['p2'], deposits: [{ from: 'p1', resource: 'cr', amount: 4 }],
      clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'escrow', to: 'p2', resource: 'cr', amount: 4 }, { kind: 'disclose', record: rec.id, from: 'p2', to: 'p1' }] }] } });
    expect(project(s, GAMES.archive, 'p1').evidence.find((r: any) => r.id === rec.id)?.sealed).toBe(true);
    run(s, { kind: 'contract.sign', by: 'p2', id: 'K1' });
    const seen: any = project(s, GAMES.archive, 'p1').evidence.find((r: any) => r.id === rec.id);
    expect(seen.sealed).toBe(false);
    expect(seen.body).toBe(rec.body);
  });

  it('rejects malformed and unauthorised commands without mutating state', () => {
    const s = mk('minority', 5);
    const before = JSON.stringify(s);
    for (const c of [
      { kind: 'transfer', by: 'p1', to: 'p2', resource: 'cr', amount: 999 },
      { kind: 'transfer', by: 'p1', to: 'p2', resource: 'cr', amount: -3 },
      { kind: 'transfer', by: 'p1', to: 'p2', resource: 'cr', amount: 1.5 },
      { kind: 'transfer', by: 'ghost', to: 'p2', resource: 'cr', amount: 1 },
      { kind: 'game', by: 'p1', action: { type: 'choose', side: 'A' } }, // wrong phase
      { kind: 'chat', by: 'p1', channel: 'dm:p2|p3', text: 'eavesdrop' },
      { kind: 'contract.sign', by: 'p1', id: 'K99' },
      { kind: 'nonsense', by: 'p1' },
    ]) expect(tryRun(s, c).ok).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('information isolation in projections', () => {
  it('hides undisclosed choices, private conversations, private contracts and sealed records', () => {
    const s = mk('minority', 5);
    run(s, { kind: 'chat', by: 'p1', channel: 'to:p2', text: 'SECRET-DM-123' });
    run(s, { kind: 'contract.propose', by: 'p1', draft: { title: 'SECRET-CONTRACT', parties: ['p2'], visibility: 'parties', deposits: [], clauses: [{ trigger: { kind: 'onActive' }, then: [{ kind: 'transfer', from: 'p1', to: 'p2', resource: 'cr', amount: 1 }] }] } });
    run(s, { kind: 'chat', by: 'p4', channel: 'anon', text: 'anonymous note' });
    toSubmit(s);
    run(s, { kind: 'game', by: 'p1', action: { type: 'choose', side: 'B' } });
    const p3 = JSON.stringify(project(s, GAMES.minority, 'p3'));
    const spectator = JSON.stringify(project(s, GAMES.minority, null));
    for (const v of [p3, spectator]) {
      expect(v).not.toContain('SECRET-DM-123');
      expect(v).not.toContain('SECRET-CONTRACT');
      expect(v).not.toMatch(/"currentPicks":\{/);
    }
    expect(JSON.stringify(project(s, GAMES.minority, 'p2'))).toContain('SECRET-DM-123');
    const p3v: any = project(s, GAMES.minority, 'p3');
    expect(p3v.game.myPick).toBeNull();
    expect(p3v.channels.find((c: any) => c.id === 'anon').messages[0].from).toBe('anonymous');
    expect(JSON.stringify(project(s, GAMES.minority, 'p1').game)).toContain('"side":"B"');
  });

  it('never reveals another player’s Archive clue text or private credits', () => {
    const s = mk('archive', 5);
    for (const viewer of s.players.map((p) => p.id)) {
      const v = JSON.stringify(project(s, GAMES.archive, viewer));
      for (const r of s.evidence) if (!r.holders.includes(viewer)) expect(v).not.toContain(r.body);
      const view: any = project(s, GAMES.archive, viewer);
      for (const p of s.players) if (p.id !== viewer) expect(view.accounts[p.id].cr).toBeUndefined();
      expect(view.scores).toBeNull();
      expect(view.game.solution).toBeUndefined();
    }
  });

  it('hides sealed auction bids and sector fundamentals the viewer does not hold', () => {
    const s = mk('auction', 4);
    const known = (pid: string) => Object.keys((project(s, GAMES.auction, pid).game as any).fundamentals);
    for (const p of s.players) expect(known(p.id).length).toBe(1);
  });
});

describe('full matches, conservation and determinism', () => {
  const cases: [string, number][] = [['minority', 5], ['minority', 12], ['mirror', 2], ['mirror', 7], ['auction', 4], ['auction', 9], ['archive', 4], ['archive', 8]];
  for (const [g, n] of cases) {
    it(`${g} with ${n} players completes across seeds with conserved resources and identical replays`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const r = runMatch({ gameId: g, players: n, seed, agents: () => randomAgent(0.25), checkInvariants: true });
        expect(r.state.status).toBe('finished');
        expect(r.state.result!.ranking.length).toBe(n);
        const rep = replay(g, seed, n, {}, r.log);
        expect(JSON.stringify(rep.ledger)).toBe(JSON.stringify(r.state.ledger));
        expect(JSON.stringify(rep.result)).toBe(JSON.stringify(r.state.result));
        expect(r.state.contracts.every((c) => c.status === 'completed' || c.status === 'void')).toBe(true);
        expect(Object.keys(r.state.ledger.accounts).filter((a) => a.startsWith('c:')).every((a) => Object.keys(r.state.ledger.accounts[a]).length === 0)).toBe(true);
      }
    }, 60_000);
  }
});
