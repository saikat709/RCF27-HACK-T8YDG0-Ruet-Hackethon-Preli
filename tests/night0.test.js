import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { loadFixture, makeTestApp, NIGHT0_COMPILED, send } from './helpers.js';

const WAVE_STAGGER_MS = 20;
const fixture = loadFixture('Night_Watch_Night_0.json');
const liveUrl = process.env.NIGHT0_BASE_URL;

/** Groups deliveries into single sends and out-of-order waves, in the grader's sending order. */
function toBatches(deliveries, waves) {
  const batches = [];
  for (const delivery of deliveries) {
    const previous = batches.at(-1)?.[0];
    if (delivery.wave === 'ooo' && previous?.wave === 'ooo' && previous.block === delivery.block) {
      batches.at(-1).push(delivery);
    } else {
      batches.push([delivery]);
    }
  }
  return batches.map((batch) => {
    if (batch[0].wave !== 'ooo') return batch;
    const { order } = waves[batch[0].block];
    return batch.toSorted((a, b) => order.indexOf(a.event.seq) - order.indexOf(b.event.seq));
  });
}

async function replay(baseUrl, sessionId) {
  const results = [];
  for (const batch of toBatches(fixture.deliveries, fixture.waves)) {
    const responses = batch.map(async (delivery, index) => {
      await sleep(index * WAVE_STAGGER_MS);
      const event = { ...delivery.event, session_id: sessionId ?? delivery.event.session_id };
      return { delivery, actual: await send(baseUrl, event) };
    });
    results.push(...await Promise.all(responses));
  }
  return results.toSorted((a, b) => a.delivery.event.seq - b.delivery.event.seq);
}

function assertMatches({ delivery, actual }) {
  const { event, status, body } = delivery;
  const label = (field) => `seq ${event.seq}: ${field}`;
  assert.equal(actual.status, status, label('status'));
  for (const field of ['decision', 'reason_codes', 'matched_rules', 'actions']) {
    assert.deepEqual(actual.body[field], body[field], label(field));
  }
  if ('balance_after' in body) assert.equal(actual.body.balance_after, body.balance_after, label('balance_after'));
  for (const [name, value] of Object.entries(body.facts ?? {})) {
    assert.deepEqual(actual.body.facts[name], value, label(`facts.${name}`));
  }
  if ('explanation' in body) assert.equal(typeof actual.body.explanation, 'string', label('explanation'));
}

test(`Night 0 replay (${liveUrl ? 'live' : 'local'})`, async (t) => {
  const app = liveUrl ? null : await makeTestApp(NIGHT0_COMPILED);
  t.after(() => app?.close());
  const sessionId = liveUrl ? `S-014-${randomUUID().slice(0, 8)}` : null;

  const results = await replay(liveUrl?.replace(/\/$/, '') ?? app.baseUrl, sessionId);

  assert.equal(results.length, 7);
  for (const result of results) {
    await t.test(`seq ${result.delivery.event.seq} ${result.delivery.event.type}`, () => assertMatches(result));
  }
});
