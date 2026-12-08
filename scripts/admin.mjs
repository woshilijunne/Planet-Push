const [action = 'status', watchId = ''] = process.argv.slice(2);
const allowed = ['status', 'watches', 'preview', 'run', 'test-push'];
if (!allowed.includes(action)) {
  console.error('用法：node scripts/admin.mjs status|watches|preview|run|test-push [监听 ID]');
  process.exitCode = 1;
} else {
  try {
    const base = new URL(process.env.WORKER_URL || '');
    if (base.protocol !== 'https:' && !(base.hostname === '127.0.0.1' && base.protocol === 'http:')) throw new Error();
    const token = process.env.ADMIN_TOKEN || '';
    if (token.length < 32) { console.error('请先设置 ADMIN_TOKEN，长度至少 32 个字符。'); process.exitCode = 1; }
    else {
      const url = new URL('/admin/' + action, base);
      if (watchId) url.searchParams.set('watch', watchId);
      if (action === 'preview' && !watchId) url.searchParams.set('watch', 'example-author');
      const response = await fetch(url, {
        method: ['run', 'test-push'].includes(action) ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(90000), redirect: 'error',
      });
      const result = await response.json();
      console.log(JSON.stringify(result, null, 2));
      if (!response.ok) process.exitCode = 1;
    }
  } catch {
    console.error('ADMIN_REQUEST_FAILED：请检查 WORKER_URL、网络和管理密钥。');
    process.exitCode = 1;
  }
}
