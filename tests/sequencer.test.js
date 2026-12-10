import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  bill, compiledRule, event, makeTestApp, openNight, ruleset, salary, send, startEvent,
} from './helpers.js';

const GAP_MS = 200;
const RULES = { decline: compiledRule('DECLINE') };

const rulesUpdate = (ids) => ({ sessionId, seq }) =>
  event('RULES_UPDATE', { sessionId, seq, rules: ruleset(ids) });

describe('sequencer', () => {
  let app;
  before(async () => { app = await makeTestApp(RULES); });
  after(() => app.close());

  const open = (options) => openNight(app.baseUrl, { gapMs: GAP_MS, ...options });
  const post = (payload) => send(app.baseUrl, payload);

  test('processes out-of-order events in seq order', async () => {
    const { sessionId } = await open();
    const third = post(bill({ sessionId, seq: 3, amount: 150 }));
    await sleep(20);
    const second = post(salary({ sessionId, seq: 2, amount: 100 }));
    const [late, early] = await Promise.all([third, second]);
    assert.equal(early.body.balance_after, 200);
    assert.equal(late.body.decision, 'APPROVE'); // only affordable after seq 2's credit
    assert.equal(late.body.balance_after, 50);
  });

  test('gives up a lost seq after the gap timeout; its late copy is stale', async () => {
    const { sessionId } = await open();
    const startedAt = Date.now();
    const third = await post(bill({ sessionId, seq: 3 }));
    assert.equal(third.status, 200);
    assert.ok(Date.now() - startedAt >= GAP_MS - 10);
    assert.deepEqual(await post(bill({ sessionId, seq: 2 })), { status: 409, body: { error: 'STALE_SEQ' } });
  });

  test('gives up several separate gaps one after another', async () => {
    const { sessionId } = await open();
    const [fourth, sixth] = await Promise.all([
      post(bill({ sessionId, seq: 4 })), post(bill({ sessionId, seq: 6 })),
    ]);
    assert.equal(fourth.body.balance_after, 90);
    assert.equal(sixth.body.balance_after, 80);
  });

  test('does not stack gap waits when several events are lost', async () => {
    const { sessionId } = await open();
    const startedAt = Date.now();
    await Promise.all([3, 5, 7, 9, 11, 13].map((seq) => post(bill({ sessionId, seq, amount: 1 }))));
    assert.ok(Date.now() - startedAt < GAP_MS * 2);
  });

  test('replays a duplicate without applying it twice', async () => {
    const { sessionId } = await open();
    const payment = bill({ sessionId, seq: 2 });
    const first = await post(payment);
    assert.deepEqual(await post(payment), first);
    assert.equal((await post(bill({ sessionId, seq: 3 }))).body.balance_after, 80);
  });

  test('replays the original answer even after the rules change', async () => {
    const night = await open();
    const payment = bill({ sessionId: night.sessionId, seq: 2 });
    const first = await post(payment);
    await post(rulesUpdate(['decline'])({ sessionId: night.sessionId, seq: 3 }));
    assert.deepEqual(await post(payment), first);
  });

  test('ignores received_at when comparing duplicates', async () => {
    const { sessionId } = await open();
    const payment = bill({ sessionId, seq: 2 });
    const first = await post(payment);
    assert.deepEqual(await post({ ...payment, received_at: '2026-12-11T01:00:00+06:00' }), first);
  });

  test('rejects a different payload for a processed seq', async () => {
    const { sessionId } = await open();
    await post(bill({ sessionId, seq: 2 }));
    assert.deepEqual(await post(bill({ sessionId, seq: 2, amount: 11 })),
      { status: 409, body: { error: 'PAYLOAD_MISMATCH' } });
  });

  test('rejects a different payload for a waiting seq, and answers a waiting duplicate', async () => {
    const { sessionId } = await open();
    const waiting = post(bill({ sessionId, seq: 3 }));
    await sleep(20);
    const duplicate = post(bill({ sessionId, seq: 3 }));
    const mismatch = await post(bill({ sessionId, seq: 3, amount: 11 }));
    assert.equal(mismatch.body.error, 'PAYLOAD_MISMATCH');
    await post(bill({ sessionId, seq: 2 }));
    assert.deepEqual(await duplicate, await waiting);
  });

  test('replays a duplicate SESSION_START', async () => {
    const start = startEvent({ sessionId: 'S-dup-start' });
    assert.deepEqual(await post(start), await post(start));
  });

  test('keeps interleaved sessions isolated', async () => {
    const [one, two] = await Promise.all([open(), open()]);
    await one.post(bill, { amount: 60 });
    const other = await two.post(bill, { amount: 70 });
    assert.equal(other.body.balance_after, 30);
    assert.equal((await one.post(bill, { amount: 40 })).body.balance_after, 0);
  });

  test('handles 30 concurrent requests in one session', async () => {
    const { sessionId } = await open({ accounts: { 'A-1': 1000 }, gapMs: 1500 });
    const seqs = Array.from({ length: 30 }, (_, i) => i + 2);
    const responses = await Promise.all([...seqs].reverse().map((seq) => post(bill({ sessionId, seq }))));
    assert.deepEqual(responses.reverse().map((r) => r.body.balance_after), seqs.map((seq) => 1000 - (seq - 1) * 10));
  });

  test('a 422 takes its seq, is replayed, and leaves the old rules live', async () => {
    const { sessionId } = await open({ rules: ['decline'] });
    const broken = rulesUpdate(['uncompilable'])({ sessionId, seq: 2 });
    const failed = { status: 422, body: { error: 'COMPILATION_FAILED' } };
    assert.deepEqual(await post(broken), failed);
    assert.deepEqual(await post(broken), failed);
    assert.deepEqual((await post(bill({ sessionId, seq: 3 }))).body.matched_rules, ['decline']);
  });

  test('a failed SESSION_START still opens the night with the default rules', async () => {
    const start = startEvent({ sessionId: 'S-no-rules', rules: ['uncompilable'] });
    assert.equal((await post(start)).status, 422);
    const payment = await post(bill({ sessionId: 'S-no-rules', seq: 2 }));
    assert.equal(payment.body.decision, 'APPROVE');
    assert.deepEqual(payment.body.matched_rules, []);
  });

  test('runs the rules that compile when only some fail', async () => {
    const night = await open({ rules: ['uncompilable', 'decline'] });
    const payment = await night.post(bill);
    assert.deepEqual(payment.body.matched_rules, ['decline']);
  });
});
