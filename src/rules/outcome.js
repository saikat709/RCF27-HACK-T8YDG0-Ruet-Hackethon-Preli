import { DECISION, REASON } from '../constants.js';
import { log } from '../util/log.js';
import { proseOf } from './text.js';

const DECISION_PATTERNS = [
  [/\bapprov(e|es|ed|ing)\b/, DECISION.APPROVE],
  [/\bhold(s|ing)?\b|\bheld\b/, DECISION.HOLD],
  [/\bdeclin(e|es|ed|ing)\b/, DECISION.DECLINE],
];

const REASON_PHRASES = [
  ['account takeover', REASON.ACCOUNT_TAKEOVER],
  ['mule activity', REASON.MULE_ACTIVITY],
  ['social engineering scam', REASON.SOCIAL_ENGINEERING_SCAM],
  ['card testing', REASON.CARD_TESTING],
  ['dormant reactivation', REASON.DORMANT_REACTIVATION],
  ['no fraud reason', REASON.NONE],
];

const FREEZE_RE = /\bfreez(e|es|ing)\s+the\s+account\b/;
const STOP_RE = /(don['’]t|do not|never)\s+check\s+any\s+further\s+rules/;
const CONTINUE_RE = /keep\s+checking\s+the\s+rest/;

const onlyMatch = (values) => (values.length === 1 ? values[0] : null);

/** Returns the decision the text names, or null if none or several are named. */
export function detectDecision(text) {
  const prose = proseOf(text);
  return onlyMatch(DECISION_PATTERNS.filter(([re]) => re.test(prose)).map(([, code]) => code));
}

/** Returns the reason code the text names, or null if none or several are named. */
export function detectReason(text) {
  const prose = proseOf(text);
  return onlyMatch(REASON_PHRASES.filter(([phrase]) => prose.includes(phrase)).map(([, code]) => code));
}

/**
 * Returns true if the text says "freeze the account", false if it never mentions freezing,
 * and null for any other wording, so the model decides.
 */
export function detectFreeze(text) {
  const prose = proseOf(text);
  if (FREEZE_RE.test(prose)) return true;
  return prose.includes('freez') ? null : false;
}

/** Returns the stop flag the text states, or null if it states both or neither. */
export function detectStop(text) {
  const prose = proseOf(text);
  const stops = STOP_RE.test(prose);
  return stops === CONTINUE_RE.test(prose) ? null : stops;
}

function preferDetected(part, detected, fromModel) {
  if (detected === null) return fromModel;
  if (detected !== fromModel) log.warn('outcome override', { part, detected, fromModel });
  return detected;
}

/**
 * Replaces the model's outcome with the fixed outcome words found in the text.
 * Returns { when, then: { decision, reason, freeze }, stop }.
 */
export function applyOutcomeOverrides(text, raw) {
  const decision = preferDetected('decision', detectDecision(text), raw.then?.decision);
  const freeze = preferDetected('freeze', detectFreeze(text), raw.then?.freeze);
  return {
    when: raw.when,
    then: {
      decision,
      reason: preferDetected('reason', detectReason(text), raw.then?.reason),
      freeze: decision === DECISION.DECLINE && freeze,
    },
    stop: preferDetected('stop', detectStop(text), raw.stop),
  };
}
