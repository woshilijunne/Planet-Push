import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const child = spawn(process.execPath, [entry, 'tail', '--format', 'json'], {
  cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let buffer = '';
let finished = false;
function stop(result, exitCode) {
  if (finished) return;
  finished = true;
  clearTimeout(deadline);
  console.log(JSON.stringify(result));
  process.exitCode = exitCode;
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else child.kill('SIGTERM');
}
const deadline = setTimeout(() => stop({ observed: false, code: 'NO_CRON_EVENT_WITHIN_75_SECONDS' }, 1), 75000);
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let boundary;
  while ((boundary = /\r?\n}\r?\n/.exec(buffer))) {
    const end = boundary.index + boundary[0].length;
    const document = buffer.slice(0, end);
    buffer = buffer.slice(end);
    let record;
    try { record = JSON.parse(document.slice(document.indexOf('{'))); } catch { continue; }
    if (record.event?.cron) {
      stop({ observed: true, cron: record.event.cron, scheduledTime: record.event.scheduledTime,
        outcome: record.outcome, exceptions: record.exceptions?.length || 0,
        warnings: (record.logs || []).filter((log) => log.level === 'warn').length }, record.outcome === 'ok' ? 0 : 1);
      return;
    }
  }
  if (buffer.length > 2_000_000) stop({ observed: false, code: 'TAIL_OUTPUT_LIMIT' }, 1);
});
child.stderr.resume();
child.once('error', () => stop({ observed: false, code: 'TAIL_START_FAILED' }, 1));
child.once('exit', () => { if (!finished) stop({ observed: false, code: 'TAIL_EXITED_BEFORE_CRON' }, 1); });
