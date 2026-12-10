# Night Watch

Real-time fraud rule engine for the RUET CSE Fest 2K27 AI Hackathon. It exposes `GET /health` and
`POST /decide`, keeps per-night state in memory, and uses an LLM (`deepseek-v4.1-flash`) only to translate rule text into JSON.

## Run

Requires Node 20 or newer.

```bash
npm install
cp .env.example .env        # then set DEEPSEEK_API_KEY
node --env-file=.env src/server.js
```

On a host that sets environment variables itself, the start command is `npm start`.

## Test

```bash
npm test                                              # all offline tests, including the Night 0 replay
node --env-file=.env scripts/compile-smoke.js         # live model check on the golden rules
BASE_URL=https://<host> npm run smoke:live            # Night 0 replay against a deployed service
```

## Layout

| Path | Responsibility |
|---|---|
| `src/app.js`, `src/server.js` | HTTP wiring and error mapping |
| `src/validation.js` | Request validation |
| `src/sessionManager.js` | Ordering by `seq`, duplicates, gap timeout |
| `src/processor.js`, `src/ledger.js` | Decision pipeline and money state |
| `src/features/` | Built-in facts and the 49 history features |
| `src/rules/` | Compile (LLM), verify and evaluate rules |

Design choices are listed in [DECISIONS.md](DECISIONS.md).

## Deploy

Run **exactly one always-on instance with one process** (state is in memory): Railway, Fly.io with
`min_machines_running = 1`, or a VPS behind Caddy. No serverless, no autoscaling, no cluster mode.

Set `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `DEEPSEEK_MODEL` and `LLM_TIMEOUT_MS` (see `.env.example`);
the host provides `PORT`. After deploying:

1. `curl -i https://<host>/health` returns `200 {"status":"ok"}`.
2. `BASE_URL=https://<host> npm run smoke:live` passes 7/7.
3. `smoke:compile` passes with the production key, each rule well under 6 s.
