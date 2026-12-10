import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { parseAndValidate } from '../src/validation.js';
import {
  bill, card, cashout, customer, event, login, makeTestApp, openNight, remittance, ruleset, salary, send,
  startEvent, transfer,
} from './helpers.js';

const parse = (value) => parseAndValidate(typeof value === 'string' ? value : JSON.stringify(value));
const rejects = (value, code) => assert.throws(() => parse(value), { status: 400, code });

const without = (object, key) => {
  const { [key]: _removed, ...rest } = object;
  return rest;
};

describe('parseAndValidate', () => {
  const valid = transfer();

  const cases = [
    ['invalid JSON text', '{"seq":', 'MALFORMED_JSON'],
    ['a JSON array body', '[]', 'MALFORMED_JSON'],
    ['a JSON null body', 'null', 'MALFORMED_JSON'],
    ['a missing seq', without(valid, 'seq'), 'MISSING_FIELD'],
    ['a null required field', { ...valid, device_id: null }, 'MISSING_FIELD'],
    ['a string seq', { ...valid, seq: '1' }, 'INVALID_FIELD'],
    ['amount 0', { ...valid, amount: 0 }, 'INVALID_FIELD'],
    ['a fractional amount', { ...valid, amount: 10.5 }, 'INVALID_FIELD'],
    ['a boolean amount', { ...valid, amount: true }, 'INVALID_FIELD'],
    ['an unknown rail', { ...valid, rail: 'SWIFT' }, 'INVALID_FIELD'],
    ['a +05:00 timestamp', { ...valid, ts: '2026-12-10T22:00:00+05:00' }, 'INVALID_FIELD'],
    ['an impossible date', { ...valid, ts: '2026-02-30T22:00:00+06:00' }, 'INVALID_FIELD'],
    ['an unknown type', { ...valid, type: 'FOO' }, 'UNKNOWN_TYPE'],
    ['a non-string memo', { ...valid, memo: 5 }, 'INVALID_FIELD'],
    ['a counterparty without the first_seen key',
      { ...valid, counterparty: without(valid.counterparty, 'first_seen') }, 'MISSING_FIELD'],
    ['a malformed first_seen',
      { ...valid, counterparty: { ...valid.counterparty, first_seen: 'yesterday' } }, 'INVALID_FIELD'],
    ['a session config with a fractional balance',
      startEvent({ accounts: { 'A-1': 1.5 } }), 'INVALID_FIELD'],
    ['a RULES_UPDATE without rules', event('RULES_UPDATE'), 'MISSING_FIELD'],
  ];

  for (const [name, input, code] of cases) {
    test(`rejects ${name} with ${code}`, () => rejects(input, code));
  }

  test('accepts first_seen: null, an absent or null memo and unknown extra fields', () => {
    assert.deepEqual(parse(valid), valid);
    assert.doesNotThrow(() => parse({ ...valid, memo: null }));
    assert.doesNotThrow(() => parse({ ...valid, surprise: { nested: 1 } }));
  });

  test('accepts a SESSION_START and a SESSION_END', () => {
    assert.doesNotThrow(() => parse(startEvent()));
    assert.doesNotThrow(() => parse(event('SESSION_END')));
  });
});

describe('POST /decide errors', () => {
  let app;
  before(async () => { app = await makeTestApp(); });
  after(() => app.close());

  const expectError = (response, code) =>
    assert.deepEqual(response, { status: 400, body: { error: code } });

  test('answers MALFORMED_JSON for a broken body', async () => {
    expectError(await send(app.baseUrl, 'not json'), 'MALFORMED_JSON');
  });

  test('reads the body even without a content type', async () => {
    const response = await fetch(`${app.baseUrl}/decide`, {
      method: 'POST', body: new TextEncoder().encode(JSON.stringify(bill({ sessionId: 'nobody' }))),
    });
    assert.deepEqual(await response.json(), { error: 'UNKNOWN_SESSION' });
  });

  test('answers UNKNOWN_SESSION without a SESSION_START', async () => {
    expectError(await send(app.baseUrl, bill({ sessionId: 'nobody' })), 'UNKNOWN_SESSION');
  });

  test('answers UNKNOWN_ACCOUNT for an unknown source or INTERNAL payee', async () => {
    const night = await openNight(app.baseUrl);
    expectError(await night.post(bill, { account: 'A-9' }), 'UNKNOWN_ACCOUNT');
    expectError(await night.post(transfer, { rail: 'INTERNAL', to: 'A-9' }), 'UNKNOWN_ACCOUNT');
  });

  test('leaves the seq free for a corrected resend after a 400', async () => {
    const { sessionId } = await openNight(app.baseUrl);
    expectError(await send(app.baseUrl, bill({ sessionId, seq: 2, amount: -1 })), 'INVALID_FIELD');
    const retry = await send(app.baseUrl, bill({ sessionId, seq: 2, amount: 10 }));
    assert.equal(retry.status, 200);
    assert.equal(retry.body.balance_after, 90);
  });

  test('GET /health answers ok', async () => {
    const response = await fetch(`${app.baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });
});

describe('every event type', () => {
  const who = { customer: customer() };
  const events = [
    startEvent(), event('SESSION_END'), event('RULES_UPDATE', { rules: ruleset() }),
    event('ANALYST_VERDICT', { ref_seq: 2, verdict: 'LEGIT' }), login(), event('SIM_SWAP', who),
    event('DEVICE_CHANGE', { ...who, old_device_id: 'D-1', new_device_id: 'D-2' }),
    event('PASSWORD_RESET', { ...who, device_id: 'D-1', method: 'OTP' }),
    event('BENEFICIARY_ADD', { ...who, beneficiary: { account_id: 'X', bank: 'B', name: 'N' } }),
    salary(), remittance(), bill(), card(), cashout(), transfer(),
  ];

  test('all 15 types are accepted', () => {
    assert.equal(new Set(events.map((e) => e.type)).size, 15);
    for (const valid of events) assert.doesNotThrow(() => parse(valid), valid.type);
  });
});
