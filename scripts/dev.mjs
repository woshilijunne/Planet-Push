import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { credentialsKey, cloudConsoleUrl } from './local-state.mjs';

async function available(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
let port = Number(process.env.DEV_PORT) || 8797;
while (!await available(port)) { if (++port > 8897) throw new Error('NO_AVAILABLE_DEV_PORT'); }
const entry = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const projectPath = fileURLToPath(new URL('..', import.meta.url));
const persistence = resolve(projectPath, process.env.DEV_PERSIST_PATH || '.wrangler/local-console');
const args = [entry, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--test-scheduled',
  '--var', 'RUNTIME_MODE:local', '--var', 'LOCAL_CONSOLE:true',
  '--var', 'ADMIN_TOKEN:' + (process.env.DEV_SAFE_TEST === 'true' && process.env.DEV_TEST_TOKEN || randomBytes(32).toString('hex'))];
args.push('--var', 'CREDENTIALS_KEY:' + await credentialsKey(persistence));
if (process.env.DEV_SAFE_TEST === 'true') {
  for (const name of ['PUSHPLUS_TOKEN', 'ZSXQ_MCP_URL', 'CALLBACK_SECRET', 'PUBLIC_BASE_URL']) args.push('--var', name + ':');
  args.push('--var', 'PUSH_TRANSPORT_DISABLED:true', '--var', 'CLOUD_CONSOLE_URL:');
} else {
  args.push('--var', 'CLOUD_CONSOLE_URL:' + await cloudConsoleUrl(resolve(projectPath, '.wrangler/cloud/connection.json')));
}
args.push('--persist-to', persistence);
console.log('Local management console: http://127.0.0.1:' + port);
const child = spawn(process.execPath, args, { stdio: 'inherit', windowsHide: true, cwd: fileURLToPath(new URL('..', import.meta.url)) });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
child.once('exit', (code) => { process.exitCode = code ?? 0; });
