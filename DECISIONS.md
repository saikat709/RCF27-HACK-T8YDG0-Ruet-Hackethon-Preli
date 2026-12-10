# Decisions

Judgment calls where the build plan or the PDFs are silent (build plan §0 rule 6).

1. **Several rules match (§11.3):** the most severe decision wins (DECLINE > HOLD > APPROVE); reasons of all matched rules in evaluation order, de-duplicated, `NONE` dropped if another reason exists.
2. **Partial compile failure (§9.2):** if some rules compile and some fail, answer ACK and run without the failed ones; answer 422 only if every enabled rule fails.
3. **Verifier numbers check (§9.5):** `100` (`f.small_card_10m`) and `10000` (`f.dev_big_60m`) are part of those features' definitions, so they count as present; without this the check rejects correct translations, including golden rule 3.
4. **Body parsing (§6):** `express.text` uses `type: () => true` instead of `'*/*'`, so a request with no `Content-Type` header is still read.
5. **Test script (§3):** `node --test tests/*.test.js`, because newer Node versions do not accept a bare directory.
6. **Repository layout (§3):** the repository root is the `night-watch/` folder; the earlier Express starter files were replaced.
7. **Explanation text:** included on every money event, including frozen and insufficient-funds declines, as the Problem Statement requires.
8. **Model and endpoint (§9.2):** `deepseek-v4.1-flash` on the Alibaba Cloud token-plan endpoint (OpenAI-compatible), with `enable_thinking: false`. On 22 rule texts over 5 rounds it answered 110/110 correctly, median about 0.7 s.
9. **Compile deadline (§9.2):** both attempts share one 6.5 s budget (one call at most 4 s), replacing the 2.5 s retry cutoff, which allowed 7.9 s against the grader's 8 s.
10. **Verifier (§9.5):** numbers are compared as whole numbers; the fixed boundary phrases (“at least”, “or more”, “no more than”, “or less”, “more than”, “less than”) must agree with the operator; the number check is skipped for rules with an `UNKNOWN.*` fact.
11. **Freeze override (§9.4):** other wording containing “freez” (such as “freeze that account”) leaves the flag to the model.
12. **Gap timer (§7):** a gap is given up `gap_timeout_ms` after the longest-waiting event arrived, so several lost events do not add their waits together.
