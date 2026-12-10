import { DECISION, REASON, SEVERITY } from '../constants.js';
import { isPrimitive, jsonType, MISSING, sameValue } from '../util/json.js';

const normalise = (s) => s.normalize('NFC').toLowerCase();
const bothNumbers = (a, b) => typeof a === 'number' && typeof b === 'number';
const isListed = (value, list) => list.some((item) => sameValue(value, item));

const COMPARISONS = {
  eq: (v, value) => isPrimitive(v) && sameValue(v, value),
  neq: (v, value) => isPrimitive(v) && isPrimitive(value) && jsonType(v) === jsonType(value) && v !== value,
  gt: (v, value) => bothNumbers(v, value) && v > value,
  gte: (v, value) => bothNumbers(v, value) && v >= value,
  lt: (v, value) => bothNumbers(v, value) && v < value,
  lte: (v, value) => bothNumbers(v, value) && v <= value,
  in: (v, value) => Array.isArray(value) && isPrimitive(v) && isListed(v, value),
  not_in: (v, value) => Array.isArray(value) && isPrimitive(v) && !isListed(v, value),
  contains_any: (v, value) => typeof v === 'string' && Array.isArray(value)
    && value.some((x) => typeof x === 'string' && normalise(v).includes(normalise(x))),
};

/** Evaluates one { fact, op, value } leaf. A missing fact is false for every op but is_missing. */
export function evalLeaf({ fact, op, value }, ctx) {
  const actual = ctx.get(fact);
  if (op === 'is_missing') return actual === MISSING;
  if (actual === MISSING || !Object.hasOwn(COMPARISONS, op)) return false;
  return COMPARISONS[op](actual, value);
}

/** Evaluates a condition tree (leaf, all, any, not) to true or false. */
export function evalCondition(node, ctx) {
  if ('all' in node) return node.all.every((child) => evalCondition(child, ctx));
  if ('any' in node) return node.any.some((child) => evalCondition(child, ctx));
  if ('not' in node) return !evalCondition(node.not, ctx);
  return evalLeaf(node, ctx);
}

// UTF-8 byte order is code-point order; plain string comparison is UTF-16 order.
function compareRules(a, b) {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return Buffer.compare(Buffer.from(a.id), Buffer.from(b.id));
}

/** Returns the rules in evaluation order: priority ascending, then id ascending. */
export function sortRules(rules) {
  return [...rules].sort(compareRules);
}

function combineReasons(matched) {
  const reasons = [...new Set(matched.map((rule) => rule.then.reason))];
  const fraudReasons = reasons.filter((reason) => reason !== REASON.NONE);
  return fraudReasons.length ? fraudReasons : [REASON.NONE];
}

/**
 * Combines matched rules (in evaluation order) into one outcome
 * { decision, reasons, matchedIds, freezeCandidate }; uses the default when nothing matched.
 */
export function combineOutcomes(matched, fallback) {
  if (matched.length === 0) {
    return { decision: fallback.decision, reasons: [fallback.reason], matchedIds: [], freezeCandidate: false };
  }
  const decisions = matched.map((rule) => rule.then.decision);
  return {
    decision: decisions.reduce((worst, next) => (SEVERITY[next] > SEVERITY[worst] ? next : worst)),
    reasons: combineReasons(matched),
    matchedIds: matched.map((rule) => rule.id),
    freezeCandidate: matched.some((rule) => rule.then.decision === DECISION.DECLINE && rule.then.freeze === true),
  };
}

/** Runs a compiled ruleset (rules already sorted) against a fact context. */
export function evaluateRuleset(ruleset, ctx) {
  const matched = [];
  for (const rule of ruleset.rules) {
    if (!evalCondition(rule.when, ctx)) continue;
    matched.push(rule);
    if (rule.stop) break;
  }
  return combineOutcomes(matched, ruleset.default);
}
