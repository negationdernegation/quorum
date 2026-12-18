import type { GameModule } from '../engine/types';
import { minority } from './minority';
import { auction } from './auction';
import { archive } from './archive/game';
import { mirror } from './mirror';
import { throne } from './throne';
import { ledger } from './ledger';
import { reservation } from './reservation';
import { verdictGame } from './verdict';
import { partnership } from './partnership';
import { axiom } from './axiom';
import { attrition, assertion, ultimatum } from './duels';
import { circuit } from './circuit';

export const GAMES: Record<string, GameModule> = { minority, auction, archive, mirror, throne, ledger, reservation, verdict: verdictGame, partnership, axiom, attrition, assertion, ultimatum, circuit };
(globalThis as any).__QUORUM_GAMES = GAMES;
export const GAME_ORDER = ['minority', 'auction', 'archive', 'mirror', 'throne', 'ledger', 'reservation', 'verdict', 'partnership', 'axiom', 'attrition', 'assertion', 'ultimatum', 'circuit'];
export const DUELS = ['mirror', 'attrition', 'assertion', 'ultimatum'];

export function gameInfo() {
  return GAME_ORDER.map((id) => {
    const g = GAMES[id];
    return { id, title: g.title, chamber: g.chamber, tagline: g.tagline, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers, duration: g.duration, skills: g.skills, rulesShort: g.rulesShort, defaultConfig: g.defaultConfig, configFields: g.configFields, duel: DUELS.includes(id), kind: id === 'circuit' ? 'circuit' : DUELS.includes(id) ? 'duel' : 'game', generic: !!g.ui };
  });
}
