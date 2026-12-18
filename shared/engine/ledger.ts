import { Ledger, ResourceDef, RuleError } from './types';

export const acct = (pid: string) => `p:${pid}`;
export const escrowAcct = (cid: string) => `c:${cid}`;

export function newLedger(defs: ResourceDef[]): Ledger {
  const l: Ledger = { resources: {}, accounts: {}, supply: {} };
  for (const d of defs) { l.resources[d.key] = d; l.supply[d.key] = 0; }
  return l;
}

export function addResource(l: Ledger, d: ResourceDef) {
  if (l.resources[d.key]) return;
  l.resources[d.key] = d; l.supply[d.key] = 0;
}

export function bal(l: Ledger, account: string, res: string): number {
  return l.accounts[account]?.[res] ?? 0;
}

function setBal(l: Ledger, account: string, res: string, v: number) {
  if (!Number.isSafeInteger(v) || v < 0) throw new RuleError(`Invalid balance for ${account}/${res}: ${v}`);
  (l.accounts[account] ??= {});
  if (v === 0) delete l.accounts[account][res]; else l.accounts[account][res] = v;
}

function checkAmount(l: Ledger, res: string, amt: number) {
  if (!l.resources[res]) throw new RuleError(`Unknown resource "${res}".`);
  if (!Number.isSafeInteger(amt) || amt <= 0) throw new RuleError('Amounts must be positive whole numbers.');
}

/** Moves exactly `amt` or throws. Balances can never go negative. */
export function move(l: Ledger, from: string, to: string, res: string, amt: number) {
  checkAmount(l, res, amt);
  const have = bal(l, from, res);
  if (have < amt) throw new RuleError(`Insufficient ${l.resources[res].label}: ${have} available, ${amt} required.`);
  setBal(l, from, res, have - amt);
  setBal(l, to, res, bal(l, to, res) + amt);
}

/** Moves as much as possible up to `amt` (bounded liability). Returns the amount moved. */
export function moveUpTo(l: Ledger, from: string, to: string, res: string, amt: number): number {
  checkAmount(l, res, amt);
  const paid = Math.min(amt, bal(l, from, res));
  if (paid > 0) move(l, from, to, res, paid);
  return paid;
}

export function mint(l: Ledger, to: string, res: string, amt: number) {
  if (amt === 0) return;
  checkAmount(l, res, amt);
  setBal(l, to, res, bal(l, to, res) + amt);
  l.supply[res] += amt;
}

export function burn(l: Ledger, from: string, res: string, amt: number) {
  if (amt === 0) return;
  checkAmount(l, res, amt);
  const have = bal(l, from, res);
  if (have < amt) throw new RuleError('Cannot burn more than the account holds.');
  setBal(l, from, res, have - amt);
  l.supply[res] -= amt;
}

/** Invariant: for each resource, the sum over all accounts equals the tracked supply. */
export function conservationErrors(l: Ledger): string[] {
  const errs: string[] = [];
  for (const res of Object.keys(l.resources)) {
    let sum = 0;
    for (const a of Object.values(l.accounts)) sum += a[res] ?? 0;
    if (sum !== l.supply[res]) errs.push(`${res}: accounts sum ${sum} ≠ supply ${l.supply[res]}`);
  }
  return errs;
}
