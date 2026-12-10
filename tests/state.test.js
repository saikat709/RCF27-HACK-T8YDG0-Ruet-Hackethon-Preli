import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  bill, compiledRule, event, login, makeTestApp, openNight, ruleset, send, transfer,
} from './helpers.js';

const when = (fact, op, value) => ({ fact, op, value });
const RULES = {
  hold11: compiledRule('HOLD', { when: when('event.amount', 'eq', 11) }),
  decline12: compiledRule('DECLINE', { when: when('event.amount', 'eq', 12) }),
  stopper: compiledRule('APPROVE', { stop: true }),
  reader: compiledRule('APPROVE', {
    when: { all: [
      when('f.out_cnt_60m', 'gte', 0), when('f.out_sum_30m_inc', 'gte', 0),
      when('account.balance', 'gte', 0), when('f.mins_since_sim_swap', 'gte', 0),
    ] },
  }),
  disabled: compiledRule('HOLD', { when: when('txn.hour', 'gte', 0) }),
  failed: compiledRule('APPROVE', { when: when('f.failed_logins_45m', 'gte', 0) }),
};

/** Small seeded generator, so a failing run can be repeated. */
function seeded(seed) {
  let state = seed;
  return (limit) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
}

describe('state across events', () => {
  let app;
  before(async () => { app = await makeTestApp(RULES); });
  after(() => app.close());
  const post = (payload) => send(app.baseUrl, payload);

  test('history survives duplicates, invalid events and a ruleset change', async () => {
    const { sessionId } = await openNight(app.baseUrl, { rules: ['hold11', 'decline12'] });
    const first = bill({ sessionId, seq: 2, amount: 10 });
    await post(first);
    await post(bill({ sessionId, seq: 3, amount: 11 }));
    await post(bill({ sessionId, seq: 4, amount: 12 }));
    await post(first);
    assert.equal((await post(bill({ sessionId, seq: 5, amount: -1 }))).status, 400);
    const rules = ruleset(['stopper', 'reader', 'disabled']);
    rules.rules[2].enabled = false;
    await post(event('RULES_UPDATE', { sessionId, seq: 5, rules }));

    const { body } = await post(bill({ sessionId, seq: 6, amount: 7 }));
    assert.deepEqual(body.facts, {
      'f.out_cnt_60m': 3, 'f.out_sum_30m_inc': 40, 'account.balance': 79, 'f.mins_since_sim_swap': null,
    });
    assert.deepEqual([body.matched_rules, body.balance_after], [['stopper'], 72]);
  });

  test('a late event after a 1500 ms gap leaves no trace in history', async () => {
    const { sessionId } = await openNight(app.baseUrl, { rules: ['failed'] });
    const startedAt = Date.now();
    await post(bill({ sessionId, seq: 3 }));
    const waited = Date.now() - startedAt;
    assert.ok(waited >= 1490 && waited < 2500, `waited ${waited} ms`);
    assert.equal((await post(login({ sessionId, seq: 2, success: false }))).body.error, 'STALE_SEQ');
    assert.equal((await post(bill({ sessionId, seq: 4 }))).body.facts['f.failed_logins_45m'], 0);
  });

  test('payments queued behind a delayed update use the new rules', async () => {
    const { sessionId } = await openNight(app.baseUrl);
    const queued = [3, 4].map((seq) => post(bill({ sessionId, seq, amount: 12 })));
    await sleep(30);
    await post(event('RULES_UPDATE', { sessionId, seq: 2, rules: ruleset(['decline12']) }));
    for (const { body } of await Promise.all(queued)) assert.equal(body.decision, 'DECLINE');
  });

  for (const seed of [23, 519, 20261210]) {
    test(`INTERNAL transfers conserve money across five concurrent nights (seed ${seed})`, async () => {
      const opening = { 'A-1': 100, 'A-2': 100, 'A-3': 100 };
      const accounts = Object.keys(opening);
      const random = seeded(seed);
      const nights = await Promise.all(Array.from({ length: 5 }, () => openNight(app.baseUrl, { accounts: opening })));
      const deliveries = nights.flatMap(({ sessionId }) => {
        const balances = { ...opening }; // independent oracle, applied in seq order
        return Array.from({ length: 6 }, (_, i) => {
          const from = accounts[random(3)];
          const to = accounts[(accounts.indexOf(from) + 1 + random(2)) % 3];
          const amount = 1 + random(80);
          const affordable = balances[from] >= amount;
          if (affordable) {
            balances[from] -= amount;
            balances[to] += amount;
          }
          assert.equal(Object.values(balances).reduce((a, b) => a + b), 300);
          const payment = transfer({ sessionId, seq: i + 2, account: from, to, rail: 'INTERNAL', amount });
          return { payment, expected: [affordable ? 'APPROVE' : 'DECLINE', balances[from]] };
        });
      });
      // Interleave the nights and reorder each wave; each seq arrives well inside the gap.
      const shuffled = deliveries.map((d) => [random(1000), d]).sort((a, b) => a[0] - b[0]).map(([, d]) => d);
      await Promise.all(shuffled.map(async ({ payment, expected }) => {
        const { body } = await post(payment);
        assert.deepEqual([body.decision, body.balance_after], expected);
      }));
    });
  }
});
