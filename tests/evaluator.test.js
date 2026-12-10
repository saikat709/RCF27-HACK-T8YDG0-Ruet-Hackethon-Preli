import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  combineOutcomes, evalCondition, evalLeaf, evaluateRuleset, sortRules,
} from '../src/rules/evaluator.js';
import { MISSING } from '../src/util/json.js';
import { compiledRule } from './helpers.js';

const context = (facts) => ({ get: (name) => (name in facts ? facts[name] : MISSING) });
const check = (actual, op, value) => evalLeaf({ fact: 'x', op, value }, context({ x: actual }));
const checkMissing = (op, value) => evalLeaf({ fact: 'x', op, value }, context({}));
const fallback = { decision: 'APPROVE', reason: 'NONE' };
const rule = (id, priority, decision, options) => ({ id, priority, ...compiledRule(decision, options) });

describe('operators', () => {
  const cases = [
    // [fact value, op, rule value, expected]
    ['a', 'eq', 'a', true], ['a', 'eq', 'A', false],
    ['a', 'neq', 'b', true], ['a', 'neq', 'a', false], ['a', 'neq', 1, false],
    [5, 'gt', 4, true], [5, 'gt', 5, false],
    [5, 'gte', 5, true], [4, 'gte', 5, false],
    [4, 'lt', 5, true], [5, 'lt', 5, false],
    [5, 'lte', 5, true], [6, 'lte', 5, false],
    ['b', 'in', ['a', 'b'], true], ['c', 'in', ['a', 'b'], false], [1, 'in', ['1'], false],
    ['c', 'not_in', ['a', 'b'], true], ['a', 'not_in', ['a', 'b'], false],
    ['Big BONUS today', 'contains_any', ['bonus'], true], ['hello', 'contains_any', ['bonus'], false],
    ['hello', 'contains_any', [''], true], ['hello', 'contains_any', [], false],
    [123, 'contains_any', ['1'], false],
    ['x', 'in', [], false], ['x', 'not_in', [], true],
    [true, 'eq', 1, false], [true, 'gte', 0, false],
    ['x', 'is_missing', null, false],
  ];

  for (const [actual, op, value, expected] of cases) {
    test(`${JSON.stringify(actual)} ${op} ${JSON.stringify(value)} is ${expected}`, () => {
      assert.equal(check(actual, op, value), expected);
    });
  }

  test('contains_any matches Bangla across NFC and NFD forms', () => {
    const composed = 'টাকা পাঠাও ো';
    const decomposed = 'ো';
    assert.equal(check(composed, 'contains_any', [decomposed]), true);
  });

  test('a missing fact is false for every operator except is_missing', () => {
    assert.equal(checkMissing('neq', 'a'), false);
    assert.equal(checkMissing('not_in', ['a']), false);
    assert.equal(checkMissing('eq', null), false);
    assert.equal(checkMissing('is_missing', null), true);
    assert.equal(evalCondition({ not: { fact: 'x', op: 'neq', value: 'a' } }, context({})), true);
  });

  test('an empty all is true and an empty any is false', () => {
    assert.equal(evalCondition({ all: [] }, context({})), true);
    assert.equal(evalCondition({ any: [] }, context({})), false);
  });
});

describe('rule ordering and combining', () => {
  const run = (rules) => evaluateRuleset({ rules: sortRules(rules), default: fallback }, context({}));

  test('orders by priority, then id', () => {
    const rules = [rule('b', 1, 'HOLD'), rule('c', 0, 'HOLD'), rule('a', 1, 'HOLD')];
    assert.deepEqual(run(rules).matchedIds, ['c', 'a', 'b']);
  });

  test('a matching stop rule halts later rules', () => {
    const rules = [rule('a', 1, 'HOLD', { stop: true }), rule('b', 2, 'DECLINE')];
    assert.deepEqual(run(rules).matchedIds, ['a']);
  });

  test('a stop rule that does not match has no effect', () => {
    const rules = [rule('a', 1, 'DECLINE', { stop: true, when: { any: [] } }), rule('b', 2, 'HOLD')];
    assert.deepEqual(run(rules).matchedIds, ['b']);
  });

  test('uses the default when nothing matches', () => {
    assert.deepEqual(combineOutcomes([], fallback), {
      decision: 'APPROVE', reasons: ['NONE'], matchedIds: [], freezeCandidate: false,
    });
  });

  test('takes the most severe decision and keeps reasons in order', () => {
    const outcome = run([
      rule('a', 1, 'HOLD', { reason: 'MULE_ACTIVITY' }),
      rule('b', 2, 'DECLINE', { reason: 'CARD_TESTING', freeze: true }),
      rule('c', 3, 'APPROVE', { reason: 'MULE_ACTIVITY' }),
    ]);
    assert.deepEqual(outcome, {
      decision: 'DECLINE',
      reasons: ['MULE_ACTIVITY', 'CARD_TESTING'],
      matchedIds: ['a', 'b', 'c'],
      freezeCandidate: true,
    });
  });

  test('drops NONE only when another reason exists', () => {
    const quiet = rule('a', 1, 'APPROVE', { reason: 'NONE' });
    const loud = rule('b', 2, 'HOLD', { reason: 'MULE_ACTIVITY' });
    assert.deepEqual(run([quiet, loud]).reasons, ['MULE_ACTIVITY']);
    assert.deepEqual(run([quiet]).reasons, ['NONE']);
  });
});
