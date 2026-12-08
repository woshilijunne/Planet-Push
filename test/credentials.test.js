import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PushplusCredentials } from '../src/credentials.js';
import worker, { ConfigStore, PushQueue } from '../src/worker.js';
import { issueSession } from '../src/auth.js';
import { credentialsKey } from '../scripts/local-state.mjs';

const admin = 'credential-test-admin-00000000000000000000';
const token = '0123456789abcdef0123456789abcdef';
const replacement = 'fedcba9876543210fedcba9876543210';
const key = '01'.repeat(32);
class Storage {
  data = new Map();
  async get(name) { return structuredClone(this.data.get(name)); }
  async put(name, value) {
    if (typeof name === 'object') { for (const [entry, item] of Object.entries(name)) this.data.set(entry, structuredClone(item)); }
    else this.data.set(name, structuredClone(value));
  }
  async delete(name) { for (const entry of Array.isArray(name) ? name : [name]) this.data.delete(entry); }
  async list({ prefix = '', limit = 1000 } = {}) {
    return new Map([...this.data].filter(([name]) => name.startsWith(prefix))
      .sort(([a], [b]) => a.localeCompare(b)).slice(0, limit).map(([name, item]) => [name, structuredClone(item)]));
  }
}
function boundEnv(extra = {}) {
  const env = { ADMIN_TOKEN: admin, CREDENTIALS_KEY: key, ...extra };
  const configStorage = new Storage(); const queueStorage = new Storage();
  const store = new ConfigStore({ storage: configStorage }, env);
  const queue = new PushQueue({ storage: queueStorage }, env);
  const binding = (instance) => ({ idFromName: () => 'singleton', get: () => ({ fetch: (url, init) => instance.fetch(new Request(url, init)) }) });
  env.CONFIG = binding(store); env.PUSH_QUEUE = binding(queue);
  env.MONITOR = { idFromName: (id) => id, get: () => ({ fetch: async () => Response.json({}) }) };
  return { env, configStorage, queueStorage, queue };
}
function request(path, method = 'GET', data) {
  return new Request('https://example.com' + path, { method, headers: {
    Authorization: 'Bearer ' + admin, 'Content-Type': 'application/json',
  }, body: data === undefined ? undefined : JSON.stringify(data) });
}
const endpoint = '/admin/credentials/pushplus';

test('saved credentials are encrypted, survive restart and stay outside public configuration', async () => {
  const storage = new Storage(); const credentials = new PushplusCredentials(storage, { CREDENTIALS_KEY: key });
  const first = await credentials.write({ revision: 0, token });
  assert.equal(first.configured, true); assert.equal(first.source, 'saved');
  assert.ok(!JSON.stringify(first).includes(token));
  assert.ok(!JSON.stringify([...storage.data]).includes(token));
  const restarted = new PushplusCredentials(storage, { CREDENTIALS_KEY: key, ADMIN_TOKEN: 'changed-admin-key' });
  assert.equal((await restarted.resolve()).token, token);
  const ciphertext = storage.data.get('credentials:pushplus:v1').ciphertext;
  await restarted.write({ revision: 1, token });
  assert.notEqual(storage.data.get('credentials:pushplus:v1').ciphertext, ciphertext);
});

test('invalid token or missing encryption key cannot replace the existing credential', async () => {
  const storage = new Storage(); const credentials = new PushplusCredentials(storage, { CREDENTIALS_KEY: key });
  await credentials.write({ revision: 0, token });
  for (const invalid of ['', 'too-short', 'contains a space in token', 'x'.repeat(257), token + '\n']) {
    await assert.rejects(credentials.write({ revision: 1, token: invalid }), /INVALID_PUSHPLUS_TOKEN/);
  }
  await assert.rejects(new PushplusCredentials(storage).write({ revision: 1, token: replacement }), /CREDENTIALS_KEY_REQUIRED/);
  assert.equal((await credentials.resolve()).token, token);
  assert.equal((await credentials.status()).revision, 1);
});

test('lost keys and tampered ciphertext fail closed instead of using a stale environment token', async () => {
  const storage = new Storage(); const credentials = new PushplusCredentials(storage, { CREDENTIALS_KEY: key });
  await credentials.write({ revision: 0, token });
  const changed = new PushplusCredentials(storage, { CREDENTIALS_KEY: '02'.repeat(32), PUSHPLUS_TOKEN: replacement });
  assert.equal((await changed.resolve()).token, '');
  assert.equal((await changed.status()).error, 'CREDENTIALS_DECRYPT_FAILED');
  assert.equal((await new PushplusCredentials(storage).status()).error, 'CREDENTIALS_KEY_REQUIRED');
  const saved = storage.data.get('credentials:pushplus:v1');
  saved.ciphertext = '00' + saved.ciphertext.slice(2, -2) + 'ff';
  storage.data.set('credentials:pushplus:v1', saved);
  assert.equal((await credentials.status()).configured, false);
  await credentials.write({ revision: 1, token: replacement });
  assert.equal((await credentials.resolve()).token, replacement);
});

test('removal persists across deployments and disables an existing environment fallback', async () => {
  const storage = new Storage(); const env = { CREDENTIALS_KEY: key, PUSHPLUS_TOKEN: token };
  const credentials = new PushplusCredentials(storage, env);
  assert.equal((await credentials.status()).source, 'environment');
  await credentials.write({ revision: 0 }, true);
  assert.equal((await new PushplusCredentials(storage, env).resolve()).token, '');
  assert.equal((await credentials.status()).source, 'disabled');
  await assert.rejects(credentials.write({ revision: 0, token: replacement }), /CREDENTIAL_CONFLICT/);
  await credentials.write({ revision: 1, token: replacement });
  assert.equal((await credentials.resolve()).token, replacement);
});

test('credential API requires authentication and same-origin cookie writes, with no value in responses', async () => {
  const { env, configStorage } = boundEnv();
  const unauthenticated = await worker.fetch(new Request('https://example.com' + endpoint), env);
  assert.equal(unauthenticated.status, 401);
  const cookie = (await issueSession(new Request('https://example.com'), env)).split(';')[0];
  const forbidden = await worker.fetch(new Request('https://example.com' + endpoint, { method: 'PUT',
    headers: { Cookie: cookie, Origin: 'https://another.example' }, body: JSON.stringify({ token, revision: 0 }) }), env);
  assert.equal(forbidden.status, 401);
  const before = await (await worker.fetch(request('/admin/config'), env)).json();
  const saves = await Promise.all([token, replacement].map((value) => worker.fetch(request(endpoint, 'PUT', { revision: 0, token: value }), env)));
  assert.deepEqual(saves.map((response) => response.status).sort(), [200, 409]);
  for (const response of saves) { const text = await response.text(); assert.ok(!text.includes(token)); assert.ok(!text.includes(replacement)); }
  const after = await (await worker.fetch(request('/admin/config'), env)).json();
  assert.deepEqual(after, before);
  assert.ok(!JSON.stringify([...configStorage.data]).includes(token));
  for (const path of [endpoint, '/admin/status', '/admin/config']) {
    const text = await (await worker.fetch(request(path), env)).text();
    for (const secret of [token, replacement, key, admin]) assert.ok(!text.includes(secret));
  }
});

test('real queue uses the UI credential for a test push while keeping monitoring paused', async (t) => {
  const { env } = boundEnv({ PUSHPLUS_TOKEN: replacement });
  const sends = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://www.pushplus.plus/send'); sends.push(JSON.parse(init.body));
    return Response.json({ code: 200, data: 'test-receipt' });
  });
  await worker.fetch(request(endpoint, 'PUT', { revision: 0, token }), env);
  const response = await worker.fetch(request('/admin/test-push', 'POST'), env);
  assert.equal(response.status, 200); assert.equal((await response.json()).status, 'accepted');
  assert.equal(sends.length, 1); assert.equal(sends[0].token, token);
  const status = await (await worker.fetch(request('/admin/status'), env)).json();
  assert.equal(status.enabled, false); assert.equal(status.push.requestsInLast24h, 1);
  await worker.fetch(request(endpoint, 'DELETE', { revision: 1 }), env);
  const blocked = await worker.fetch(request('/admin/test-push', 'POST'), env);
  assert.equal(blocked.status, 503); assert.equal(sends.length, 1);
});

test('browser verification mode prevents sends and queue creation even with a configured token', async (t) => {
  const { env, queue } = boundEnv({ PUSH_TRANSPORT_DISABLED: 'true' });
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('Test mode must never send a real network request'); });
  await worker.fetch(request(endpoint, 'PUT', { revision: 0, token }), env);
  const response = await worker.fetch(request('/admin/test-push', 'POST'), env);
  assert.equal(response.status, 409); assert.equal((await response.json()).code, 'TEST_PUSH_DISABLED');
  const drained = await queue.fetch(new Request('https://internal/drain', { method: 'POST', body: '{}' }));
  assert.equal((await drained.json()).code, 'TEST_PUSH_DISABLED');
  const status = await (await worker.fetch(request('/admin/status'), env)).json();
  assert.equal(status.push.pending, 0); assert.equal(status.push.requestsInLast24h, 0);
});

test('saved chat setting reaches the real Worker queue without enabling monitoring or duplicating tests', async (t) => {
  const { env } = boundEnv(); const sends = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://www.pushplus.plus/send'); sends.push(JSON.parse(init.body));
    return Response.json({ code: 200, data: 'chat-test-receipt' });
  });
  await worker.fetch(request(endpoint, 'PUT', { revision: 0, token }), env);
  const initial = await (await worker.fetch(request('/admin/config'), env)).json();
  const saved = await worker.fetch(request('/admin/config', 'PUT', { ...initial, pushChannel: 'clawbot' }), env);
  assert.equal(saved.status, 200); assert.equal(sends.length, 0);
  const job = await (await worker.fetch(request('/admin/test-push', 'POST'), env)).json();
  assert.equal(job.channel, 'clawbot'); assert.equal(job.status, 'accepted');
  assert.equal(sends.length, 1); assert.equal(sends[0].channel, 'clawbot'); assert.equal(sends[0].template, 'txt');
  assert.ok(sends[0].content.includes('这不是星主的新帖子。')); assert.ok(!sends[0].content.includes('<p>'));
  const status = await (await worker.fetch(request('/admin/status'), env)).json();
  assert.equal(status.enabled, false); assert.equal(status.configuration.pushChannel, 'clawbot');
  assert.equal(status.push.recent[0].channel, 'clawbot'); assert.equal(status.push.requestsInLast24h, 1);
});

test('authenticated callback HTTP route accepts the documented messageInfo envelope', async (t) => {
  const callbackSecret = 'callback-secret-00000000000000000000000';
  const { env } = boundEnv({ CALLBACK_SECRET: callbackSecret, PUBLIC_BASE_URL: 'https://example.com' });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 200, data: 'http-callback-receipt' }));
  await worker.fetch(request(endpoint, 'PUT', { revision: 0, token }), env);
  const job = await (await worker.fetch(request('/admin/test-push', 'POST'), env)).json();
  const response = await worker.fetch(new Request(`https://example.com/callback/${callbackSecret}/${job.callbackId}`, {
    method: 'POST', body: JSON.stringify({ event: 'message_complate',
      messageInfo: { shortCode: 'http-callback-receipt', sendStatus: 2, message: '' } }),
  }), env);
  assert.equal(response.status, 200); assert.equal((await response.json()).state, 'delivered');
  const status = await (await worker.fetch(request('/admin/status'), env)).json();
  assert.equal(status.push.recent[0].status, 'delivered');
});

test('local encryption key survives launcher restarts and test state is isolated', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'zsxq-credentials-'));
  try {
    const local = join(directory, 'local'); const testing = join(directory, 'testing');
    const first = await credentialsKey(local);
    assert.match(first, /^[a-f0-9]{64}$/); assert.equal(await credentialsKey(local), first);
    assert.notEqual(await credentialsKey(testing), first);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
