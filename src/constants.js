export const MONEY_IN = ['SALARY_CREDIT', 'REMITTANCE_IN'];
export const MONEY_OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];
export const MONEY_EVENTS = [...MONEY_IN, ...MONEY_OUT];
export const EVENT_TYPES = [
  'SESSION_START', 'SESSION_END', 'RULES_UPDATE', 'ANALYST_VERDICT',
  'BENEFICIARY_ADD', 'DEVICE_CHANGE', 'LOGIN', 'PASSWORD_RESET', 'SIM_SWAP',
  ...MONEY_IN, ...MONEY_OUT,
];
/** Event type names by key, e.g. TYPE.TRANSFER. */
export const TYPE = Object.freeze(Object.fromEntries(EVENT_TYPES.map((name) => [name, name])));

export const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'];
export const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'];
export const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'];
export const RAIL_INTERNAL = 'INTERNAL';
export const ENTRY_MODES = ['ONLINE', 'POS'];

export const VERDICT = Object.freeze({ FRAUD: 'FRAUD', LEGIT: 'LEGIT' });
export const VERDICTS = Object.values(VERDICT);

export const DECISION = Object.freeze({ APPROVE: 'APPROVE', HOLD: 'HOLD', DECLINE: 'DECLINE' });
export const DECISIONS = Object.values(DECISION);
export const SEVERITY = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

export const REASON = Object.freeze({
  ACCOUNT_TAKEOVER: 'ACCOUNT_TAKEOVER',
  MULE_ACTIVITY: 'MULE_ACTIVITY',
  SOCIAL_ENGINEERING_SCAM: 'SOCIAL_ENGINEERING_SCAM',
  CARD_TESTING: 'CARD_TESTING',
  DORMANT_REACTIVATION: 'DORMANT_REACTIVATION',
  NONE: 'NONE',
});
export const FRAUD_REASONS = Object.values(REASON);
export const SYSTEM_REASONS = {
  FROZEN: 'ACCOUNT_FROZEN',
  FUNDS: 'INSUFFICIENT_FUNDS',
  CAPACITY: 'HOLD_CAPACITY_EXCEEDED',
};

export const ACTION_FREEZE = 'FREEZE';
export const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing'];

export const ERR = {
  MALFORMED_JSON: 'MALFORMED_JSON',
  MISSING_FIELD: 'MISSING_FIELD',
  INVALID_FIELD: 'INVALID_FIELD',
  UNKNOWN_TYPE: 'UNKNOWN_TYPE',
  UNKNOWN_SESSION: 'UNKNOWN_SESSION',
  UNKNOWN_ACCOUNT: 'UNKNOWN_ACCOUNT',
  PAYLOAD_MISMATCH: 'PAYLOAD_MISMATCH',
  STALE_SEQ: 'STALE_SEQ',
  COMPILATION_FAILED: 'COMPILATION_FAILED',
  INTERNAL: 'INTERNAL',
};

export const ACK_BODY = Object.freeze({
  decision: 'ACK',
  reason_codes: [REASON.NONE],
  matched_rules: [],
  actions: [],
});
