// Live check: compiles every golden rule text with the real DeepSeek API.
import { isDeepStrictEqual } from 'node:util';
import { createDeepSeekRuleCompiler, readLlmConfig } from '../src/rules/compiler.js';
import { GOLDEN_RULES } from '../tests/helpers.js';

/** For rules naming an undefined keyword, any UNKNOWN.* fact name is acceptable. */
function matches(actual, { expected, anyUnknownFact }) {
  if (!actual) return false;
  if (!anyUnknownFact) return isDeepStrictEqual(actual, expected);
  if (!actual.when.fact?.startsWith('UNKNOWN.')) return false;
  return isDeepStrictEqual({ ...actual, when: { ...actual.when, fact: expected.when.fact } }, expected);
}

const config = readLlmConfig(process.env);
if (!config.apiKey) {
  process.stderr.write('DEEPSEEK_API_KEY is not set\n');
  process.exit(1);
}

const compileRule = createDeepSeekRuleCompiler(config);
let failures = 0;
for (const golden of GOLDEN_RULES) {
  const startedAt = Date.now();
  const actual = await compileRule(golden);
  const passed = matches(actual, golden);
  failures += passed ? 0 : 1;
  process.stdout.write(`${passed ? 'PASS' : 'FAIL'} ${golden.name} (${Date.now() - startedAt} ms)\n`);
  if (!passed) process.stdout.write(`  got: ${JSON.stringify(actual)}\n`);
}
process.stdout.write(`${GOLDEN_RULES.length - failures}/${GOLDEN_RULES.length} golden rules passed\n`);
process.exit(failures ? 1 : 0);
