import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { createCompiler } from '../src/rules/compiler.js';

const BASE_MS = Date.parse('2026-12-10T22:00:00+06:00');
const DHAKA_OFFSET_MS = 6 * 3_600_000;

/** Reads a JSON file from tests/fixtures. */
export function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
}

/** Golden rule texts with their expected compiled form. */
export const GOLDEN_RULES = loadFixture('golden_rules.json');
const golden = (name) => GOLDEN_RULES.find((rule) => rule.name === name).expected;

/** The compiled rules of Night 0, keyed by rule id. */
export const NIGHT0_COMPILED = {
  'R-ATO-02': golden('night0-r2-ato02'),
  'R-ATO-03': golden('night0-r2-ato03'),
};

/** Builds a compiled rule; it matches every event unless `when` says otherwise. */
export function compiledRule(decision, { reason = 'ACCOUNT_TAKEOVER', freeze = false, stop = false, when = { all: [] } } = {}) {
  return { when, then: { decision, reason, freeze }, stop };
}

/** Condition that matches transfers only. */
export const IS_TRANSFER = { fact: 'event.type', op: 'eq', value: 'TRANSFER' };

/** Starts the app on a free port with a fake compiler that looks rules up by id (no network). */
export function makeTestApp(compiledById = {}) {
  return startApp(createCompiler(async (rule) => compiledById[rule.id] ?? null));
}

/** Starts the app on a free port with the given ruleset compiler. */
export async function startApp(compiler) {
  const server = createApp({ compiler }).listen(0);
  await once(server, 'listening');
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** POSTs an event object (or a raw string) to /decide and returns { status, body }. */
export async function send(baseUrl, event) {
  const response = await fetch(`${baseUrl}/decide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof event === 'string' ? event : JSON.stringify(event),
  });
  return { status: response.status, body: await response.json() };
}

/** Returns the +06:00 timestamp `minutes` after 22:00 on the test night. */
export function at(minutes) {
  const shifted = new Date(BASE_MS + minutes * 60_000 + DHAKA_OFFSET_MS);
  return shifted.toISOString().replace(/\.\d{3}Z$/, '+06:00');
}

/** Builds a valid customer block. */
export function customer(overrides = {}) {
  return {
    id: 'C-1',
    segment: 'SALARIED',
    age_band: '26-35',
    account_age_days: 1000,
    last_active_days: 1,
    avg_monthly_out: 30000,
    home_geo: 'Rajshahi',
    ...overrides,
  };
}

/** Builds an event of any type; `minute` defaults to `seq`. */
export function event(type, { sessionId = 'S-1', seq = 2, minute = seq, ...fields } = {}) {
  return {
    session_id: sessionId, seq, type, ts: at(minute), received_at: at(minute), ...fields,
  };
}

const moneyEvent = (type, defaults) => ({ account = 'A-1', amount = 10, ...options } = {}) =>
  event(type, { customer: customer(), account_id: account, amount, ...defaults, ...options });

export const salary = moneyEvent('SALARY_CREDIT', { source: 'Acme' });
export const remittance = moneyEvent('REMITTANCE_IN', { source_country: 'MY' });
export const bill = moneyEvent('BILL_PAY', { biller_category: 'ELECTRICITY' });
export const cashout = moneyEvent('MFS_CASHOUT', { agent_id: 'G-1', geo: 'Rajshahi' });
export const card = moneyEvent('CARD_TXN', {
  card_id: 'K-1', merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, entry_mode: 'ONLINE',
});

const baseTransfer = moneyEvent('TRANSFER', { rail: 'NPSB', device_id: 'D-1', geo: 'Rajshahi' });

/** Builds a TRANSFER to payee `to`; use rail 'INTERNAL' to pay another account of the night. */
export function transfer({ to = 'X-1', firstSeen = null, ...options } = {}) {
  return baseTransfer({
    counterparty: { account_id: to, bank: 'Eastern Bank', name: 'Payee', first_seen: firstSeen },
    ...options,
  });
}

/** Builds a LOGIN event. */
export function login(options = {}) {
  return event('LOGIN', { customer: customer(), device_id: 'D-1', geo: 'Rajshahi', success: true, ...options });
}

/** Builds a ruleset whose rules are evaluated in the order of the given ids. */
export function ruleset(ruleIds = []) {
  return {
    version: 'T',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: ruleIds.map((id, index) => ({ id, priority: index + 1, enabled: true, text: id })),
  };
}

/** Builds a SESSION_START; `accounts` maps account id to opening balance. */
export function startEvent({ sessionId = 'S-1', accounts = { 'A-1': 100 }, rules = [], capacity = 5, gapMs = 1500 } = {}) {
  return event('SESSION_START', {
    sessionId,
    seq: 1,
    config: {
      night_start: at(0),
      night_end: at(360),
      hold_capacity_per_hour: capacity,
      gap_timeout_ms: gapMs,
      accounts: Object.entries(accounts).map(([id, balance]) => ({ account_id: id, customer_id: 'C-1', balance })),
      rules: ruleset(rules),
    },
  });
}

/** Opens a fresh night; `post(builder, fields)` sends the next event in seq order. */
export async function openNight(baseUrl, options = {}) {
  const sessionId = `S-${randomUUID()}`;
  const started = await send(baseUrl, startEvent({ ...options, sessionId }));
  assert.equal(started.status, 200);
  let seq = 1;
  return {
    sessionId,
    post: (build, fields = {}) => {
      seq += 1;
      return send(baseUrl, build({ sessionId, seq, ...fields }));
    },
  };
}
