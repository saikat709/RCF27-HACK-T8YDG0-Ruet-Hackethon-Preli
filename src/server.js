import { createApp } from './app.js';
import { createDeepSeekCompiler } from './rules/compiler.js';
import { log } from './util/log.js';

const port = process.env.PORT || 3000;
if (!process.env.DEEPSEEK_API_KEY) log.warn('DEEPSEEK_API_KEY is not set; rules cannot be compiled');

createApp({ compiler: createDeepSeekCompiler(process.env) })
  .listen(port, () => log.info('listening', { port }));
