import {
  AGE_BANDS, DECISIONS, ENTRY_MODES, ERR, FRAUD_REASONS, RAILS, SEGMENTS, TYPE, VERDICTS,
} from './constants.js';
import { AppError } from './util/errors.js';
import { isPlainObject } from './util/json.js';
import { isValidDate, isValidTs } from './util/time.js';

// A shape maps each field to a rule: a predicate (required field), a nested shape,
// or one of the wrappers below.
const listOf = (shape) => ({ kind: 'list', shape });
const optional = (check) => ({ kind: 'optional', check });
const nullable = (check) => ({ kind: 'nullable', check });

const isStr = (v) => typeof v === 'string';
const isNonEmptyStr = (v) => isStr(v) && v !== '';
const isBool = (v) => typeof v === 'boolean';
const isInt = (v) => Number.isInteger(v);
const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isEnum = (list) => (v) => list.includes(v);

const ENVELOPE = {
  session_id: isNonEmptyStr, seq: isPosInt, type: isStr, ts: isValidTs, received_at: isValidTs,
};

const CUSTOMER = {
  id: isStr,
  segment: isEnum(SEGMENTS),
  age_band: isEnum(AGE_BANDS),
  account_age_days: isNonNegInt,
  last_active_days: isNonNegInt,
  avg_monthly_out: isNonNegInt,
  home_geo: isStr,
};

const RULESET = {
  version: isStr,
  default: { decision: isEnum(DECISIONS), reason: isEnum(FRAUD_REASONS) },
  rules: listOf({ id: isStr, priority: isInt, enabled: isBool, text: isStr }),
};

const CONFIG = {
  night_start: isValidTs,
  night_end: isValidTs,
  hold_capacity_per_hour: isNonNegInt,
  gap_timeout_ms: isNonNegInt,
  accounts: listOf({ account_id: isStr, customer_id: isStr, balance: isInt }),
  rules: RULESET,
};

const CUSTOMER_EVENT = { customer: CUSTOMER };
const MONEY_EVENT = { ...CUSTOMER_EVENT, account_id: isStr, amount: isPosInt };

const SHAPES = {
  [TYPE.SESSION_START]: { seq: (v) => v === 1, config: CONFIG }, // a night always opens at seq 1
  [TYPE.SESSION_END]: {},
  [TYPE.RULES_UPDATE]: { rules: RULESET },
  [TYPE.ANALYST_VERDICT]: { ref_seq: isPosInt, verdict: isEnum(VERDICTS) },
  [TYPE.LOGIN]: { ...CUSTOMER_EVENT, device_id: isStr, geo: isStr, success: isBool },
  [TYPE.SIM_SWAP]: CUSTOMER_EVENT,
  [TYPE.DEVICE_CHANGE]: { ...CUSTOMER_EVENT, old_device_id: isStr, new_device_id: isStr },
  [TYPE.PASSWORD_RESET]: { ...CUSTOMER_EVENT, device_id: isStr, method: isStr },
  [TYPE.BENEFICIARY_ADD]: {
    ...CUSTOMER_EVENT,
    beneficiary: { account_id: isStr, bank: isStr, name: isStr },
  },
  [TYPE.SALARY_CREDIT]: { ...MONEY_EVENT, source: isStr },
  [TYPE.REMITTANCE_IN]: { ...MONEY_EVENT, source_country: isStr },
  [TYPE.BILL_PAY]: { ...MONEY_EVENT, biller_category: isStr },
  [TYPE.CARD_TXN]: {
    ...MONEY_EVENT,
    card_id: isStr,
    merchant: { id: isStr, category: isStr, country: isStr },
    entry_mode: isEnum(ENTRY_MODES),
  },
  [TYPE.MFS_CASHOUT]: { ...MONEY_EVENT, agent_id: isStr, geo: isStr, memo: optional(isStr) },
  [TYPE.TRANSFER]: {
    ...MONEY_EVENT,
    rail: isEnum(RAILS),
    device_id: isStr,
    geo: isStr,
    counterparty: { account_id: isStr, bank: isStr, name: isStr, first_seen: nullable(isValidDate) },
    memo: optional(isStr),
  },
};

function* findProblems(obj, shape) {
  for (const [key, rule] of Object.entries(shape)) {
    const present = Object.hasOwn(obj, key);
    yield* checkField(present, present ? obj[key] : undefined, rule);
  }
}

function* checkField(present, value, rule) {
  if (rule.kind === 'optional') {
    if (value !== undefined && value !== null && !rule.check(value)) yield ERR.INVALID_FIELD;
  } else if (rule.kind === 'nullable') {
    if (!present) yield ERR.MISSING_FIELD;
    else if (value !== null && !rule.check(value)) yield ERR.INVALID_FIELD;
  } else if (value === undefined || value === null) {
    yield ERR.MISSING_FIELD;
  } else if (typeof rule === 'function') {
    if (!rule(value)) yield ERR.INVALID_FIELD;
  } else if (rule.kind === 'list') {
    yield* checkList(value, rule.shape);
  } else {
    yield* checkObject(value, rule);
  }
}

function* checkObject(value, shape) {
  if (isPlainObject(value)) yield* findProblems(value, shape);
  else yield ERR.INVALID_FIELD;
}

function* checkList(value, shape) {
  if (!Array.isArray(value)) yield ERR.INVALID_FIELD;
  else for (const item of value) yield* checkObject(item, shape);
}

/** Throws for the first kind of problem found; missing fields are reported before invalid ones. */
function assertShape(obj, shape) {
  const problems = [...findProblems(obj, shape)];
  if (problems.length === 0) return;
  const code = problems.includes(ERR.MISSING_FIELD) ? ERR.MISSING_FIELD : ERR.INVALID_FIELD;
  throw new AppError(400, code);
}

function parseObject(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError(400, ERR.MALFORMED_JSON);
  }
  if (!isPlainObject(parsed)) throw new AppError(400, ERR.MALFORMED_JSON);
  return parsed;
}

function pickDeclared(value, rule) {
  if (rule.kind === 'list') return value.map((item) => pickShape(item, rule.shape));
  return typeof rule === 'function' || rule.kind ? value : pickShape(value, rule);
}

function pickShape(obj, shape) {
  return Object.fromEntries(Object.entries(shape)
    .filter(([key]) => Object.hasOwn(obj, key))
    .map(([key, rule]) => [key, pickDeclared(obj[key], rule)]));
}

/** Returns a validated event with only the listed fields; any other field is ignored (§7.2). */
export function declaredFields(event) {
  return pickShape(event, { ...ENVELOPE, ...SHAPES[event.type] });
}

/**
 * Parses a raw request body and validates it as an event.
 * Returns the parsed event unchanged, or throws AppError(400, code).
 */
export function parseAndValidate(text) {
  const event = parseObject(text);
  assertShape(event, ENVELOPE);
  if (!Object.hasOwn(SHAPES, event.type)) throw new AppError(400, ERR.UNKNOWN_TYPE);
  assertShape(event, SHAPES[event.type]);
  return event;
}
