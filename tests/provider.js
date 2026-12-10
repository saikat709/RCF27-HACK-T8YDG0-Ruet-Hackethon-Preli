import { once } from 'node:events';
import { createServer } from 'node:http';
import { createDeepSeekCompiler } from '../src/rules/compiler.js';
import { startApp } from './helpers.js';

const completion = (content) => JSON.stringify({ choices: [{ message: { content } }] });

/**
 * Starts the app with the real compiler pointed at a loopback model provider.
 * `replies` are served in order and the last one repeats. A reply is a compiled rule,
 * { status } for an HTTP error, { content } for a raw answer, or 'hang'.
 */
export async function startProviderApp(replies, env = {}) {
  let calls = 0;
  const provider = createServer((req, res) => {
    const reply = replies[Math.min(calls, replies.length - 1)];
    calls += 1;
    req.resume();
    if (reply === 'hang') return;
    res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(completion(reply.content ?? JSON.stringify(reply)));
  }).listen(0);
  await once(provider, 'listening');
  const app = await startApp(createDeepSeekCompiler({
    DEEPSEEK_API_KEY: 'test', DEEPSEEK_BASE_URL: `http://127.0.0.1:${provider.address().port}`, ...env,
  }));
  return {
    baseUrl: app.baseUrl,
    calls: () => calls,
    close: () => {
      app.close();
      provider.closeAllConnections();
      provider.close();
    },
  };
}
