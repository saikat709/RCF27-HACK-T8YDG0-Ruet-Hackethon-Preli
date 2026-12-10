import { TYPE } from '../constants.js';
import { getPath, MISSING } from '../util/json.js';
import { daysBetween, dhakaHour, minutesBetween, toEpochSeconds } from '../util/time.js';
import { computeFeature, FEATURES } from './registry.js';

const EVENT_PREFIX = 'event.';

/** Event fields a rule may read, from the keyword table. */
export const EVENT_FIELDS = [
  'type', 'amount', 'account_id', 'customer.id', 'customer.segment', 'customer.age_band',
  'customer.account_age_days', 'customer.last_active_days', 'customer.avg_monthly_out',
  'customer.home_geo', 'geo', 'device_id', 'rail', 'memo', 'counterparty.account_id',
  'counterparty.bank', 'counterparty.name', 'counterparty.first_seen', 'agent_id', 'card_id',
  'merchant.id', 'merchant.category', 'merchant.country', 'entry_mode', 'biller_category', 'source',
  'source_country', 'success', 'old_device_id', 'new_device_id', 'method', 'beneficiary.account_id',
  'beneficiary.bank', 'beneficiary.name', 'ref_seq', 'verdict',
].map((path) => `${EVENT_PREFIX}${path}`);

const GEO_EVENTS = [TYPE.TRANSFER, TYPE.MFS_CASHOUT];

/** Wraps a built-in that only applies to transfers. */
const transferOnly = (read) => (source) =>
  (source.event.type === TYPE.TRANSFER ? read(source) : MISSING);

function minsSinceBeneficiaryAdd({ event, t, state }) {
  const added = state.history.findLast((h) =>
    h.type === TYPE.BENEFICIARY_ADD
    && h.event.customer.id === event.customer.id
    && h.event.beneficiary.account_id === event.counterparty.account_id);
  return added ? minutesBetween(added.t, t) : MISSING;
}

const BUILTIN_FACTS = {
  'account.balance': ({ balanceBefore }) => balanceBefore,
  'txn.hour': ({ event }) => dhakaHour(event.ts),
  'txn.geo_is_home': ({ event }) =>
    (GEO_EVENTS.includes(event.type) ? event.geo === event.customer.home_geo : MISSING),
  'txn.amount_pct_of_monthly_avg': ({ event }) =>
    Math.floor((event.amount * 100) / Math.max(1, event.customer.avg_monthly_out)),
  'counterparty.is_new': transferOnly(({ event }) => event.counterparty.first_seen === null),
  'counterparty.first_seen_days': transferOnly(({ event }) => {
    const firstSeen = event.counterparty.first_seen;
    return firstSeen === null ? MISSING : daysBetween(firstSeen, event.ts);
  }),
  'counterparty.confirmed_fraud': transferOnly(({ event, state }) =>
    state.fraudPayees.has(event.counterparty.account_id)),
  'counterparty.mins_since_beneficiary_add': transferOnly(minsSinceBeneficiaryAdd),
};

/** Returns true for a built-in fact or feature, i.e. a name echoed in the response `facts`. */
export function isComputedFact(name) {
  return Object.hasOwn(BUILTIN_FACTS, name) || Object.hasOwn(FEATURES, name);
}

/**
 * Resolves any fact name against { event, t, state, balanceBefore }.
 * Returns the value, or MISSING for anything the keyword table does not define.
 */
export function resolveFact(name, source) {
  if (name.startsWith(EVENT_PREFIX)) return getPath(source.event, name.slice(EVENT_PREFIX.length));
  if (Object.hasOwn(BUILTIN_FACTS, name)) return BUILTIN_FACTS[name](source);
  return computeFeature(name, source.event, source.t, source.state.history);
}

/** Builds a lazy, memoised fact lookup { event, t, get(name) } for one money-out event. */
export function createFactContext(event, state, balanceBefore) {
  const source = { event, state, balanceBefore, t: toEpochSeconds(event.ts) };
  const cache = new Map();
  return {
    event,
    t: source.t,
    get(name) {
      if (!cache.has(name)) cache.set(name, resolveFact(name, source));
      return cache.get(name);
    },
  };
}

/** Yields every leaf of a condition tree, left to right. */
export function* walkLeaves(node) {
  if ('all' in node || 'any' in node) {
    for (const child of node.all ?? node.any) yield* walkLeaves(child);
  } else if ('not' in node) {
    yield* walkLeaves(node.not);
  } else {
    yield node;
  }
}

/** Lists the computed facts read by the given compiled rules, de-duplicated, in first-seen order. */
export function collectFactRefs(rules) {
  const names = rules.flatMap((rule) => [...walkLeaves(rule.when)].map((leaf) => leaf.fact));
  return [...new Set(names.filter(isComputedFact))];
}

/** Builds the response `facts` object, using null for missing values. */
export function buildFactsOutput(factRefs, ctx) {
  return Object.fromEntries(factRefs.map((name) => {
    const value = ctx.get(name);
    return [name, value === MISSING ? null : value];
  }));
}
