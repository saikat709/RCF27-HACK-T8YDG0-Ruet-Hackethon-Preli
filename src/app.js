import express from 'express';
import { ERR } from './constants.js';
import { SessionManager } from './sessionManager.js';
import { AppError } from './util/errors.js';
import { log } from './util/log.js';
import { parseAndValidate } from './validation.js';

// The body is read as text whatever its content type (or without one), then parsed by validation.
const readBodyAsText = express.text({ type: () => true, limit: '2mb' });

function sendError(err, _req, res, _next) {
  if (err instanceof AppError) return res.status(err.status).json({ error: err.code });
  log.error('unhandled', { message: err.message, stack: err.stack });
  return res.status(500).json({ error: ERR.INTERNAL });
}

/** Builds the Express app with GET /health and POST /decide, using the given rule compiler. */
export function createApp({ compiler }) {
  const app = express();
  const sessions = new SessionManager({ compiler });

  app.get('/health', (_req, res) => res.status(200).json({ status: 'ok' }));
  app.post('/decide', readBodyAsText, async (req, res, next) => {
    try {
      const { status, body } = await sessions.handle(parseAndValidate(req.body));
      res.status(status).json(body);
    } catch (err) {
      next(err);
    }
  });
  app.use(sendError);
  return app;
}
