import { DECISION, RAIL_INTERNAL, TYPE, VERDICT } from './constants.js';
import { hourBucket } from './util/time.js';

/** Creates the state of one night from its SESSION_START config and an initial ruleset. */
export function createState(config, ruleset) {
  return {
    config,
    accounts: new Map(config.accounts.map((account) => [
      account.account_id,
      { available: account.balance, customerId: account.customer_id, frozen: false },
    ])),
    ruleset,
    history: [],
    holds: new Map(),
    holdsUsed: new Map(),
    fraudPayees: new Set(),
  };
}

/** Returns true for a transfer between two accounts of this bank. */
export function isInternalTransfer(event) {
  return event.type === TYPE.TRANSFER && event.rail === RAIL_INTERNAL;
}

/** Adds money to an account (frozen accounts can still receive). */
export function credit(state, accountId, amount) {
  state.accounts.get(accountId).available += amount;
}

/** Freezes an account for the rest of the night. */
export function freeze(state, accountId) {
  state.accounts.get(accountId).frozen = true;
}

/** Uses one analyst slot in the hour of `ts`. Returns false if that hour is already full. */
export function reserveHoldSlot(state, ts) {
  const bucket = hourBucket(ts);
  const used = state.holdsUsed.get(bucket) ?? 0;
  if (used >= state.config.hold_capacity_per_hour) return false;
  state.holdsUsed.set(bucket, used + 1);
  return true;
}

/** Applies the money effect of a money-out decision: debit, reserve as a hold, or nothing. */
export function applyDecision(state, event, decision) {
  if (decision === DECISION.DECLINE) return;
  const { seq, account_id: accountId, amount } = event;
  const internalTo = isInternalTransfer(event) ? event.counterparty.account_id : null;
  state.accounts.get(accountId).available -= amount;
  if (decision === DECISION.HOLD) {
    state.holds.set(seq, { accountId, amount, internalTo, open: true });
  } else if (internalTo) {
    credit(state, internalTo, amount);
  }
}

function resolveHold(state, hold, verdict) {
  if (verdict === VERDICT.FRAUD) credit(state, hold.accountId, hold.amount);
  else if (hold.internalTo) credit(state, hold.internalTo, hold.amount);
  hold.open = false;
}

/** Applies an ANALYST_VERDICT: releases or captures an open hold and remembers fraud payees. */
export function applyVerdict(state, { ref_seq: refSeq, verdict }) {
  const hold = state.holds.get(refSeq);
  if (hold?.open) resolveHold(state, hold, verdict);
  const target = state.history.find((h) => h.seq === refSeq);
  if (verdict === VERDICT.FRAUD && target?.type === TYPE.TRANSFER) {
    state.fraudPayees.add(target.event.counterparty.account_id);
  }
}
