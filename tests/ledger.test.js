import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import {
  bill, card, compiledRule, event, IS_TRANSFER, makeTestApp, openNight, remittance, salary, send,
  transfer,
} from './helpers.js';

const RULES = {
  hold: compiledRule('HOLD', { when: IS_TRANSFER }),
  freeze: compiledRule('DECLINE', { when: IS_TRANSFER, freeze: true }),
  fraudPayee: compiledRule('DECLINE', {
    when: { fact: 'counterparty.confirmed_fraud', op: 'eq', value: true },
  }),
};

const TWO_ACCOUNTS = { 'A-1': 100, 'B-1': 10 };
const INTERNAL_80 = { rail: 'INTERNAL', to: 'B-1', amount: 80 };

const verdict = (options) => event('ANALYST_VERDICT', options);

function expectMoney({ status, body }, decision, reasons, balance) {
  assert.equal(status, 200);
  assert.deepEqual(
    { decision: body.decision, reasons: body.reason_codes, balance: body.balance_after },
    { decision, reasons, balance },
  );
  assert.equal(typeof body.explanation, 'string');
}

/** Credits 1 Taka to read an account's current balance. */
async function balanceOf(night, account) {
  const { body } = await night.post(salary, { account, amount: 1 });
  return body.balance_after - 1;
}

describe('ledger', () => {
  let app;
  before(async () => { app = await makeTestApp(RULES); });
  after(() => app.close());

  const open = (options) => openNight(app.baseUrl, options);

  async function heldInternalTransfer() {
    const night = await open({ accounts: TWO_ACCOUNTS, rules: ['hold'] });
    const held = await night.post(transfer, INTERNAL_80);
    expectMoney(held, 'HOLD', ['ACCOUNT_TAKEOVER'], 20);
    return night;
  }

  test('D-01 salary is credited', async () => {
    const night = await open();
    expectMoney(await night.post(salary, { amount: 20 }), 'APPROVE', ['NONE'], 120);
  });

  test('D-02 the whole balance can be spent', async () => {
    const night = await open();
    expectMoney(await night.post(bill, { amount: 100 }), 'APPROVE', ['NONE'], 0);
  });

  test('D-03 spending more than the balance is declined', async () => {
    const night = await open();
    expectMoney(await night.post(card, { amount: 101 }), 'DECLINE', ['INSUFFICIENT_FUNDS'], 100);
  });

  test('D-04 an approved internal transfer credits the receiver', async () => {
    const night = await open({ accounts: TWO_ACCOUNTS });
    expectMoney(await night.post(transfer, INTERNAL_80), 'APPROVE', ['NONE'], 20);
    expectMoney(await night.post(bill, { account: 'B-1', amount: 90 }), 'APPROVE', ['NONE'], 0);
  });

  test('D-05 a held internal transfer reserves the money without crediting', async () => {
    const night = await heldInternalTransfer();
    assert.equal(await balanceOf(night, 'B-1'), 10);
  });

  test('D-06 a FRAUD verdict releases the hold to the sender', async () => {
    const night = await heldInternalTransfer();
    const response = await night.post(verdict, { ref_seq: 2, verdict: 'FRAUD' });
    assert.equal(response.body.decision, 'ACK');
    assert.equal(await balanceOf(night, 'A-1'), 100);
  });

  test('D-07 a LEGIT verdict captures the hold and credits the receiver, once', async () => {
    const night = await heldInternalTransfer();
    await night.post(verdict, { ref_seq: 2, verdict: 'LEGIT' });
    await night.post(verdict, { ref_seq: 2, verdict: 'LEGIT' });
    assert.equal(await balanceOf(night, 'A-1'), 20);
    assert.equal(await balanceOf(night, 'B-1'), 90);
  });

  test('D-08 a full analyst queue turns HOLD into APPROVE', async () => {
    const night = await open({ rules: ['hold'], capacity: 0 });
    const response = await night.post(transfer, { amount: 30 });
    expectMoney(response, 'APPROVE', ['HOLD_CAPACITY_EXCEEDED'], 70);
    assert.deepEqual(response.body.matched_rules, ['hold']);
  });

  test('D-08b capacity is counted per hour of the held event', async () => {
    const night = await open({ rules: ['hold'], capacity: 1 });
    expectMoney(await night.post(transfer, { minute: 10 }), 'HOLD', ['ACCOUNT_TAKEOVER'], 90);
    expectMoney(await night.post(transfer, { minute: 20 }), 'APPROVE', ['HOLD_CAPACITY_EXCEEDED'], 80);
    expectMoney(await night.post(transfer, { minute: 70 }), 'HOLD', ['ACCOUNT_TAKEOVER'], 70);
  });

  async function frozenAccount() {
    const night = await open({ rules: ['freeze'] });
    const response = await night.post(transfer);
    assert.deepEqual(response.body.actions, [{ type: 'FREEZE', account_id: 'A-1' }]);
    expectMoney(response, 'DECLINE', ['ACCOUNT_TAKEOVER'], 100);
    return night;
  }

  test('D-09 frozen is checked before funds', async () => {
    const night = await frozenAccount();
    expectMoney(await night.post(bill, { amount: 101 }), 'DECLINE', ['ACCOUNT_FROZEN'], 100);
  });

  test('D-10 a frozen account still receives money', async () => {
    const night = await frozenAccount();
    expectMoney(await night.post(remittance, { amount: 20 }), 'APPROVE', ['NONE'], 120);
  });

  test('D-11 after a freeze, outgoing payments are declined with no new action', async () => {
    const night = await frozenAccount();
    const next = await night.post(transfer);
    expectMoney(next, 'DECLINE', ['ACCOUNT_FROZEN'], 100);
    assert.deepEqual(next.body.actions, []);
    assert.deepEqual(next.body.matched_rules, []);
  });

  test('D-12 a FRAUD verdict on an approved transfer marks the payee without a refund', async () => {
    const night = await open({ rules: ['fraudPayee'] });
    expectMoney(await night.post(transfer), 'APPROVE', ['NONE'], 90);
    await night.post(verdict, { ref_seq: 2, verdict: 'FRAUD' });
    const next = await night.post(transfer);
    expectMoney(next, 'DECLINE', ['ACCOUNT_TAKEOVER'], 90);
    assert.equal(next.body.facts['counterparty.confirmed_fraud'], true);
  });

  test('D-13 two concurrent withdrawals cannot both spend the same money', async () => {
    const { sessionId } = await open();
    const responses = await Promise.all([2, 3].map((seq) =>
      send(app.baseUrl, bill({ sessionId, seq, amount: 80 }))));
    assert.deepEqual(responses.map((r) => r.body.reason_codes[0]).toSorted(), ['INSUFFICIENT_FUNDS', 'NONE']);
    assert.deepEqual(responses.map((r) => r.body.balance_after), [20, 20]);
  });
});
