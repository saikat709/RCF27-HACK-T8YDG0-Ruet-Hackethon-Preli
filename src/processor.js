import {
  ACK_BODY, ACTION_FREEZE, DECISION, MONEY_IN, MONEY_OUT, REASON, SYSTEM_REASONS, TYPE,
} from './constants.js';
import { buildFactsOutput, createFactContext } from './features/facts.js';
import {
  applyDecision, applyVerdict, createState, credit, freeze, reserveHoldSlot,
} from './ledger.js';
import { emptyRuleset } from './rules/compiler.js';
import { evaluateRuleset } from './rules/evaluator.js';
import { AppError } from './util/errors.js';
import { toEpochSeconds } from './util/time.js';

const acknowledge = () => ({ status: 200, body: structuredClone(ACK_BODY) });

function explain(decision, matchedIds, reasons, facts) {
  const rules = matchedIds.join(', ') || 'default';
  const values = Object.entries(facts).map(([name, value]) => `${name}=${value}`).join(', ') || 'none';
  return `${decision} by ${rules} (${reasons.join(', ')}); facts: ${values}.`;
}

/** Builds the response of a money event; balance_after is read after the money has moved. */
function moneyResponse(state, event, { decision, reasons, matchedIds = [], actions = [], facts = {} }) {
  return {
    status: 200,
    body: {
      decision,
      reason_codes: reasons,
      matched_rules: matchedIds,
      actions,
      balance_after: state.accounts.get(event.account_id).available,
      facts,
      explanation: explain(decision, matchedIds, reasons, facts),
    },
  };
}

/** Compiles and installs a ruleset in one assignment; on failure the current one stays. */
async function installRuleset(state, rules, compiler) {
  try {
    state.ruleset = await compiler.compileRuleset(rules);
    return acknowledge();
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return { status: err.status, body: { error: err.code } };
  }
}

function startSession(session, { config }, compiler) {
  session.state = createState(config, emptyRuleset(config.rules));
  return installRuleset(session.state, config.rules, compiler);
}

const updateRules = (session, event, compiler) => installRuleset(session.state, event.rules, compiler);

function resolveVerdict({ state }, event) {
  applyVerdict(state, event);
  return acknowledge();
}

function receiveMoney({ state }, event) {
  credit(state, event.account_id, event.amount);
  return moneyResponse(state, event, { decision: DECISION.APPROVE, reasons: [REASON.NONE] });
}

/** Turns a HOLD into an APPROVE when this hour's analyst capacity is used up. */
function applyHoldCapacity(state, event, { decision, reasons }) {
  if (decision !== DECISION.HOLD || reserveHoldSlot(state, event.ts)) return { decision, reasons };
  return { decision: DECISION.APPROVE, reasons: [SYSTEM_REASONS.CAPACITY] };
}

function decideByRules(state, event) {
  const ctx = createFactContext(event, state, state.accounts.get(event.account_id).available);
  const facts = buildFactsOutput(state.ruleset.factRefs, ctx);
  const outcome = evaluateRuleset(state.ruleset, ctx);
  const { decision, reasons } = applyHoldCapacity(state, event, outcome);

  const actions = [];
  if (decision === DECISION.DECLINE && outcome.freezeCandidate) {
    freeze(state, event.account_id);
    actions.push({ type: ACTION_FREEZE, account_id: event.account_id });
  }
  applyDecision(state, event, decision);
  return moneyResponse(state, event, {
    decision, reasons, matchedIds: outcome.matchedIds, actions, facts,
  });
}

/** Money-out pipeline: frozen → funds → rules → hold capacity → freeze → apply. */
function sendMoney({ state }, event) {
  const account = state.accounts.get(event.account_id);
  const decline = (reason) =>
    moneyResponse(state, event, { decision: DECISION.DECLINE, reasons: [reason] });
  if (account.frozen) return decline(SYSTEM_REASONS.FROZEN);
  if (account.available < event.amount) return decline(SYSTEM_REASONS.FUNDS);
  return decideByRules(state, event);
}

const HANDLERS = {
  [TYPE.SESSION_START]: startSession,
  [TYPE.RULES_UPDATE]: updateRules,
  [TYPE.ANALYST_VERDICT]: resolveVerdict,
  ...Object.fromEntries(MONEY_IN.map((type) => [type, receiveMoney])),
  ...Object.fromEntries(MONEY_OUT.map((type) => [type, sendMoney])),
};

/** Creates the event processor; process(session, event) resolves to { status, body }. */
export function createProcessor({ compiler }) {
  return {
    async process(session, event) {
      const handler = HANDLERS[event.type] ?? acknowledge;
      const result = await handler(session, event, compiler);
      // Appended only after handling, so facts never include the current event twice.
      session.state.history.push({
        seq: event.seq, type: event.type, t: toEpochSeconds(event.ts), event,
      });
      return result;
    },
  };
}
