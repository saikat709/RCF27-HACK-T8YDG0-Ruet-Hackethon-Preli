import { DECISIONS, FRAUD_REASONS, OPERATORS } from '../constants.js';
import { EVENT_FIELDS, isComputedFact, walkLeaves } from '../features/facts.js';
import { isPlainObject, isPrimitive } from '../util/json.js';
import { proseOf, QUOTED_RE } from './text.js';

const MAX_DEPTH = 6;
const UNKNOWN_PREFIX = 'UNKNOWN.';
const NODE_KINDS = ['fact', 'all', 'any', 'not'];
const NUMBER_RE = /(?<!\d)-?\d+/g; // the hyphen in a range such as "46-59" is not a minus sign

/** The fixed phrases the desk uses for numeric boundaries (Rule Language §1.7). */
const BOUNDARY_PATTERNS = [
  ['gte', /\bat least (-?\d+)/g],
  ['gte', /(-?\d+)(?: [a-z]+){0,3}? or more\b(?! than)/g],
  ['lte', /\bno more than (-?\d+)/g],
  ['lte', /(-?\d+)(?: [a-z]+){0,3}? or less\b(?! than)/g],
  ['gt', /(?<!\bno )\bmore than (-?\d+)/g],
  ['lt', /\bless than (-?\d+)/g],
];
const BOUNDARY_OPS = new Set(BOUNDARY_PATTERNS.map(([op]) => op));

/** Wording that always states a group of conditions (Rule Language §1.7). */
const GROUP_PATTERNS = [
  ['all', /\bboth\b|\ball of these\b/],
  ['any', /\beither\b(?! way)|\bany one of these\b/],
];
const OPPOSITE = { all: 'any', any: 'all' };
/** List operators that join their values the way a group joins its conditions. */
const LIST_GROUPS = { in: 'any', contains_any: 'any', not_in: 'all' };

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

const hasUnknownFact = (leaves) => leaves.some((leaf) => leaf.fact.startsWith(UNKNOWN_PREFIX));
const impliedNumbers = (leaves) => leaves.flatMap((leaf) => IMPLIED_NUMBERS[leaf.fact] ?? []);
const leafValues = (leaves) => new Set(leaves.flatMap((leaf) => [leaf.value].flat()));

/** Every number in the text must appear, as a whole number, somewhere in the condition. */
function checkNumbers(text, when) {
  const leaves = [...walkLeaves(when)];
  // An undefined feature's name need not carry the numbers that describe it, such as its window.
  if (hasUnknownFact(leaves)) return [];
  const implied = impliedNumbers(leaves);
  const found = new Set(`${JSON.stringify(when)} ${implied.join(' ')}`.match(NUMBER_RE));
  return (text.match(NUMBER_RE) ?? [])
    .filter((number) => !found.has(number))
    .map((number) => `number ${number} from the text is missing`);
}

/** Maps each number in the text to the boundary operators its wording states for it. */
function statedBoundaries(text) {
  const prose = proseOf(text);
  const stated = new Map();
  for (const [op, pattern] of BOUNDARY_PATTERNS) {
    for (const [, number] of prose.matchAll(pattern)) {
      stated.set(number, (stated.get(number) ?? new Set()).add(op));
    }
  }
  return stated;
}

/**
 * Stated boundaries whose number is compared some other way, such as "at least 50" turned into eq.
 * Numbers that belong to a feature's definition or an age band ("60 or more" → "60+") are exempt.
 */
function missingBoundaries(stated, leaves) {
  if (hasUnknownFact(leaves)) return [];
  const values = leafValues(leaves);
  const implied = impliedNumbers(leaves).map(String);
  return [...stated]
    // A number that is absent altogether is already reported by checkNumbers.
    .filter(([number]) => values.has(Number(number)) && !implied.includes(number)
      && !values.has(`${number}+`))
    .flatMap(([number, ops]) => [...ops]
      .filter((op) => !leaves.some((leaf) => leaf.op === op && String(leaf.value) === number))
      .map((op) => `the text says ${op} ${number}, but no condition compares it that way`));
}

/** Rejects a comparison that contradicts the wording; unrecognised wording is left to the model. */
function checkBoundaries(text, when) {
  const stated = statedBoundaries(text);
  const leaves = [...walkLeaves(when)];
  const wrong = leaves
    .filter(({ op, value }) => BOUNDARY_OPS.has(op) && stated.has(String(value))
      && !stated.get(String(value)).has(op))
    .map(({ op, value }) => `the text says ${[...stated.get(String(value))].join(' or ')} ${value}, not ${op}`);
  return wrong.length ? wrong : missingBoundaries(stated, leaves);
}

/** Yields how each group in a condition behaves, so that under a `not`, `all` acts as `any`. */
function* groupKinds(node, negated = false) {
  const effective = (kind) => (negated ? OPPOSITE[kind] : kind);
  if ('not' in node) {
    yield* groupKinds(node.not, !negated);
  } else if ('all' in node || 'any' in node) {
    const kind = 'all' in node ? 'all' : 'any';
    if (node[kind].length > 1) yield effective(kind);
    for (const child of node[kind]) yield* groupKinds(child, negated);
  } else if (Object.hasOwn(LIST_GROUPS, node.op) && node.value.length > 1) {
    yield effective(LIST_GROUPS[node.op]);
  }
}

/** "both … and" needs an AND and "either … or" needs an OR somewhere in the condition. */
function checkGrouping(text, when) {
  const prose = proseOf(text);
  // A negated group may correctly be written either way round, so it is left to the model.
  if (prose.includes('not the case')) return [];
  const found = new Set(groupKinds(when));
  return GROUP_PATTERNS
    .filter(([kind, words]) => words.test(prose) && !found.has(kind))
    .map(([kind]) => `the text groups conditions with "${kind}", but the rule has no such group`);
}

function checkQuotedStrings(text, when) {
  const values = leafValues([...walkLeaves(when)]);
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
  return [checkNumbers, checkBoundaries, checkGrouping, checkQuotedStrings]
    .flatMap((check) => check(text, candidate.when));
}
