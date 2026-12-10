import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildFactsOutput, collectFactRefs, createFactContext } from '../src/features/facts.js';
import { computeFeature, FEATURES } from '../src/features/registry.js';
import { MISSING } from '../src/util/json.js';
import { toEpochSeconds } from '../src/util/time.js';
import {
  bill, card, cashout, customer, event, loadFixture, login, NIGHT0_COMPILED, transfer,
} from './helpers.js';

const toHistory = (events) => events.map((e) => ({
  seq: e.seq, type: e.type, t: toEpochSeconds(e.ts), event: e,
}));
const feature = (name, current, earlier = []) =>
  computeFeature(name, current, toEpochSeconds(current.ts), toHistory(earlier));
const factsFor = (names, current, earlier = []) => {
  const state = { history: toHistory(earlier), fraudPayees: new Set() };
  return buildFactsOutput(names, createFactContext(current, state, 500));
};

describe('features', () => {
  test('there are exactly 49', () => assert.equal(Object.keys(FEATURES).length, 49));

  test('reproduces the Night 0 numbers', () => {
    const events = loadFixture('Night_Watch_Night_0.json').deliveries.map((d) => d.event);
    const current = events[5];
    const earlier = events.slice(0, 5).toSorted((a, b) => a.seq - b.seq);
    assert.equal(feature('f.mins_since_sim_swap', current, earlier), 15);
    assert.equal(feature('f.failed_logins_45m', current, earlier), 2);
    assert.equal(feature('f.out_count_10m', current, earlier), 0);
  });

  test('includes both ends of the window to the second', () => {
    const current = transfer({ seq: 3, minute: 100 });
    const exactly45 = login({ minute: 55, success: false });
    const tooOld = login({ minute: 55 - 1 / 60, success: false });
    assert.equal(feature('f.failed_logins_45m', current, [exactly45]), 1);
    assert.equal(feature('f.failed_logins_45m', current, [tooOld]), 0);
  });

  test('counts the current event only for include-current features', () => {
    const first = card({ amount: 500 });
    assert.equal(feature('f.card_max_120m', first), 500);
    assert.equal(feature('f.card_max_30m', first), MISSING);
    assert.deepEqual(factsFor(['f.card_max_30m'], first), { 'f.card_max_30m': null });
  });

  test('is missing when the current event lacks the key', () => {
    assert.equal(feature('f.card_30m', transfer()), MISSING);
  });

  test('last_memo reads only the latest transfer, even when its memo is null', () => {
    const earlier = [transfer({ seq: 2, memo: 'rent' }), transfer({ seq: 3, memo: null })];
    assert.equal(feature('f.last_memo', transfer({ seq: 4 }), earlier), MISSING);
    assert.equal(feature('f.last_memo', transfer({ seq: 3 }), earlier.slice(0, 1)), 'rent');
  });

  test('distinct values of different types differ', () => {
    const earlier = [cashout({ seq: 2, agent_id: '7' })];
    assert.equal(feature('f.agents_90m', cashout({ seq: 3, agent_id: 7 }), earlier), 2);
  });

  test('history counts events whatever decision they got', () => {
    const declinedForFunds = transfer({ seq: 2, amount: 1_000_000 });
    assert.equal(feature('f.out_count_10m', bill({ seq: 3 }), [declinedForFunds]), 1);
  });

  test('filtered features apply their thresholds', () => {
    const earlier = [card({ seq: 2, amount: 100 }), card({ seq: 3, amount: 101 })];
    assert.equal(feature('f.small_card_10m', card({ seq: 4 }), earlier), 1);
    const transfers = [transfer({ seq: 2, amount: 50 }), transfer({ seq: 3, amount: 70, firstSeen: '2026-01-01' })];
    assert.equal(feature('f.out_new_sum_90m', transfer({ seq: 4 }), transfers), 50);
  });

  test('payee features count different senders', () => {
    const earlier = [transfer({ seq: 2, account: 'A-2' })];
    const current = transfer({ seq: 3 });
    assert.equal(feature('f.payers_60m', current, earlier), 1);
    assert.equal(feature('f.senders_to_cp_60m', current, earlier), 2);
  });
});

describe('built-in facts', () => {
  const one = (name, current, earlier) => factsFor([name], current, earlier)[name];

  test('amount percentage treats a zero monthly average as 1', () => {
    const current = transfer({ amount: 7, customer: customer({ avg_monthly_out: 0 }) });
    assert.equal(one('txn.amount_pct_of_monthly_avg', current), 700);
  });

  test('first_seen_days counts calendar days across a month boundary', () => {
    const current = transfer({ firstSeen: '2026-11-28' });
    assert.equal(one('counterparty.first_seen_days', current), 12);
    assert.equal(one('counterparty.first_seen_days', transfer()), null);
    assert.equal(one('counterparty.is_new', transfer()), true);
  });

  test('geo_is_home is missing on a card payment', () => {
    assert.equal(one('txn.geo_is_home', card()), null);
    assert.equal(one('txn.geo_is_home', transfer()), true);
    assert.equal(one('txn.geo_is_home', transfer({ geo: 'Dhaka' })), false);
  });

  test('hour and balance come from the event and the ledger', () => {
    assert.equal(one('txn.hour', bill()), 22);
    assert.equal(one('account.balance', bill()), 500);
  });

  test('mins_since_beneficiary_add matches customer and payee', () => {
    const added = event('BENEFICIARY_ADD', {
      seq: 2, customer: customer(), beneficiary: { account_id: 'X-1', bank: 'B', name: 'N' },
    });
    const name = 'counterparty.mins_since_beneficiary_add';
    assert.equal(one(name, transfer({ seq: 3, minute: 12 }), [added]), 10);
    assert.equal(one(name, transfer({ seq: 3, to: 'X-2' }), [added]), null);
  });

  test('collects each computed fact once, skipping event fields and unknown names', () => {
    const rules = [
      NIGHT0_COMPILED['R-ATO-02'],
      NIGHT0_COMPILED['R-ATO-03'],
      { when: { not: { fact: 'UNKNOWN.risk_score', op: 'gt', value: 1 } } },
    ];
    assert.deepEqual(collectFactRefs(rules), [
      'f.mins_since_sim_swap', 'counterparty.is_new', 'f.out_count_10m', 'f.failed_logins_45m',
    ]);
  });
});
