import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  applyOutcomeOverrides, detectDecision, detectFreeze, detectReason, detectStop,
} from '../src/rules/outcome.js';
import { verify } from '../src/rules/verifier.js';
import { compiledRule, GOLDEN_RULES } from './helpers.js';

const leaf = (fact, op, value) => ({ fact, op, value });
const errorsFor = (when, text = 'hold it') => verify(text, compiledRule('HOLD', { when }));

describe('verifier', () => {
  const rejected = [
    ['an unknown fact name', leaf('f.made_up', 'gte', 1), 'unknown fact f.made_up'],
    ['an unknown event field', leaf('event.risk', 'gte', 1), 'unknown fact event.risk'],
    ['a bad operator', leaf('event.amount', 'over', 1), 'unknown op over'],
    ['a string value for gte', leaf('event.amount', 'gte', '1'), 'wrong value type for op gte'],
    ['a non-array value for in', leaf('event.rail', 'in', 'NPSB'), 'wrong value type for op in'],
    ['a node with two kinds', { all: [], any: [] }, 'each condition must be exactly one of a leaf, all, any or not'],
  ];

  for (const [name, when, error] of rejected) {
    test(`rejects ${name}`, () => assert.deepEqual(errorsFor(when), [error]));
  }

  test('rejects conditions nested more than 6 deep', () => {
    let when = leaf('event.amount', 'gte', 1);
    for (let i = 0; i < 6; i += 1) when = { not: when };
    assert.deepEqual(errorsFor(when), ['condition is nested too deeply']);
  });

  test('rejects an invalid outcome', () => {
    const errors = verify('x', { when: { all: [] }, then: { decision: 'BLOCK' }, stop: 'yes' });
    assert.equal(errors.length, 4);
  });

  test('rejects a rule that drops a number from the text', () => {
    assert.deepEqual(errorsFor(leaf('event.amount', 'gte', 5), 'hold 5000 or more'), [
      'number 5000 from the text is missing',
    ]);
  });

  test('rejects a rule that changes a quoted value', () => {
    assert.deepEqual(errorsFor(leaf('event.memo', 'eq', 'cash'), 'memo is "Cash"'), [
      'quoted value "Cash" is missing',
    ]);
  });

  const mistranslations = [
    ['5000 turned into 50000', leaf('event.amount', 'gt', 50000), 'amount is more than 5000'],
    ['1 turned into 7, although "10" contains a 1', leaf('f.out_count_10m', 'gte', 7), '1 or more in the 10 minutes before'],
    ['"more than" turned into lt', leaf('event.amount', 'lt', 5000), 'amount is more than 5000 Taka'],
    ['"no more than" turned into gt', leaf('event.amount', 'gt', 5000), 'amount is no more than 5000 Taka'],
    ['"at least" turned into gt', leaf('event.amount', 'gt', 5000), 'amount is at least 5000 Taka'],
    ['"or less" turned into gte', leaf('f.mins_since_sim_swap', 'gte', 60), 'swapped 60 minutes ago or less'],
  ];

  for (const [name, when, text] of mistranslations) {
    test(`rejects ${name}`, () => assert.equal(errorsFor(when, text).length, 1));
  }

  for (const band of ['18-25', '26-35', '36-45', '46-59']) {
    test(`accepts the age band ${band} said as a range in words`, () => {
      const [from, to] = band.split('-');
      const when = leaf('event.customer.age_band', 'eq', band);
      assert.deepEqual(errorsFor(when, `the customer is aged ${from} to ${to}`), []);
    });
  }

  test('accepts an undefined feature whose name omits the window number', () => {
    const when = leaf('UNKNOWN.crypto_purchases', 'gt', 2);
    assert.deepEqual(errorsFor(when, 'crypto purchases in the 30 minutes before are more than 2'), []);
  });

  for (const { name, text, expected } of GOLDEN_RULES) {
    test(`accepts the golden rule ${name}`, () => assert.deepEqual(verify(text, expected), []));
  }
});

describe('outcome detection', () => {
  for (const { name, text, expected } of GOLDEN_RULES) {
    test(`reads reason, freeze and stop from ${name}`, () => {
      assert.equal(detectReason(text), expected.then.reason);
      assert.equal(detectFreeze(text), expected.then.freeze);
      assert.equal(detectStop(text), expected.stop);
      assert.ok([expected.then.decision, null].includes(detectDecision(text)));
    });

    test(`keeps a correct translation of ${name} unchanged`, () => {
      assert.deepEqual(applyOutcomeOverrides(text, expected), expected);
    });
  }

  for (const phrase of ['freeze that account', 'freezing their account']) {
    test(`trusts the model on freeze for "${phrase}"`, () => {
      const model = compiledRule('DECLINE', { freeze: true });
      assert.equal(applyOutcomeOverrides(`Decline it and ${phrase}.`, model).then.freeze, true);
    });
  }

  test('leaves an ambiguous decision to the model', () => {
    assert.equal(detectDecision('when both of these hold, decline it'), null);
  });

  test('overrides a wrong outcome with the words in the text', () => {
    const wrong = compiledRule('APPROVE', { reason: 'NONE', freeze: true });
    const fixed = applyOutcomeOverrides('Hold it as mule activity and keep checking the rest.', wrong);
    assert.deepEqual(fixed.then, { decision: 'HOLD', reason: 'MULE_ACTIVITY', freeze: false });
    assert.equal(fixed.stop, false);
  });
});
