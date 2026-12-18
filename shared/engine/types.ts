import type { RngState } from '../rng';

export type PlayerId = string;
/** 'public' or the explicit list of players allowed to see something. */
export type Visibility = 'public' | PlayerId[];

export class RuleError extends Error {
  constructor(msg: string) { super(msg); this.name = 'RuleError'; }
}

// ───────────────────────────── Ledger ─────────────────────────────
export interface ResourceDef {
  key: string;
  label: string;
  kind: 'currency' | 'share' | 'token';
  /** public: every account balance is visible to everyone. private: only to the owner. */
  visibility: 'public' | 'private';
  transferable: boolean;
}
export interface Ledger {
  resources: Record<string, ResourceDef>;
  /** account id → resource → integer amount. Accounts: `p:<pid>`, `c:<contractId>` (escrow). */
  accounts: Record<string, Record<string, number>>;
  /** Total supply per resource; only explicit mint/burn by game rules may change it. */
  supply: Record<string, number>;
}

// ───────────────────────────── Comms ─────────────────────────────
export interface Attachment { kind: 'contract' | 'evidence' | 'commitment'; id: string }
export interface Message {
  id: string; at: number; channel: string;
  from: PlayerId | 'system';
  kind: 'chat' | 'claim' | 'promise' | 'system';
  text: string;
  attach?: Attachment[];
  /** For promises: who the promise is addressed to. */
  to?: PlayerId[];
}
export interface Channel {
  id: string;
  kind: 'public' | 'dm' | 'group' | 'anon';
  name: string;
  members: PlayerId[] | 'all';
  createdBy?: PlayerId;
  messages: Message[];
}
export interface CommsPolicy { public: boolean; private: boolean; groups: boolean; anon: boolean }

// ───────────────────────────── Evidence ─────────────────────────────
export interface EvidenceRecord {
  id: string;
  kind: string;
  title: string;
  /** Coarse descriptor that can be public even when the body is not ("Concerns: Scholar & Room"). */
  catalog: string;
  body: string;
  data?: unknown;
  createdAt: number;
  originalHolder: PlayerId | null;
  holders: PlayerId[];
  public: boolean;
  catalogPublic: boolean;
  provenance: { at: number; from: PlayerId | 'system'; to: PlayerId | 'public' }[];
}

export interface Commitment {
  id: string; by: PlayerId; at: number;
  digest: string; text: string; salt: string;
  revealedAt?: number;
}

// ───────────────────────────── Contracts ─────────────────────────────
export type CmpOp = '<' | '<=' | '==' | '!=' | '>=' | '>';
export type Cond =
  | { kind: 'fact'; fact: string; args: Record<string, string | number>; op: CmpOp; value: string | number | boolean }
  | { kind: 'and' | 'or'; of: Cond[] }
  | { kind: 'not'; of: Cond };

export type Effect =
  | { kind: 'transfer'; from: PlayerId | 'escrow'; to: PlayerId; resource: string; amount: number }
  | { kind: 'disclose'; record: string; from: PlayerId; to: PlayerId | 'public' };

export type Trigger = { kind: 'onActive' } | { kind: 'event'; event: string };

export interface Clause {
  id: string;
  trigger: Trigger;
  condition?: Cond;
  then: Effect[];
  else?: Effect[];
  state: 'pending' | 'executed-then' | 'executed-else' | 'lapsed';
}

export interface ContractDraft {
  title: string;
  parties: PlayerId[];
  visibility: 'public' | 'parties';
  deposits: { from: PlayerId; resource: string; amount: number }[];
  clauses: Omit<Clause, 'id' | 'state'>[];
  /** Seconds the proposal stays open for signatures. */
  expiresIn: number;
  /** Where unspent escrow goes when the contract completes. Default: back to depositors. */
  remainderTo?: PlayerId | 'depositors';
  note?: string;
}

export interface Contract extends Omit<ContractDraft, 'clauses' | 'expiresIn'> {
  id: string;
  author: PlayerId;
  createdAt: number;
  expiresAt: number;
  status: 'proposed' | 'active' | 'completed' | 'void';
  voidReason?: string;
  signatures: Record<PlayerId, number>;
  /** Deposits actually locked so far, per party. */
  locked: Record<PlayerId, Record<string, number>>;
  clauses: Clause[];
  history: { at: number; text: string }[];
  defaults: { at: number; party: PlayerId; resource: string; owed: number; paid: number; clause: string }[];
}

// ───────────────────────────── Match ─────────────────────────────
export interface TimelineEntry {
  seq: number; at: number; round: number;
  kind: string; text: string; vis: Visibility;
  actors?: PlayerId[];
  data?: unknown;
}

export interface PhaseState {
  key: string; label: string; round: number;
  startedAt: number; endsAt: number | null;
  ready: PlayerId[];
  /** If true, the phase ends early once every active player has marked ready. */
  readyAdvance: boolean;
  comms: CommsPolicy;
  /** Short, objective description of what can be done right now. */
  hint?: string;
}

export interface PlayerSlot { id: PlayerId; name: string; seat: number; active: boolean }

export interface MatchResult {
  scores: Record<PlayerId, number>;
  ranking: { player: PlayerId; score: number; rank: number; qualified?: boolean }[];
  winners: PlayerId[];
  summary: string;
}

export interface MatchState {
  id: string;
  gameId: string;
  config: Record<string, any>;
  seed: number;
  rng: RngState;
  createdAt: number;
  now: number;
  players: PlayerSlot[];
  phase: PhaseState;
  status: 'running' | 'finished' | 'abandoned';
  ledger: Ledger;
  contracts: Contract[];
  evidence: EvidenceRecord[];
  commitments: Commitment[];
  channels: Channel[];
  timeline: TimelineEntry[];
  seq: number;
  counters: Record<string, number>;
  /** Game events already emitted (contracts can only attach to future ones). */
  emitted: string[];
  scoreHistory: { at: number; round: number; label: string; scores: Record<PlayerId, number> }[];
  game: any;
  result?: MatchResult;
}

export interface Command {
  kind: string;
  by: PlayerId | 'server';
  at: number;
  [k: string]: any;
}

// ───────────────────────────── Game modules ─────────────────────────────
export type ArgType = 'player' | 'round' | 'number' | 'side' | 'lot' | 'asset' | 'question' | 'resource' | 'sector' | 'choice';
export interface FactSpec {
  label: string;
  args: { name: string; type: ArgType }[];
  type: 'number' | 'string' | 'boolean';
  /** Which event must have been emitted for this fact to be known. Undefined = always known. */
  knownAfter?: (args: Record<string, any>) => string;
  eval(state: MatchState, args: Record<string, any>): number | string | boolean | undefined;
}

export interface ConfigField {
  key: string; label: string; type: 'number' | 'select' | 'boolean';
  min?: number; max?: number; step?: number;
  options?: { value: string | number; label: string }[];
}

export interface GameModule {
  id: string;
  title: string;
  chamber: string;
  tagline: string;
  minPlayers: number;
  maxPlayers: number;
  duration: string;
  skills: string[];
  rulesShort: string[];
  defaultConfig: Record<string, any>;
  configFields: ConfigField[];
  resources(config: Record<string, any>, players: PlayerSlot[]): ResourceDef[];
  setup(ctx: import('./core').Ctx): void;
  onPhaseEnd(ctx: import('./core').Ctx): void;
  action(ctx: import('./core').Ctx, by: PlayerId, action: any): void;
  /** Game-specific projection. `reveal` = post-match full disclosure. */
  view(state: MatchState, viewer: PlayerId | null, reveal: boolean): unknown;
  facts: Record<string, FactSpec>;
  /** Future events contracts may attach to. */
  eventCatalog(state: MatchState): { key: string; label: string }[];
  scores(state: MatchState): Record<PlayerId, number>;
  /** False if live scores would leak hidden information (they are then shown only post-match). */
  scoresPublic?: boolean;
  finalize(state: MatchState): MatchResult;
  /** True when the current phase can end early (e.g. every decision is in). */
  phaseComplete?(state: MatchState): boolean;
  /** Post-match highlights: plain-language notes about turning points. */
  highlights?(state: MatchState): string[];
  /** Actions issued by the server on behalf of the outside world (tournament results). */
  serverAction?(ctx: import('./core').Ctx, action: any): void;
  /** QA only: plausible legal actions for a simulated participant. Never used in live play. */
  qa?(state: MatchState, me: PlayerId, rand: () => number): any[];
  /** Board schema for the generic renderer (games without a bespoke board). */
  ui?(state: MatchState, viewer: PlayerId | null, reveal: boolean): Board;
  /** Duel formats: two players only, rated on the duel ladder. */
  duel?: boolean;
  /** Matchmaking: preferred table size. */
  ideal?: number;
}

// ───────────── Board schema (rendered generically by the client) ─────────────
export type BoardBlock =
  | { t: 'stats'; items: { label: string; value: string | number; sub?: string; accent?: boolean }[] }
  | { t: 'strip'; title?: string; items: { label: string; title: string; sub?: string; state?: 'cur' | 'past' | '' }[] }
  | { t: 'text'; title?: string; text: string; tone?: 'plain' | 'dim' | 'warn' }
  | { t: 'table'; title?: string; columns: string[]; rows: (string | number)[][]; highlight?: number[]; note?: string }
  | { t: 'cards'; title?: string; items: { title: string; body?: string; badges?: string[]; tone?: 'gold' | 'ok' | 'bad' | '' }[] }
  | { t: 'form'; id: string; title: string; note?: string; fields: FormField[]; submit: string; action: Record<string, any>; disabled?: boolean; confirm?: string }
  | { t: 'row'; blocks: BoardBlock[] };
export interface FormField {
  name: string; label: string;
  type: 'number' | 'choice' | 'select' | 'player' | 'text' | 'allocation' | 'multiselect';
  options?: { value: string | number; label: string }[];
  min?: number; max?: number; default?: any;
  /** allocation: one number per option, summing to `total`. */
  total?: number;
}
export interface Board { blocks: BoardBlock[] }
