import test from 'node:test';
import assert from 'node:assert/strict';
import { Configuration } from '../src/registry.js';
import { readWatches } from '../src/config.js';
import { issueSession, authorize, localConsole } from '../src/auth.js';
import worker, { ConfigStore } from '../src/worker.js';
import { discoverPublicGroup } from '../src/sources/public.js';
import { stringify } from 'devalue';

class Storage {
  data = new Map();
  async get(key) { return structuredClone(this.data.get(key)); }
  async put(key, value) { this.data.set(key, structuredClone(value)); }
}
const env = { ADMIN_TOKEN: 'example-admin-token-00000000000000000' };
function configEnv() {
  const store = new ConfigStore({ storage: new Storage() }, env);
  return { ...env, CONFIG: { idFromName: () => 'config', get: () => ({ fetch: (url, init) => store.fetch(new Request(url, init)) }) } };
}
function request(path, options = {}) {
  return new Request('https://example.com' + path, { ...options, headers: {
    Authorization: 'Bearer ' + env.ADMIN_TOKEN, 'Content-Type': 'application/json', ...options.headers,
  } });
}

test('configuration seeds once and survives changed deployment defaults', async () => {
  const storage = new Storage(); const configuration = new Configuration(storage);
  const first = await configuration.get();
  assert.equal(first.enabled, false); assert.equal(first.watches[0].authorName, '示例星主');
  const saved = await configuration.replace({ ...first, enabled: true, dailyBudget: 170, watches: [] });
  const afterDeploy = await new Configuration(storage, { ENABLED: 'false', PUSH_DAILY_BUDGET: '200' }).get();
  assert.equal(afterDeploy.enabled, true); assert.deepEqual(afterDeploy.watches, []);
  assert.equal(afterDeploy.dailyBudget, 170); assert.equal(afterDeploy.revision, saved.revision);
});

test('stale configuration cannot overwrite a newer save', async () => {
  const config = new Configuration(new Storage()); const first = await config.get();
  await config.replace({ ...first, dailyBudget: 180 });
  await assert.rejects(config.replace({ ...first, dailyBudget: 160 }), (error) => error.code === 'CONFIG_CONFLICT' && error.status === 409);
  assert.equal((await config.get()).dailyBudget, 180);
});

test('legacy configurations default to the official-account channel without rewriting state', async () => {
  const storage = new Storage(); const configuration = new Configuration(storage);
  const seeded = await configuration.get();
  assert.equal(seeded.pushChannel, 'wechat');
  const { pushChannel, ...legacy } = seeded;
  await storage.put('configuration:v1', legacy);
  const normalized = await configuration.get();
  assert.equal(normalized.pushChannel, 'wechat');
  assert.equal(normalized.revision, legacy.revision);
  assert.deepEqual(await storage.get('configuration:v1'), legacy);
});

test('chat channel persists and old clients preserve it while invalid values cannot overwrite it', async () => {
  const storage = new Storage(); const configuration = new Configuration(storage);
  const first = await configuration.get();
  const chat = await configuration.replace({ ...first, pushChannel: 'clawbot' });
  assert.equal((await new Configuration(storage).get()).pushChannel, 'clawbot');
  const { pushChannel, ...legacyWrite } = chat;
  const preserved = await configuration.replace({ ...legacyWrite, dailyBudget: 177 });
  assert.equal(preserved.pushChannel, 'clawbot');
  assert.deepEqual(preserved.watches, first.watches);
  for (const invalid of ['', null, false, {}]) {
    await assert.rejects(configuration.replace({ ...preserved, pushChannel: invalid }), /INVALID_PUSH_CHANNEL/);
  }
  assert.deepEqual(await configuration.get(), preserved);
  const qq = await configuration.replace({ ...preserved, pushChannel: 'qq' });
  assert.equal((await new Configuration(storage).get()).pushChannel, 'qq');
  assert.equal(qq.revision, preserved.revision + 1);
});

test('switching source preserves identity and credentials cannot enter watch configuration', async () => {
  const configuration = new Configuration(new Storage()); const first = await configuration.get();
  const changed = await configuration.replace({ ...first, watches: first.watches.map((watch) => ({ ...watch, source: 'official' })) });
  assert.equal(changed.watches[0].identity, first.watches[0].identity);
  await assert.rejects(configuration.replace({ ...changed, watches: [{ ...changed.watches[0], token: 'secret' }] }), /UNSUPPORTED_WATCH_FIELD/);
  await assert.rejects(configuration.replace({ ...changed, watches: undefined }), /INVALID_CONFIGURATION/);
});

test('cookie session is HttpOnly, secure on HTTPS and expires', async () => {
  const now = Date.now(); const req = new Request('https://example.com/auth/session');
  const cookie = await issueSession(req, env, now);
  assert.ok(cookie.includes('HttpOnly')); assert.ok(cookie.includes('SameSite=Strict')); assert.ok(cookie.includes('Secure'));
  const cookieHeader = cookie.split(';')[0];
  assert.equal(await authorize(new Request('https://example.com/admin/status', { headers: { Cookie: cookieHeader } }), env, now + 1), true);
  assert.equal(await authorize(new Request('https://example.com/admin/status', { headers: { Cookie: cookieHeader } }), env, now + 9 * 3600000), false);
  assert.equal(await authorize(new Request('https://example.com/admin/status', { headers: { Cookie: cookieHeader + '0' } }), env, now + 1), false);
});

test('cookie writes require same origin while Bearer scripts remain compatible', async () => {
  const cookie = (await issueSession(new Request('https://example.com'), env)).split(';')[0];
  const make = (origin) => new Request('https://example.com/admin/config', { method: 'PUT', headers: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) } });
  assert.equal(await authorize(make(), env), false);
  assert.equal(await authorize(make('https://malicious.example'), env), false);
  assert.equal(await authorize(make('https://example.com'), env), true);
  assert.equal(await authorize(request('/admin/config', { method: 'PUT' }), env), true);
});

test('local automatic sign-in only works with explicit loopback mode', () => {
  assert.equal(localConsole(new Request('http://127.0.0.1:8797'), { LOCAL_CONSOLE: 'true' }), true);
  assert.equal(localConsole(new Request('https://example.com'), { LOCAL_CONSOLE: 'true' }), false);
  assert.equal(localConsole(new Request('http://127.0.0.1:8797'), {}), false);
});

test('login requires correct key and same origin; session status contains no secret', async () => {
  const response = await worker.fetch(new Request('https://example.com/auth/session', { method: 'POST',
    headers: { Origin: 'https://example.com', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: env.ADMIN_TOKEN }) }), env);
  assert.equal(response.status, 200); assert.ok(response.headers.get('Set-Cookie').includes('HttpOnly'));
  const forbidden = await worker.fetch(new Request('https://example.com/auth/session', { method: 'POST',
    body: JSON.stringify({ token: env.ADMIN_TOKEN }) }), env);
  assert.equal(forbidden.status, 403);
  const status = await worker.fetch(new Request('https://example.com/auth/session'), env);
  assert.ok(!(await status.text()).includes(env.ADMIN_TOKEN));
});

test('real ConfigStore serializes concurrent updates and returns conflict through API', async () => {
  const bound = configEnv();
  const initial = await (await worker.fetch(request('/admin/config'), bound)).json();
  const responses = await Promise.all([160, 180].map((dailyBudget) => worker.fetch(request('/admin/config', {
    method: 'PUT', body: JSON.stringify({ ...initial, dailyBudget }),
  }), bound)));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
  const saved = await (await worker.fetch(request('/admin/config'), bound)).json();
  assert.equal(saved.revision, initial.revision + 1);
});

test('static shell has a strict script policy and no-token test does not enqueue', async () => {
  const response = await worker.fetch(new Request('https://example.com/'), { ASSETS: { fetch: async () => new Response('<title>Console</title>', { headers: { 'Content-Type': 'text/html' } }) } });
  assert.equal(response.status, 200); assert.ok(response.headers.get('Content-Security-Policy').includes("script-src 'self'"));
  const push = await worker.fetch(request('/admin/test-push', { method: 'POST' }), configEnv());
  assert.equal(push.status, 503); assert.equal((await push.json()).code, 'PUSHPLUS_TOKEN_REQUIRED');
});

test('public discovery uses the fixed source host and extracts the verified owner', async () => {
  const watch = readWatches()[0];
  const page = { groupId: watch.groupId, group: { name: '示例星球' }, topics: [],
    people: [{ role: '星主', name: watch.authorName, href: '/footprint/' + watch.authorId }] };
  const html = '<script id="__NUXT_DATA__" type="application/json">' + stringify({ data: { page } }) + '</script>';
  const result = await discoverPublicGroup(watch.groupId, async (url) => {
    assert.equal(url, 'https://www.zsxq.com/group/' + watch.groupId); return new Response(html);
  });
  assert.equal(result.authorId, watch.authorId); assert.equal(result.authorName, watch.authorName);
  await assert.rejects(discoverPublicGroup('https://malicious.example/'), /INVALID_ID/);
});
