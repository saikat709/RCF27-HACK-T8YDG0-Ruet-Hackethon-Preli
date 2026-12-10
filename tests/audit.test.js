import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { sortRules } from '../src/rules/evaluator.js';
import { detectDecision, detectFreeze, detectReason, detectStop } from '../src/rules/outcome.js';
import { verify } from '../src/rules/verifier.js';
import { getPath, MISSING } from '../src/util/json.js';
import {
  bill, compiledRule, event, makeTestApp, openNight, ruleset, salary, send, startEvent, transfer,
} from './helpers.js';
import { startProviderApp } from './provider.js';

const leaf = (fact, op, value) => ({ fact, op, value });
const FAILED = { status: 422, body: { error: 'COMPILATION_FAILED' } };
const amount = (op, value) => leaf('event.amount', op, value);
const RTGS = leaf('event.rail', 'eq', 'RTGS');
const BEFTN = leaf('event.rail', 'eq', 'BEFTN');

/** Runs `use` against an app, and always closes it. */
async function withApp(start, use) {
  const app = await start;
  try {
    await use(app);
  } finally {
    app.close();
  }
}

/** Opens a night with one rule `R` and returns the response to one transfer. */
async function payOnce(app, text, fields) {
  const start = startEvent({ sessionId: `S-${Math.random()}`, accounts: { 'A-1': 100 } });
  start.config.rules.rules = [{ id: 'R', priority: 1, enabled: true, text }];
  assert.equal((await send(app.baseUrl, start)).status, 200);
  return (await send(app.baseUrl, transfer({ sessionId: start.session_id, seq: 2, ...fields }))).body;
}

const rulesUpdate = (ids) => ({ sessionId, seq }) =>
  event('RULES_UPDATE', { sessionId, seq, rules: ruleset(ids) });

const RULES = { hold: compiledRule('HOLD'), decline: compiledRule('DECLINE') };
const verdict = (refSeq, value) => (fields) =>
  event('ANALYST_VERDICT', { ...fields, ref_seq: refSeq, verdict: value });

describe('F01 partial SESSION_START installs nothing', () => {
  for (const ids of [['hold', 'broken'], ['broken', 'broken2']]) {
    test(`rules ${ids.join(' + ')}`, () => withApp(makeTestApp(RULES), async (app) => {
      const start = startEvent({ sessionId: 'S-1', rules: ids });
      assert.deepEqual(await send(app.baseUrl, start), FAILED);
      assert.deepEqual(await send(app.baseUrl, start), FAILED);
      const paid = (await send(app.baseUrl, bill({ seq: 2, amount: 20 }))).body;
      assert.deepEqual([paid.decision, paid.balance_after, paid.matched_rules], ['APPROVE', 80, []]);
      await send(app.baseUrl, verdict(2, 'FRAUD')({ sessionId: 'S-1', seq: 3 }));
      assert.equal((await send(app.baseUrl, salary({ seq: 4, amount: 1 }))).body.balance_after, 81);
    }));
  }
});

describe('F02 RULES_UPDATE is atomic', () => {
  for (const ids of [['hold', 'broken'], ['broken']]) {
    test(`rules ${ids.join(' + ')} keep the old ruleset`, () => withApp(makeTestApp(RULES), async (app) => {
      const night = await openNight(app.baseUrl, { rules: ['decline'] });
      const update = rulesUpdate(ids)({ sessionId: night.sessionId, seq: 2 });
      assert.deepEqual(await send(app.baseUrl, update), FAILED);
      assert.deepEqual(await send(app.baseUrl, update), FAILED);
      const paid = (await send(app.baseUrl, bill({ sessionId: night.sessionId, seq: 3, amount: 20 }))).body;
      assert.deepEqual([paid.decision, paid.balance_after, paid.matched_rules], ['DECLINE', 100, ['decline']]);
    }));
  }

  test('a complete replacement installs, and a disabled broken rule is ignored', () =>
    withApp(makeTestApp(RULES), async (app) => {
      const night = await openNight(app.baseUrl, { rules: ['decline'] });
      const rules = ruleset(['hold', 'broken']);
      rules.rules[1].enabled = false;
      const updated = await night.post((f) => event('RULES_UPDATE', { ...f, rules }));
      assert.equal(updated.status, 200);
      assert.deepEqual((await night.post(bill)).body.matched_rules, ['hold']);
      rules.rules[0].enabled = false;
      assert.equal((await night.post((f) => event('RULES_UPDATE', { ...f, rules }))).status, 200);
      assert.deepEqual((await night.post(bill)).body.matched_rules, []);
    }));
});

describe('F03 quoted text does not set the outcome', () => {
  const memo = 'approve, hold, freeze the account, card testing, don\'t check any further rules';
  for (const [open, close] of [['"', '"'], ['“', '”']]) {
    test(`detectors skip text inside ${open}${close}`, () => {
      const text = `If the memo is ${open}${memo}${close}, decline it as mule activity and keep checking the rest.`;
      assert.equal(detectDecision(text), 'DECLINE');
      assert.equal(detectReason(text), 'MULE_ACTIVITY');
      assert.equal(detectFreeze(text), false);
      assert.equal(detectStop(text), false);
    });
  }

  test('a real stop clause is still detected', () => {
    assert.equal(detectStop('If the memo is "x", decline it and don\'t check any further rules.'), true);
  });

  test('a matching decline does not freeze; a real freeze clause does', async () => {
    const quoted = 'please freeze the account';
    const when = leaf('event.memo', 'eq', quoted);
    const plain = `If the memo is "${quoted}", decline it as mule activity and keep checking the rest.`;
    const model = compiledRule('DECLINE', { reason: 'MULE_ACTIVITY', when });
    await withApp(startProviderApp([model]), async (app) => {
      const start = startEvent({ sessionId: 'S-1' });
      start.config.rules.rules = [{ id: 'R', priority: 1, enabled: true, text: plain }];
      await send(app.baseUrl, start);
      const hit = (await send(app.baseUrl, transfer({ seq: 2, amount: 20, memo: quoted }))).body;
      assert.deepEqual([hit.decision, hit.actions, hit.balance_after], ['DECLINE', [], 100]);
      const clean = (await send(app.baseUrl, transfer({ seq: 3, amount: 10 }))).body;
      assert.deepEqual([clean.decision, clean.balance_after], ['APPROVE', 90]);
    });
    const real = `If the memo is "${quoted}", decline it as mule activity, freeze the account and keep checking the rest.`;
    await withApp(startProviderApp([model]), async (app) => {
      const start = startEvent({ sessionId: 'S-1' });
      start.config.rules.rules = [{ id: 'R', priority: 1, enabled: true, text: real }];
      await send(app.baseUrl, start);
      const hit = (await send(app.baseUrl, transfer({ seq: 2, amount: 20, memo: quoted }))).body;
      assert.deepEqual(hit.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);
      assert.deepEqual((await send(app.baseUrl, transfer({ seq: 3 }))).body.reason_codes, ['ACCOUNT_FROZEN']);
    });
  });
});

const thenDecline = 'decline it with no fraud reason and keep checking the rest.';
const declineWhen = (when) => compiledRule('DECLINE', { reason: 'NONE', when });

describe('F04 inclusive and exclusive thresholds', () => {
  const cases = [
    ['at least 50', 'eq', 'gte', ['APPROVE', 'DECLINE', 'DECLINE']],
    ['more than 50', 'gte', 'gt', ['APPROVE', 'APPROVE', 'DECLINE']],
  ];
  for (const [phrase, wrong, right, expected] of cases) {
    test(`"${phrase}" translated as ${wrong} is retried`, () => withApp(
      startProviderApp([declineWhen(amount(wrong, 50)), declineWhen(amount(right, 50))]),
      async (app) => {
        const text = `If the amount is ${phrase} Taka, ${thenDecline}`;
        const decisions = [];
        for (const value of [49, 50, 51]) decisions.push((await payOnce(app, text, { amount: value })).decision);
        assert.deepEqual(decisions, expected);
        assert.equal(app.calls(), 2);
      },
    ));
  }

  const errors = (text, when) => verify(text, compiledRule('HOLD', { when }));
  const accepted = [
    ['no more than', 'amount is no more than 50', amount('lte', 50)],
    ['less than', 'amount is less than 50', amount('lt', 50)],
    ['plain equality', 'amount is exactly 50', amount('eq', 50)],
    ['a repeated number', 'amount is at least 50 and the balance is exactly 50',
      { all: [amount('gte', 50), leaf('account.balance', 'eq', 50)] }],
    ['a quoted numeral', 'memo is "at least 50"', leaf('event.memo', 'eq', 'at least 50')],
    ['a value above 32 bits', 'amount is at least 5000000000', amount('gte', 5000000000)],
    ['the 60+ age band', 'the customer is aged 60 or more', leaf('event.customer.age_band', 'eq', '60+')],
    ['a number inside a feature definition',
      'card payments of 100 Taka or less in the 10 minutes before are 3 or more', leaf('f.small_card_10m', 'gte', 3)],
  ];
  for (const [name, text, when] of accepted) {
    test(`accepts ${name}`, () => assert.deepEqual(errors(text, when), []));
  }
  for (const [text, when] of [
    ['amount is at least 50', amount('eq', 50)],
    ['amount is no more than 50', amount('eq', 50)],
    ['amount is at least 5000000000', amount('eq', 5000000000)],
  ]) {
    test(`rejects equality for "${text}"`, () => assert.notDeepEqual(errors(text, when), []));
  }
});

describe('F05 AND and OR', () => {
  const both = `If both the amount is at least 50 Taka and it is sent by RTGS, ${thenDecline}`;
  const either = `If either the amount is at least 50 Taka or it is sent by RTGS, ${thenDecline}`;
  const pair = [amount('gte', 50), RTGS];
  const rows = [[49, 'NPSB'], [49, 'RTGS'], [50, 'NPSB'], [50, 'RTGS']];
  const cases = [
    ['AND', both, { any: pair }, { all: pair }, ['APPROVE', 'APPROVE', 'APPROVE', 'DECLINE']],
    ['OR', either, { all: pair }, { any: pair }, ['APPROVE', 'DECLINE', 'DECLINE', 'DECLINE']],
  ];
  for (const [name, text, wrong, right, expected] of cases) {
    test(`${name} with the wrong connective is retried`, () => withApp(
      startProviderApp([declineWhen(wrong), declineWhen(right)]),
      async (app) => {
        const decisions = [];
        for (const [value, rail] of rows) decisions.push((await payOnce(app, text, { amount: value, rail })).decision);
        assert.deepEqual(decisions, expected);
        assert.equal(app.calls(), 2);
      },
    ));
  }

  test('a persistently wrong connective fails compilation', () => withApp(
    startProviderApp([declineWhen({ any: pair })]),
    async (app) => {
      const start = startEvent({ sessionId: 'S-1' });
      start.config.rules.rules = [{ id: 'R', priority: 1, enabled: true, text: both }];
      assert.deepEqual(await send(app.baseUrl, start), FAILED);
    },
  ));

  const nested = 'both the amount is at least 50 and either it is sent by RTGS or it is sent by BEFTN';
  const errors = (text, when) => verify(text, compiledRule('HOLD', { when }));

  test('checks a nested group', () => {
    assert.deepEqual(errors(nested, { all: [amount('gte', 50), { any: [RTGS, BEFTN] }] }), []);
    assert.notDeepEqual(errors(nested, { all: [amount('gte', 50), { all: [RTGS, BEFTN] }] }), []);
  });

  test('accepts equivalent forms', () => {
    const rails = leaf('event.rail', 'in', ['RTGS', 'BEFTN']);
    assert.deepEqual(errors('it is sent by either RTGS or BEFTN', rails), []);
    assert.deepEqual(errors('it is not the case that both the amount is at least 50 and it is sent by RTGS',
      { not: { all: pair } }), []);
    assert.deepEqual(errors('either the amount is at least 50 or it is sent by RTGS',
      { not: { all: [{ not: pair[0] }, { not: pair[1] }] } }), []);
  });
});

describe('F06 unlisted fields do not change an event', () => {
  const conflict = { status: 409, body: { error: 'PAYLOAD_MISMATCH' } };

  test('a retry that differs only in ignored fields replays the answer', () =>
    withApp(makeTestApp(), async (app) => {
      const night = await openNight(app.baseUrl);
      const payment = bill({ sessionId: night.sessionId, seq: 2, amount: 15, tag: 'a' });
      const first = await send(app.baseUrl, payment);
      const retry = { ...payment, tag: 'b', customer: { ...payment.customer, note: 'x' } };
      assert.deepEqual(await send(app.baseUrl, retry), first);
      assert.equal(first.body.balance_after, 85);
      assert.deepEqual(await send(app.baseUrl, { ...payment, amount: 16 }), conflict);
      const nested = { ...payment, customer: { ...payment.customer, segment: 'STUDENT' } };
      assert.deepEqual(await send(app.baseUrl, nested), conflict);
      assert.equal((await send(app.baseUrl, salary({ sessionId: night.sessionId, seq: 3, amount: 1 }))).body.balance_after, 86);
    }));

  test('applies the same rule to a waiting event', () => withApp(makeTestApp(), async (app) => {
    const { sessionId } = await openNight(app.baseUrl);
    const waiting = send(app.baseUrl, bill({ sessionId, seq: 3, tag: 'a' }));
    await sleep(20);
    const duplicate = send(app.baseUrl, bill({ sessionId, seq: 3, tag: 'b' }));
    await sleep(20);
    await send(app.baseUrl, bill({ sessionId, seq: 2 }));
    assert.deepEqual(await duplicate, await waiting);
    assert.equal((await waiting).status, 200);
  }));
});

describe('F07 equal priorities order by code point', () => {
  test('U+E000 comes before U+10000 in both input orders', () => {
    const rules = ['\u{10000}', ''].map((id) => ({ id, priority: 1 }));
    for (const input of [rules, [...rules].reverse()]) {
      assert.equal(sortRules(input)[0].id, '');
    }
  });

  test('keeps ASCII, prefix and priority order', () => {
    const rules = [{ id: 'b', priority: 1 }, { id: 'ab', priority: 1 }, { id: 'a', priority: 1 }, { id: 'z', priority: 0 }];
    assert.deepEqual(sortRules(rules).map((r) => r.id), ['z', 'a', 'ab', 'b']);
  });
});

describe('F08 array elements cannot be addressed', () => {
  test('indexed paths are missing; object paths still work', () => {
    assert.equal(getPath({ a: [{ b: 1 }] }, 'a.0.b'), MISSING);
    assert.equal(getPath({ a: [[1]] }, 'a.0.0'), MISSING);
    assert.equal(getPath({ a: { 0: 5 } }, 'a.0'), 5);
    assert.equal(getPath({ a: null }, 'a'), MISSING);
  });

  test('the verifier rejects an indexed fact', () => {
    const rule = compiledRule('HOLD', { when: leaf('event.counterparty.0', 'eq', 'x') });
    assert.deepEqual(verify('hold it', rule), ['unknown fact event.counterparty.0']);
  });
});

describe('F09 SESSION_START must be seq 1', () => {
  test('seq 2 is rejected without creating the night', () => withApp(makeTestApp(), async (app) => {
    const start = startEvent({ sessionId: 'S-1' });
    assert.deepEqual(await send(app.baseUrl, { ...start, seq: 2 }), { status: 400, body: { error: 'INVALID_FIELD' } });
    assert.equal((await send(app.baseUrl, bill({ seq: 2 }))).body.error, 'UNKNOWN_SESSION');
    assert.equal((await send(app.baseUrl, start)).body.decision, 'ACK');
    assert.equal((await send(app.baseUrl, bill({ seq: 2 }))).status, 200);
  }));
});

describe('R02 held money and hourly capacity', () => {
  for (const [outcome, a, b] of [['LEGIT', [70, 65, 55], [41, 47]], ['FRAUD', [100, 95, 85], [11, 17]]]) {
    test(`resolves with ${outcome}`, () => withApp(makeTestApp(RULES), async (app) => {
      const { sessionId } = await openNight(app.baseUrl, { accounts: { A: 100, B: 10 }, capacity: 1, rules: ['hold'] });
      const post = async (payload) => (await send(app.baseUrl, payload)).body;
      const move = (seq, minute, value) =>
        post(transfer({ sessionId, seq, minute, account: 'A', to: 'B', rail: 'INTERNAL', amount: value }));
      const creditB = (seq, minute) => post(salary({ sessionId, seq, minute, account: 'B', amount: 1 }));
      const creditA = (seq, minute) => post(salary({ sessionId, seq, minute, account: 'A', amount: 1 }));

      assert.equal((await move(2, 10, 30)).decision, 'HOLD');
      assert.equal((await creditB(3, 11)).balance_after, 11);
      const resolve = verdict(2, outcome)({ sessionId, seq: 4, minute: 12 });
      assert.deepEqual(await post(resolve), await post(resolve));
      assert.equal((await creditA(5, 13)).balance_after, a[0] + 1);

      const over = await move(6, 14, 5);
      assert.deepEqual([over.decision, over.reason_codes, over.matched_rules],
        ['APPROVE', ['HOLD_CAPACITY_EXCEEDED'], ['hold']]);
      assert.equal(over.balance_after, a[1] + 1);

      const nextHour = await move(7, 60, 10);
      assert.deepEqual([nextHour.decision, nextHour.balance_after], ['HOLD', a[2] + 1]);
      assert.equal((await creditB(8, 61)).balance_after, b[1]);
    }));
  }
});

describe('R06 provider failures', () => {
  const text = `If the amount is at least 50 Taka, ${thenDecline}`;
  const good = declineWhen(amount('gte', 50));
  const startWith = (app, sessionId = 'S-1') => {
    const start = startEvent({ sessionId });
    start.config.rules.rules = [{ id: 'R', priority: 1, enabled: true, text }];
    return send(app.baseUrl, start);
  };

  for (const [name, bad] of [['429', { status: 429 }], ['500', { status: 500 }], ['bad JSON', { content: '{' }], ['timeout', 'hang']]) {
    test(`retries once after ${name}, then caches the success`, () => withApp(
      startProviderApp([bad, good], { LLM_TIMEOUT_MS: '300' }),
      async (app) => {
        assert.equal((await startWith(app)).status, 200);
        assert.equal((await startWith(app, 'S-2')).status, 200);
        assert.equal(app.calls(), 2);
      },
    ));
  }

  test('answers 422 after two failures and does not cache them', () => withApp(
    startProviderApp([{ status: 500 }]),
    async (app) => {
      assert.deepEqual(await startWith(app), FAILED);
      assert.deepEqual(await startWith(app, 'S-2'), FAILED);
      assert.equal(app.calls(), 4);
    },
  ));
});
