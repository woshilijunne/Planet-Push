import { DEFAULTS, MonitorError, readConfig, readLimited } from './config.js';
import { createSource } from './sources/index.js';
import { Monitor } from './monitor.js';
import { Queue } from './queue.js';
import { pushplusSender } from './pushplus.js';
import { Configuration } from './registry.js';
import { authorize, equalSecret, issueSession, expireSession, localConsole, sameOrigin } from './auth.js';
import { discoverPublicGroup } from './sources/public.js';
import { PushplusCredentials } from './credentials.js';

function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

function configStub(env) { return env.CONFIG.get(env.CONFIG.idFromName('configuration-v1')); }

async function settings(env) {
  return rpc(configStub(env), '/snapshot');
}

function configuredEnv(env, snapshot) {
  return { ...env, ENABLED: String(snapshot.enabled), PUSH_DAILY_BUDGET: String(snapshot.dailyBudget), PUSH_CHANNEL: snapshot.pushChannel || 'wechat' };
}

async function pushCredentials(env, resolve = false) {
  return rpc(configStub(env), '/credentials/pushplus' + (resolve ? '/resolve' : ''));
}

async function queueConfig(env, snapshot) {
  const credentials = await pushCredentials(env, true);
  if (credentials.error) throw new MonitorError(credentials.error, 0, 503);
  const config = readConfig({ ...configuredEnv(env, snapshot), PUSHPLUS_TOKEN: credentials.token }, { id: 'queue', groupId: DEFAULTS.GROUP_ID, authorId: DEFAULTS.AUTHOR_ID,
    authorName: DEFAULTS.AUTHOR_NAME, source: 'public', enabled: true });
  return { ...config, activeIdentities: snapshot.watches.filter((watch) => watch.enabled !== false).map((watch) => watch.identity) };
}

async function body(request) {
  try { return JSON.parse(await readLimited(request, 120000)); }
  catch { throw new MonitorError('INVALID_JSON_BODY'); }
}

function queueStub(env) { return env.PUSH_QUEUE.get(env.PUSH_QUEUE.idFromName('pushplus-self-v1')); }

async function rpc(stub, path, payload) {
  const response = await stub.fetch(`https://internal${path}`, payload === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new MonitorError(result.code || 'INTERNAL_RPC_FAILED', 0, response.status);
  return result;
}

function gateway(env) {
  return {
    enqueue: (event) => rpc(queueStub(env), '/enqueue', event),
    get: (id) => rpc(queueStub(env), `/get?id=${encodeURIComponent(id)}`),
  };
}

async function watchRpc(env, watch, action) {
  const stub = env.MONITOR.get(env.MONITOR.idFromName(watch.identity));
  return rpc(stub, `/${action}?watch=${encodeURIComponent(watch.id)}`, action === 'run' ? {} : undefined);
}

async function runAll(env, selected = '') {
  const snapshot = await settings(env);
  const watches = snapshot.watches.filter((watch) => !selected || watch.id === selected);
  if (selected && !watches.length) throw new MonitorError('WATCH_NOT_FOUND');
  if (!snapshot.enabled) return { watches: watches.map((watch) => ({ watchId: watch.id, state: 'paused' })), push: { state: 'paused' } };
  const runs = await Promise.allSettled(watches.map((watch) => watchRpc(env, watch, 'run')));
  const results = runs.map((result, index) => ({
    watchId: watches[index].id,
    ...(result.status === 'fulfilled' ? result.value : { state: 'error', code: 'WATCH_REQUEST_FAILED' }),
  }));
  const push = await rpc(queueStub(env), '/drain', {});
  return { watches: results, push };
}

class Serialized {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.tail = Promise.resolve(); }
  fetch(request) {
    const result = this.tail.then(() => this.handle(request)).catch((error) =>
      json({ code: error instanceof MonitorError ? error.code : 'INTERNAL_OPERATION_FAILED' }, error.status || 400));
    this.tail = result.then(() => {});
    return result;
  }
}

export class PlanetMonitor extends Serialized {
  async handle(request) {
    const url = new URL(request.url);
    const snapshot = await settings(this.env);
    const watch = snapshot.watches.find((item) => item.id === url.searchParams.get('watch'));
    if (!watch) throw new MonitorError('WATCH_NOT_FOUND');
    const config = readConfig(configuredEnv(this.env, snapshot), watch);
    if (url.pathname === '/status') {
      return json({ ...watch, watchId: watch.id, ...(await this.ctx.storage.get('meta') || {}),
        source: watch.source, enabled: config.enabled, configuredEnabled: watch.enabled });
    }
    if (url.pathname === '/run') {
      const monitor = new Monitor(this.ctx.storage, gateway(this.env));
      return json(await monitor.run(config, createSource(config)));
    }
    throw new MonitorError('ROUTE_NOT_FOUND');
  }
}

export class ConfigStore extends Serialized {
  async handle(request) {
    const path = new URL(request.url).pathname;
    const credentials = new PushplusCredentials(this.ctx.storage, this.env);
    if (path === '/credentials/pushplus/resolve') return json(await credentials.resolve());
    if (path === '/credentials/pushplus') {
      if (request.method === 'GET') return json(await credentials.status());
      const input = await body(request);
      return json(await credentials.write(input, input.remove === true));
    }
    const configuration = new Configuration(this.ctx.storage, this.env);
    if (path === '/snapshot') {
      return json(request.method === 'POST' ? await configuration.replace(await body(request)) : await configuration.get());
    }
    throw new MonitorError('ROUTE_NOT_FOUND');
  }
}

export class PushQueue extends Serialized {
  async handle(request) {
    const url = new URL(request.url);
    const queue = new Queue(this.ctx.storage, async () => { throw new MonitorError('SENDER_NOT_INITIALIZED'); });
    if (url.pathname === '/enqueue') return json(await queue.enqueue(await body(request)));
    if (url.pathname === '/get') return json(await queue.get(url.searchParams.get('id')));
    if (url.pathname === '/drain') {
      if (this.env.PUSH_TRANSPORT_DISABLED === 'true') return json({ state: 'blocked', code: 'TEST_PUSH_DISABLED' });
      const config = await queueConfig(this.env, await settings(this.env));
      queue.send = pushplusSender(config);
      const input = await body(request);
      return json(await queue.drain(input.onlyId ? { ...config, enabled: true } : config, Date.now(), input.onlyId));
    }
    if (url.pathname === '/status') return json(await queue.status());
    if (url.pathname === '/purge-tests') return json(await queue.purgeTests());
    if (url.pathname === '/callback') {
      const input = await body(request);
      return json(await queue.callback(input.id, input.payload));
    }
    throw new MonitorError('ROUTE_NOT_FOUND');
  }
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, service: 'zsxq-owner-push' });
  if (url.pathname === '/auth/session' && request.method === 'GET') {
    return json({ authenticated: await authorize(request, env), localAvailable: localConsole(request, env),
      configured: (env.ADMIN_TOKEN || '').length >= 32 });
  }
  if (['/auth/session', '/auth/local', '/auth/logout'].includes(url.pathname) && request.method === 'POST') {
    if (!sameOrigin(request)) return json({ code: 'ORIGIN_REJECTED' }, 403);
    if (url.pathname === '/auth/logout') {
      return Response.json({ ok: true }, { headers: { 'Set-Cookie': expireSession(request), 'Cache-Control': 'no-store' } });
    }
    if ((env.ADMIN_TOKEN || '').length < 32) return json({ code: 'ADMIN_TOKEN_NOT_CONFIGURED' }, 503);
    if (url.pathname === '/auth/local') {
      if (!localConsole(request, env)) return json({ code: 'NOT_FOUND' }, 404);
    } else {
      const input = await body(request);
      if (typeof input.token !== 'string' || !equalSecret(input.token, env.ADMIN_TOKEN)) return json({ code: 'UNAUTHORIZED' }, 401);
    }
    return Response.json({ ok: true }, { headers: { 'Set-Cookie': await issueSession(request, env), 'Cache-Control': 'no-store' } });
  }
  if (url.pathname.startsWith('/callback/')) {
    const parts = url.pathname.split('/');
    if (request.method !== 'POST' || parts.length !== 4 || (env.CALLBACK_SECRET || '').length < 32 ||
        !equalSecret(decodeURIComponent(parts[2]), env.CALLBACK_SECRET)) return json({ code: 'NOT_FOUND' }, 404);
    if (!/^[a-f0-9-]{36}$/.test(parts[3])) return json({ code: 'INVALID_CALLBACK' }, 400);
    return json(await rpc(queueStub(env), '/callback', { id: parts[3], payload: await body(request) }));
  }
  if (!url.pathname.startsWith('/admin/')) {
    if (['GET', 'HEAD'].includes(request.method) && env.ASSETS) return env.ASSETS.fetch(request);
    return json({ code: 'NOT_FOUND' }, 404);
  }
  if ((env.ADMIN_TOKEN || '').length < 32) return json({ code: 'ADMIN_TOKEN_NOT_CONFIGURED' }, 503);
  if (!await authorize(request, env)) {
    return json({ code: 'UNAUTHORIZED' }, 401);
  }
  const selected = url.searchParams.get('watch') || '';
  if (url.pathname === '/admin/credentials/pushplus') {
    if (request.method === 'GET') return json(await pushCredentials(env));
    if (['PUT', 'DELETE'].includes(request.method)) {
      const input = await body(request);
      return json(await rpc(configStub(env), '/credentials/pushplus', { ...input, remove: request.method === 'DELETE' }));
    }
  }
  if (url.pathname === '/admin/config') {
    if (request.method === 'GET') return json(await settings(env));
    if (request.method === 'PUT') return json(await rpc(configStub(env), '/snapshot', await body(request)));
  }
  if (url.pathname === '/admin/watches' && request.method === 'GET') return json((await settings(env)).watches);
  if (url.pathname === '/admin/discover' && request.method === 'GET') {
    return json(await discoverPublicGroup(url.searchParams.get('group')));
  }
  if (url.pathname === '/admin/status' && request.method === 'GET') {
    const configuration = await settings(env);
    const pushplus = await pushCredentials(env);
    const states = [];
    for (const watch of configuration.watches) {
      try { states.push(await watchRpc(env, watch, 'status')); }
      catch { states.push({ ...watch, watchId: watch.id, lastError: 'WATCH_REQUEST_FAILED' }); }
    }
    return json({ enabled: configuration.enabled, configuration, watches: states, push: await rpc(queueStub(env), '/status'),
      runtime: env.RUNTIME_MODE === 'local' ? 'local' : 'cloud',
      cloudConsoleUrl: env.RUNTIME_MODE === 'local' ? env.CLOUD_CONSOLE_URL || '' : '',
      credentials: { pushplus: pushplus.configured, pushplusInfo: pushplus, official: !!env.ZSXQ_MCP_URL,
        callback: !!env.PUBLIC_BASE_URL && (env.CALLBACK_SECRET || '').length >= 32 } });
  }
  if (url.pathname === '/admin/preview' && request.method === 'GET') {
    const snapshot = await settings(env);
    const watch = snapshot.watches.find((item) => item.id === selected);
    if (!watch) throw new MonitorError('WATCH_NOT_FOUND');
    const source = createSource(readConfig(configuredEnv(env, snapshot), watch));
    try { return json(await source.scan()); } finally { await source.close(); }
  }
  if (url.pathname === '/admin/run' && request.method === 'POST') return json(await runAll(env, selected));
  if (url.pathname === '/admin/purge-tests' && request.method === 'POST') return json(await rpc(queueStub(env), '/purge-tests'));
  if (url.pathname === '/admin/test-push' && request.method === 'POST') {
    const credentials = await pushCredentials(env);
    if (credentials.error) return json({ code: credentials.error }, 503);
    if (!credentials.configured) return json({ code: 'PUSHPLUS_TOKEN_REQUIRED' }, 503);
    if (env.PUSH_TRANSPORT_DISABLED === 'true') return json({ code: 'TEST_PUSH_DISABLED' }, 409);
    const id = `test:${crypto.randomUUID()}`;
    await gateway(env).enqueue({ id, watchId: 'test', topicId: '', kind: 'test', createdAt: Date.now(),
      title: '知识星球监听：推送测试', content: `<p>pushplus 通道测试（${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}）。这不是星主的新帖子。</p>` });
    await rpc(queueStub(env), '/drain', { onlyId: id });
    return json(await gateway(env).get(id));
  }
  return json({ code: 'ROUTE_OR_METHOD_NOT_FOUND' }, 404);
}

export default {
  async fetch(request, env) {
    let response;
    try { response = await handle(request, env); }
    catch (error) { response = json({ code: error instanceof MonitorError ? error.code : 'REQUEST_FAILED' }, error.status || 400); }
    const secure = new Response(response.body, response);
    secure.headers.set('X-Content-Type-Options', 'nosniff');
    secure.headers.set('Referrer-Policy', 'no-referrer');
    secure.headers.set('X-Frame-Options', 'DENY');
    secure.headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    return secure;
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runAll(env).catch(() => { console.warn('SCHEDULED_RUN_FAILED'); }));
  },
};
