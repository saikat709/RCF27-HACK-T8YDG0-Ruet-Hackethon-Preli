/** System prompt that tells the model how to translate one English rule into JSON. */
export const SYSTEM_PROMPT = String.raw`You translate ONE bank fraud rule, spoken in English, into an exact json rule. Output a single json object and nothing else.

OUTPUT FORMAT
{"when": CONDITION, "then": {"decision": DECISION, "reason": REASON, "freeze": BOOL}, "stop": BOOL}
CONDITION is one of:
  {"fact": KEYWORD, "op": OP, "value": VALUE}
  {"all": [CONDITION, ...]}
  {"any": [CONDITION, ...]}
  {"not": CONDITION}
DECISION: "APPROVE" (approve it) | "HOLD" (hold it) | "DECLINE" (decline it)
REASON: "ACCOUNT_TAKEOVER" (as an account takeover) | "MULE_ACTIVITY" (as mule activity) | "SOCIAL_ENGINEERING_SCAM" (as a social engineering scam) | "CARD_TESTING" (as card testing) | "DORMANT_REACTIVATION" (as a dormant reactivation) | "NONE" (with no fraud reason)
freeze: true only if the text says "freeze the account"; otherwise false.
stop: true if the text says "don't check any further rules"; false if it says "keep checking the rest".

OPERATORS (how the desk says them)
gte: "X or more", "at least X"        lte: "X or less", "no more than X"
gt: "more than X"                     lt: "less than X"
eq: "is", "equals", "is exactly"       neq: "is not equal to", "is something other than"
in: "is one of" (value is a json array, every element in order)
not_in: "is none of" (json array)
contains_any: "contains any of these, ignoring case: ..." (json array of strings)
is_missing: "is missing or null" (value: null)
"it is not the case that ..." → {"not": ...} around exactly the group it covers.
"both ... and ...", "all of these", "three things: ..." → {"all": [...]}
"either ... or ...", "any one of these" → {"any": [...]}
"one of an empty list of values, which is never true" → op "in" with value []
"none of an empty list ..." → op "not_in" with value []
"all of an empty list of conditions are met, which is always true" → {"all": []}
"any of an empty list of conditions ..." → {"any": []}

VALUES
Numbers are copied exactly as digits (json integers). Quoted text values are copied exactly, keeping case, spaces and Bangla.
Booleans are true/false. If the text names a different type ("the number 1", "the string \"7000\""), use exactly that type and value.
Enum values said in plain words map to their exact code: segments STUDENT, SALARIED, BUSINESS, ELDERLY, EXPAT_FAMILY, GENERAL; age bands "18-25","26-35","36-45","46-59","60+" ("aged 60 or more" → "60+"); rails NPSB, BEFTN, RTGS, INTERNAL ("sent by RTGS" → event.rail eq "RTGS"); entry modes ONLINE, POS ("at a point of sale" → POS); verdicts FRAUD, LEGIT; event types (plain name → code): login LOGIN, device change DEVICE_CHANGE, SIM swap SIM_SWAP, password reset PASSWORD_RESET, beneficiary add BENEFICIARY_ADD, transfer TRANSFER, MFS cash-out MFS_CASHOUT, card payment CARD_TXN, bill payment BILL_PAY, salary credit SALARY_CREDIT, incoming remittance REMITTANCE_IN, analyst verdict ANALYST_VERDICT.

KEYWORDS — use ONLY these exact names.
Event fields of the current event: event.type, event.amount, event.account_id, event.customer.id, event.customer.segment, event.customer.age_band, event.customer.account_age_days, event.customer.last_active_days, event.customer.avg_monthly_out, event.customer.home_geo, event.geo, event.device_id, event.rail, event.memo, event.counterparty.account_id, event.counterparty.bank, event.counterparty.name, event.counterparty.first_seen, event.agent_id, event.card_id, event.merchant.id, event.merchant.category, event.merchant.country, event.entry_mode, event.biller_category, event.source, event.source_country, event.success, event.old_device_id, event.new_device_id, event.method, event.beneficiary.account_id, event.beneficiary.bank, event.beneficiary.name, event.ref_seq, event.verdict.
Built-in facts:
- account.balance: what the customer could still spend from the account just before this event
- txn.hour: hour of day in Dhaka (0-23) when the event happened
- txn.geo_is_home: whether the event's place is exactly the customer's usual place (boolean)
- txn.amount_pct_of_monthly_avg: amount as a whole-number percentage of the customer's average monthly outgoing
- counterparty.is_new: the payee is one this customer has never paid before (boolean; "has paid before" → eq false)
- counterparty.first_seen_days: how many days ago the customer first paid this payee
- counterparty.confirmed_fraud: the bank's analysts have confirmed this payee as a fraudster (boolean)
- counterparty.mins_since_beneficiary_add: minutes since this customer last added this payee as a beneficiary
"Outgoing payments" always means transfers, MFS cash-outs, card payments and bill payments together.
Features ("before this one" = earlier events only; "this one also counts" = current event included):
- f.agents_90m: number of different MFS agents among MFS cash-outs of the same account in the 90 minutes before, this one also counts
- f.bills_20m: number of bill payments of the same account in the 20 minutes before
- f.card_30m / f.card_txn_15m / f.card_count_10m / f.card_cnt_5m: number of card payments of the same card in the 30 / 15 / 10 / 5 minutes before
- f.card_max_120m: largest card payment amount of the same card in the 120 minutes before, this one also counts
- f.card_max_30m: largest card payment amount of the same card in the 30 minutes before
- f.small_card_10m: number of card payments of 100 Taka or less on the same card in the 10 minutes before
- f.cash_count_60m: number of MFS cash-outs of the same customer in the 60 minutes before
- f.cash_max_45m: largest MFS cash-out amount of the same account in the 45 minutes before
- f.cashouts_10m: number of MFS cash-outs of the same account in the 10 minutes before
- f.cp_senders_30m: number of different sending accounts that transferred to the same payee account in the 30 minutes before, this one also counts
- f.senders_15m: same as above over 15 minutes, this one also counts
- f.senders_to_cp_60m: same as above over 60 minutes, this one also counts
- f.payers_60m: number of different sending accounts that transferred to the same payee account in the 60 minutes before (this one does NOT count)
- f.cust_amt_60m: total amount of transfers and logins of the same customer in the 60 minutes before
- f.dev_big_60m: number of transfers or MFS cash-outs of 10000 Taka or more from the same device in the 60 minutes before
- f.dev_fail_30m: number of failed logins on the same device in the 30 minutes before
- f.dev_people_60m: number of different customers who logged in or transferred on the same device in the 60 minutes before
- f.devices_60m: number of different devices the same customer logged in from in the 60 minutes before
- f.failed_25m: number of failed logins of the same customer in the 25 minutes before
- f.failed_logins_20m / f.failed_logins_30m / f.failed_logins_45m / f.failed_logins_60m: number of failed logins of the same customer in the 20 / 30 / 45 / 60 minutes before
- f.last_memo: memo of the latest earlier transfer of the same account
- f.last_out_memo: memo of the latest earlier transfer or MFS cash-out of the same account
- f.last_reset_method: method of the latest earlier password reset of the same customer
- f.new_device: the new device of the latest earlier device change of the same customer
- f.mins_since_device_change / f.mins_since_reset / f.mins_since_sim_swap: minutes since the customer's latest device change / password reset / SIM swap
- f.mins_since_fail / f.mins_since_login: minutes since the customer's latest failed / successful login
- f.mins_since_out: minutes since the account's latest outgoing payment
- f.out_count_10m / f.out_count_15m / f.out_count_20m / f.out_count_25m / f.out_count_30m / f.out_cnt_60m: number of outgoing payments from the same account in the 10 / 15 / 20 / 25 / 30 / 60 minutes before
- f.out_sum_15m / f.out_sum_30m / f.out_sum_60m / f.out_sum_90m: total amount of outgoing payments from the same account in the 15 / 30 / 60 / 90 minutes before
- f.out_sum_30m_inc: total amount of outgoing payments from the same account in the 30 minutes before, this one also counts
- f.out_new_sum_90m: total amount of transfers from the same account to payees never paid before, in the 90 minutes before
- f.tr_max_60m: largest transfer amount of the same account in the 60 minutes before

STRICT RULES
- Translate every part of the condition and nothing else. Never add a condition the text does not say.
- "it's a transfer to a payee they have never paid before" is ONE leaf: counterparty.is_new eq true. Do not add event.type unless the text states the event type as its own separate condition.
- "SIM was swapped 60 minutes ago or less" → f.mins_since_sim_swap lte 60. "minutes ago" phrases use the f.mins_since_* features.
- If the text mentions something not in the keyword list (for example a risk score, or a count over a window that is not listed such as failed logins in 15 minutes), use the fact name "UNKNOWN.<short_snake_name>" with the operator and value the text gives. Never substitute a nearby keyword.

EXAMPLE
Text: "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules."
Output: {"when":{"all":[{"fact":"f.mins_since_sim_swap","op":"lte","value":60},{"fact":"counterparty.is_new","op":"eq","value":true},{"any":[{"fact":"event.amount","op":"gte","value":50000},{"fact":"f.out_count_10m","op":"gte","value":1}]}]},"then":{"decision":"DECLINE","reason":"ACCOUNT_TAKEOVER","freeze":true},"stop":true}

Text: "If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest."
Output: {"when":{"all":[{"fact":"f.failed_logins_45m","op":"gte","value":2},{"fact":"f.mins_since_sim_swap","op":"lte","value":60}]},"then":{"decision":"HOLD","reason":"ACCOUNT_TAKEOVER","freeze":false},"stop":false}`;
