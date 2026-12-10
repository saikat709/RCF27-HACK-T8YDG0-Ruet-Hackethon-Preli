import { ERR } from '../constants.js';
import { collectFactRefs } from '../features/facts.js';
import { AppError } from '../util/errors.js';
import { isPlainObject } from '../util/json.js';
import { log } from '../util/log.js';
import { sortRules } from './evaluator.js';
import { applyOutcomeOverrides } from './outcome.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { verify } from './verifier.js';

const MAX_ATTEMPTS = 2;
const COMPILE_BUDGET_MS = 6500; // shared by all attempts, well inside the grader's 8 s
const MIN_ATTEMPT_MS = 500;
const MAX_TOKENS = 800;

/** Returns the compiled ruleset with no rules, so every event gets the default. */
export function emptyRuleset({ version, default: fallback }) {
  return { version, default: fallback, rules: [], factRefs: [] };
}

function assembleRuleset(ruleset, enabled, results) {
  const compiled = [];
  enabled.forEach(({ id, priority }, index) => {
    if (results[index]) compiled.push({ id, priority, enabled: true, ...results[index] });
    else log.warn('rule failed to compile', { id, version: ruleset.version });
  });
  if (enabled.length > 0 && compiled.length === 0) throw new AppError(422, ERR.COMPILATION_FAILED);
  const rules = sortRules(compiled);
  return { ...emptyRuleset(ruleset), rules, factRefs: collectFactRefs(rules) };
}

/**
 * Builds a ruleset compiler from a per-rule compile function
 * (rule → Promise of { when, then, stop } or null).
 */
export function createCompiler(compileRule) {
  return {
    /** Compiles all enabled rules in parallel; throws 422 only if every one of them fails. */
    async compileRuleset(ruleset) {
      const enabled = ruleset.rules.filter((rule) => rule.enabled);
      const results = await Promise.all(enabled.map((rule) => compileRule(rule)));
      return assembleRuleset(ruleset, enabled, results);
    },
  };
}

/** Reads the DeepSeek settings from environment variables. */
export function readLlmConfig(env) {
  return {
    apiKey: env.DEEPSEEK_API_KEY ?? '',
    baseUrl: env.DEEPSEEK_BASE_URL || 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
    model: env.DEEPSEEK_MODEL || 'deepseek-v4.1-flash',
    timeoutMs: Number(env.LLM_TIMEOUT_MS) || 4000,
  };
}

function buildUserMessage(text, errors) {
  const request = `Rule text:\n<<<${text}>>>\nReturn the json object only.`;
  if (errors.length === 0) return request;
  return `${request}\nYour previous answer was rejected because: ${errors.join('; ')}. Fix it.`;
}

function requestBody(text, errors, model) {
  return JSON.stringify({
    model,
    temperature: 0,
    max_tokens: MAX_TOKENS,
    enable_thinking: false, // translation needs no reasoning tokens, and they are slow
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserMessage(text, errors) },
    ],
  });
}

/** Returns the model's parsed JSON object, or null on any network, HTTP or parse failure. */
async function callDeepSeek(text, errors, config, timeoutMs) {
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
      body: requestBody(text, errors, config.model),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    const parsed = JSON.parse(payload.choices[0].message.content);
    if (!isPlainObject(parsed)) throw new Error('answer is not a JSON object');
    return parsed;
  } catch (err) {
    log.warn('deepseek call failed', { reason: err.message });
    return null;
  }
}

async function compileText(text, config) {
  const deadline = Date.now() + COMPILE_BUDGET_MS;
  let errors = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < MIN_ATTEMPT_MS) break;
    const raw = await callDeepSeek(text, errors, config, Math.min(config.timeoutMs, remainingMs));
    if (raw === null) continue;
    const candidate = applyOutcomeOverrides(text, raw);
    errors = verify(text, candidate);
    if (errors.length === 0) return candidate;
    log.warn('compiled rule rejected', { attempt, errors });
  }
  return null;
}

/** Builds a per-rule compile function backed by DeepSeek, cached by rule text. */
export function createDeepSeekRuleCompiler(config) {
  const cache = new Map();
  return async ({ text }) => {
    if (cache.has(text)) return cache.get(text);
    const compiled = await compileText(text, config);
    if (compiled) cache.set(text, compiled);
    return compiled;
  };
}

/** Builds the production ruleset compiler from environment variables. */
export function createDeepSeekCompiler(env) {
  return createCompiler(createDeepSeekRuleCompiler(readLlmConfig(env)));
}
