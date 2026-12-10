# Decisions

Judgment calls where the build plan or the PDFs are silent (build plan §0 rule 6).

1. **Several rules match (§11.3):** the most severe decision wins (DECLINE > HOLD > APPROVE); reasons of all matched rules in evaluation order, de-duplicated, `NONE` dropped if another reason exists.
2. **Partial compile failure (§9.2):** if some rules compile and some fail, answer ACK and run without the failed ones; answer 422 only if every enabled rule fails.
3. **Verifier numbers check (§9.5):** `100` (`f.small_card_10m`) and `10000` (`f.dev_big_60m`) are part of those features' definitions, so they count as present; without this the check rejects correct translations, including golden rule 3.
4. **Body parsing (§6):** `express.text` uses `type: () => true` instead of `'*/*'`, so a request with no `Content-Type` header is still read.
5. **Test script (§3):** `node --test tests/*.test.js`, because newer Node versions do not accept a bare directory.
6. **Repository layout (§3):** the repository root is the `night-watch/` folder; the earlier Express starter files were replaced.
7. **Explanation text:** included on every money event, including frozen and insufficient-funds declines, as the Problem Statement requires.
