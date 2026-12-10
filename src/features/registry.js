import { MONEY_OUT as OUT } from '../constants.js';
import { getPath, jsonType, MISSING, sameValue } from '../util/json.js';
import { minutesBetween } from '../util/time.js';

const failed = (e) => e.success === false;
const succeeded = (e) => e.success === true;

const count = (types, key, win, extra = {}) => ({ types, key, win, agg: 'count', ...extra });
const sum = (types, key, win, extra = {}) => ({ types, key, win, agg: 'sum', field: 'amount', ...extra });
const max = (types, key, win, extra = {}) => ({ types, key, win, agg: 'max', field: 'amount', ...extra });
const distinct = (types, key, win, field, extra = {}) => ({ types, key, win, agg: 'distinct', field, ...extra });
const latest = (types, key, field, extra = {}) => ({ types, key, win: null, agg: 'latest', field, ...extra });
const since = (types, key, extra = {}) => ({ types, key, win: null, agg: 'mins_since', ...extra });

/**
 * Every feature of the keyword table: which event types count, the key shared with the
 * current event, the window in minutes, the aggregation, and whether the current event counts.
 */
export const FEATURES = {
  'f.agents_90m': distinct(['MFS_CASHOUT'], 'account_id', 90, 'agent_id', { cur: true }),
  'f.bills_20m': count(['BILL_PAY'], 'account_id', 20),
  'f.card_30m': count(['CARD_TXN'], 'card_id', 30),
  'f.card_cnt_5m': count(['CARD_TXN'], 'card_id', 5),
  'f.card_count_10m': count(['CARD_TXN'], 'card_id', 10),
  'f.card_max_120m': max(['CARD_TXN'], 'card_id', 120, { cur: true }),
  'f.card_max_30m': max(['CARD_TXN'], 'card_id', 30),
  'f.card_txn_15m': count(['CARD_TXN'], 'card_id', 15),
  'f.cash_count_60m': count(['MFS_CASHOUT'], 'customer.id', 60),
  'f.cash_max_45m': max(['MFS_CASHOUT'], 'account_id', 45),
  'f.cashouts_10m': count(['MFS_CASHOUT'], 'account_id', 10),
  'f.cp_senders_30m': distinct(['TRANSFER'], 'counterparty.account_id', 30, 'account_id', { cur: true }),
  'f.cust_amt_60m': sum(['TRANSFER', 'LOGIN'], 'customer.id', 60),
  'f.dev_big_60m': count(['TRANSFER', 'MFS_CASHOUT'], 'device_id', 60,
    { filter: (e) => typeof e.amount === 'number' && e.amount >= 10000 }),
  'f.dev_fail_30m': count(['LOGIN'], 'device_id', 30, { filter: failed }),
  'f.dev_people_60m': distinct(['LOGIN', 'TRANSFER'], 'device_id', 60, 'customer.id'),
  'f.devices_60m': distinct(['LOGIN'], 'customer.id', 60, 'device_id'),
  'f.failed_25m': count(['LOGIN'], 'customer.id', 25, { filter: failed }),
  'f.failed_logins_20m': count(['LOGIN'], 'customer.id', 20, { filter: failed }),
  'f.failed_logins_30m': count(['LOGIN'], 'customer.id', 30, { filter: failed }),
  'f.failed_logins_45m': count(['LOGIN'], 'customer.id', 45, { filter: failed }),
  'f.failed_logins_60m': count(['LOGIN'], 'customer.id', 60, { filter: failed }),
  'f.last_memo': latest(['TRANSFER'], 'account_id', 'memo'),
  'f.last_out_memo': latest(['TRANSFER', 'MFS_CASHOUT'], 'account_id', 'memo'),
  'f.last_reset_method': latest(['PASSWORD_RESET'], 'customer.id', 'method'),
  'f.mins_since_device_change': since(['DEVICE_CHANGE'], 'customer.id'),
  'f.mins_since_fail': since(['LOGIN'], 'customer.id', { filter: failed }),
  'f.mins_since_login': since(['LOGIN'], 'customer.id', { filter: succeeded }),
  'f.mins_since_out': since(OUT, 'account_id'),
  'f.mins_since_reset': since(['PASSWORD_RESET'], 'customer.id'),
  'f.mins_since_sim_swap': since(['SIM_SWAP'], 'customer.id'),
  'f.new_device': latest(['DEVICE_CHANGE'], 'customer.id', 'new_device_id'),
  'f.out_cnt_60m': count(OUT, 'account_id', 60),
  'f.out_count_10m': count(OUT, 'account_id', 10),
  'f.out_count_15m': count(OUT, 'account_id', 15),
  'f.out_count_20m': count(OUT, 'account_id', 20),
  'f.out_count_25m': count(OUT, 'account_id', 25),
  'f.out_count_30m': count(OUT, 'account_id', 30),
  'f.out_new_sum_90m': sum(['TRANSFER'], 'account_id', 90,
    { filter: (e) => getPath(e, 'counterparty.first_seen') === MISSING }),
  'f.out_sum_30m_inc': sum(OUT, 'account_id', 30, { cur: true }),
  'f.out_sum_15m': sum(OUT, 'account_id', 15),
  'f.out_sum_30m': sum(OUT, 'account_id', 30),
  'f.out_sum_60m': sum(OUT, 'account_id', 60),
  'f.out_sum_90m': sum(OUT, 'account_id', 90),
  'f.payers_60m': distinct(['TRANSFER'], 'counterparty.account_id', 60, 'account_id'),
  'f.senders_15m': distinct(['TRANSFER'], 'counterparty.account_id', 15, 'account_id', { cur: true }),
  'f.senders_to_cp_60m': distinct(['TRANSFER'], 'counterparty.account_id', 60, 'account_id', { cur: true }),
  'f.small_card_10m': count(['CARD_TXN'], 'card_id', 10,
    { filter: (e) => typeof e.amount === 'number' && e.amount <= 100 }),
  'f.tr_max_60m': max(['TRANSFER'], 'account_id', 60),};

const amountsOf = (rows) => rows.map((r) => r.event.amount).filter((x) => typeof x === 'number');

function countDistinct(rows, field) {
  const seen = new Set();
  for (const row of rows) {
    const value = getPath(row.event, field);
    if (value !== MISSING) seen.add(`${jsonType(value)}:${String(value)}`);
  }
  return seen.size;
}

const AGGREGATIONS = {
  count: (rows) => rows.length,
  sum: (rows) => amountsOf(rows).reduce((total, amount) => total + amount, 0),
  max: (rows) => {
    const amounts = amountsOf(rows);
    return amounts.length ? Math.max(...amounts) : MISSING;
  },
  distinct: (rows, spec) => countDistinct(rows, spec.field),
  // A null value on the latest event is MISSING: older events are not consulted.
  latest: (rows, spec) => (rows.length ? getPath(rows.at(-1).event, spec.field) : MISSING),
  mins_since: (rows, _spec, t) => (rows.length ? minutesBetween(rows.at(-1).t, t) : MISSING),
};

/**
 * Computes one feature for the current event from earlier history ({ type, t, event }[]).
 * Returns the value, or MISSING if the feature is unknown or has no value.
 */
export function computeFeature(name, event, t, history) {
  if (!Object.hasOwn(FEATURES, name)) return MISSING;
  const spec = FEATURES[name];
  const keyValue = getPath(event, spec.key);
  if (keyValue === MISSING) return MISSING;

  const qualifies = (type, ev) => spec.types.includes(type) && (!spec.filter || spec.filter(ev));
  const inWindow = (at) => spec.win === null || (at >= t - spec.win * 60 && at <= t);
  const rows = history.filter((h) =>
    qualifies(h.type, h.event) && sameValue(getPath(h.event, spec.key), keyValue) && inWindow(h.t));
  if (spec.cur && qualifies(event.type, event)) rows.push({ type: event.type, t, event });
  return AGGREGATIONS[spec.agg](rows, spec, t);
}
