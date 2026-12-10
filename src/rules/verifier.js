import { DECISIONS, FRAUD_REASONS, OPERATORS } from '../constants.js';
import { EVENT_FIELDS, isComputedFact, walkLeaves } from '../features/facts.js';
import { isPlainObject, isPrimitive } from '../util/json.js';

const MAX_DEPTH = 6;
const UNKNOWN_PREFIX = 'UNKNOWN.';
const NODE_KINDS = ['fact', 'all', 'any', 'not'];
const NUMBER_RE = /-?\d+/g;
const QUOTED_RE = /"([^"]*)"|“([^”]*)”/g;

/** Numbers that are part of a feature's definition, so they never appear in the compiled rule. */
const IMPLIED_NUMBERS = { 'f.small_card_10m': [100], 'f.dev_big_60m': [10000] };

const isArrayOfStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

const VALUE_CHECKS = {
  gt: Number.isInteger,
  gte: Number.isInteger,
  lt: Number.isInteger,
  lte: Number.isInteger,
  in: Array.isArray,
  not_in: Array.isArray,
  contains_any: isArrayOfStrings,
  eq: (v) => v === null || isPrimitive(v),
  neq: (v) => v === null || isPrimitive(v),
};

const isKnownFact = (fact) => typeof fact === 'string'
  && (isComputedFact(fact) || EVENT_FIELDS.includes(fact) || fact.startsWith(UNKNOWN_PREFIX));

function checkOutcome({ then, stop }) {
  const errors = [];
  if (!DECISIONS.includes(then?.decision)) errors.push('then.decision is invalid');
  if (!FRAUD_REASONS.includes(then?.reason)) errors.push('then.reason is invalid');
  if (typeof then?.freeze !== 'boolean') errors.push('then.freeze must be a boolean');
  if (typeof stop !== 'boolean') errors.push('stop must be a boolean');
  return errors;
}

function checkLeaf({ fact, op, value }) {
  const errors = [];
  if (!isKnownFact(fact)) errors.push(`unknown fact ${fact}`);
  if (!OPERATORS.includes(op)) errors.push(`unknown op ${op}`);
  else if (Object.hasOwn(VALUE_CHECKS, op) && !VALUE_CHECKS[op](value)) {
    errors.push(`wrong value type for op ${op}`);
  }
  return errors;
}

function checkCondition(node, depth) {
  if (depth > MAX_DEPTH) return ['condition is nested too deeply'];
  const kinds = isPlainObject(node) ? NODE_KINDS.filter((kind) => Object.hasOwn(node, kind)) : [];
  if (kinds.length !== 1) return ['each condition must be exactly one of a leaf, all, any or not'];
  const [kind] = kinds;
  if (kind === 'fact') return checkLeaf(node);
  if (kind === 'not') return checkCondition(node.not, depth + 1);
  if (!Array.isArray(node[kind])) return [`${kind} must be an array`];
  return node[kind].flatMap((child) => checkCondition(child, depth + 1));
}

function checkNumbers(text, when) {
  const implied = [...walkLeaves(when)].flatMap((leaf) => IMPLIED_NUMBERS[leaf.fact] ?? []);
  const haystack = `${JSON.stringify(when)} ${implied.join(' ')}`;
  return (text.match(NUMBER_RE) ?? [])
    .filter((number) => !haystack.includes(number))
    .map((number) => `number ${number} from the text is missing`);
}

function checkQuotedStrings(text, when) {
  const values = new Set([...walkLeaves(when)].flatMap((leaf) => [leaf.value].flat()));
  return [...text.matchAll(QUOTED_RE)]
    .map((match) => match[1] ?? match[2])
    .filter((quoted) => !values.has(quoted))
    .map((quoted) => `quoted value "${quoted}" is missing`);
}

/**
 * Checks a compiled rule against the grammar and against its English text.
 * Returns a list of error strings; empty means the rule is accepted.
 */
export function verify(text, candidate) {
  const shapeErrors = [...checkOutcome(candidate), ...checkCondition(candidate.when, 1)];
  if (shapeErrors.length) return shapeErrors;
  return [...checkNumbers(text, candidate.when), ...checkQuotedStrings(text, candidate.when)];
}
