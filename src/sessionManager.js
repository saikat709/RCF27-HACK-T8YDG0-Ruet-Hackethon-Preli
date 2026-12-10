import { ERR, MONEY_EVENTS, TYPE } from './constants.js';
import { isInternalTransfer } from './ledger.js';
import { createProcessor } from './processor.js';
import { AppError } from './util/errors.js';
import { canonicalKey } from './util/json.js';
import { log } from './util/log.js';
import { declaredFields } from './validation.js';

function createSession(id, gapMs) {
  return {
    id,
    gapMs,
    nextSeq: 1,
    pending: new Map(), // seq → { event, key, arrivedAt, promise, resolve }, in arrival order
    done: new Map(), // seq → { key, result }
    draining: false,
    gapTimer: null,
    state: null,
  };
}

function assertKnownAccounts({ state }, event) {
  if (!state || !MONEY_EVENTS.includes(event.type)) return;
  const known = (accountId) => state.accounts.has(accountId);
  if (!known(event.account_id) || (isInternalTransfer(event) && !known(event.counterparty.account_id))) {
    throw new AppError(400, ERR.UNKNOWN_ACCOUNT);
  }
}

function assertSamePayload(entry, key) {
  if (entry.key !== key) throw new AppError(409, ERR.PAYLOAD_MISMATCH);
}

function clearGapTimer(session) {
  clearTimeout(session.gapTimer);
  session.gapTimer = null;
}

/** Keeps one session per night and processes its events exactly once, in seq order. */
export class SessionManager {
  constructor({ compiler }) {
    this.processor = createProcessor({ compiler });
    this.sessions = new Map();
  }

  /** Accepts a validated event and resolves to its { status, body } once its turn has run. */
  async handle(event) {
    return this.submit(this.findSession(event), event);
  }

  findSession(event) {
    const existing = this.sessions.get(event.session_id);
    if (event.type === TYPE.SESSION_START) {
      if (existing) return existing;
      const session = createSession(event.session_id, event.config.gap_timeout_ms);
      this.sessions.set(session.id, session);
      return session;
    }
    if (!existing) throw new AppError(400, ERR.UNKNOWN_SESSION);
    assertKnownAccounts(existing, event);
    return existing;
  }

  submit(session, event) {
    const key = canonicalKey(declaredFields(event));
    const done = session.done.get(event.seq);
    if (done) {
      assertSamePayload(done, key);
      return done.result; // exact replay, even after rule changes
    }
    const waiting = session.pending.get(event.seq);
    if (waiting) {
      assertSamePayload(waiting, key);
      return waiting.promise;
    }
    if (event.seq < session.nextSeq) throw new AppError(409, ERR.STALE_SEQ);

    const entry = { event, key, arrivedAt: Date.now() };
    entry.promise = new Promise((resolve) => { entry.resolve = resolve; });
    session.pending.set(event.seq, entry);
    this.drain(session); // not awaited: the entry's promise carries the result
    return entry.promise;
  }

  /** The only place events are processed: one at a time, strictly in seq order. */
  async drain(session) {
    if (session.draining) return;
    session.draining = true;
    try {
      while (session.pending.has(session.nextSeq)) {
        clearGapTimer(session);
        await this.processNext(session);
      }
    } finally {
      session.draining = false;
    }
    if (session.pending.size > 0) this.armGapTimer(session);
  }

  async processNext(session) {
    const seq = session.nextSeq;
    const entry = session.pending.get(seq);
    let result;
    try {
      result = await this.processor.process(session, entry.event);
    } catch (err) {
      log.error('process failed', { session: session.id, seq, message: err.message, stack: err.stack });
      result = { status: 500, body: { error: ERR.INTERNAL } };
    }
    session.done.set(seq, { key: entry.key, result });
    session.pending.delete(seq);
    session.nextSeq = seq + 1;
    entry.resolve(result);
  }

  /**
   * Gives up every seq below the lowest waiting one, gapMs after the longest-waiting event
   * arrived, so several gaps never add their waits together.
   */
  armGapTimer(session) {
    if (session.gapTimer) return;
    const [oldest] = session.pending.values();
    const delay = Math.max(0, oldest.arrivedAt + session.gapMs - Date.now());
    session.gapTimer = setTimeout(() => {
      session.gapTimer = null;
      if (session.draining || session.pending.size === 0) return; // drain re-arms when it finishes
      session.nextSeq = Math.max(session.nextSeq, Math.min(...session.pending.keys()));
      this.drain(session);
    }, delay);
  }
}
