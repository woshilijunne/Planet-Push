import test from 'node:test';
import assert from 'node:assert/strict';
import { stringify } from 'devalue';
import { Monitor } from '../src/monitor.js';
import { Queue } from '../src/queue.js';
import { MonitorError, readConfig, readWatches, idString } from '../src/config.js';
import { parsePublicPage, publicSource } from '../src/sources/public.js';
import { normalizeOfficial, officialSource, unwrapOfficial } from '../src/sources/official.js';
import { pushplusSender, pushplusMessage } from '../src/pushplus.js';
import { deliveryFeedback } from '../ui/delivery.js';
import { renderMessage, notificationText } from '../src/content.js';
import worker from '../src/worker.js';

class Memory {
  values = new Map();
  async get(key) { return structuredClone(this.values.get(key)); }
  async put(key, value) {
    if (typeof key === 'object') {
      for (const [name, entry] of Object.entries(key)) this.values.set(name, structuredClone(entry));
    } else this.values.set(key, structuredClone(value));
  }
  async delete(key) { for (const entry of Array.isArray(key) ? key : [key]) this.values.delete(entry); }
  async list({ prefix = '', limit = 1000 } = {}) {
    return new Map([...this.values].filter(([key]) => key.startsWith(prefix))
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, limit).map(([key, value]) => [key, structuredClone(value)]));
  }
}

const config = readConfig({ ENABLED: 'true', PUSHPLUS_TOKEN: 'fake', PUSH_DAILY_BUDGET: '200' });
const start = 1807000000000;
function topic(id, overrides = {}) {
  return { id, groupId: config.groupId, authorId: config.authorId, authorName: config.authorName,
    groupName: '测试星球', source: 'public', access: 'preview', text: '可见内容',
    timeLabel: '1 分钟前', url: 'https://wx.zsxq.com/topic/' + id, images: [], files: [], ...overrides };
}
function source(topics) {
  return { scan: async () => ({ topics, groupName: '测试星球', warnings: [] }),
    expand: async (value) => value, close: async () => {} };
}
function fakeGateway() {
  const events = new Map();
  return { events, get: async (id) => events.get(id), enqueue: async (event) => {
    if (!events.has(event.id)) events.set(event.id, { ...event, status: 'accepted' });
  } };
}
function event(id, watchId = 'a', createdAt = start) {
  return { id, watchId, topicId: id, kind: 'new', title: '标题', content: '<p>正文</p>', createdAt };
}

test('baseline is silent; IDs stay strings; changing visible text/time does not resend', async () => {
  const storage = new Memory(); const gateway = fakeGateway(); const monitor = new Monitor(storage, gateway);
  const old = topic('82258414284414212'); const fresh = topic('55521484518111284');
  assert.equal((await monitor.run(config, source([old]), start)).state, 'baseline');
  assert.equal(gateway.events.size, 0);
  assert.equal((await monitor.run(config, source([fresh, old]), start + 60000)).queued, 1);
  await monitor.run(config, source([{ ...fresh, text: '编辑过', timeLabel: '2 小时前' }]), start + 120000);
  assert.equal(gateway.events.size, 1);
  assert.ok(await storage.get('seen:55521484518111284'));
});

test('source switch preserves seen records and silently baselines newly visible history', async () => {
  const storage = new Memory(); const gateway = fakeGateway(); const monitor = new Monitor(storage, gateway);
  await monitor.run(config, source([topic('1')]), start);
  await monitor.run(config, source([topic('2')]), start + 60000);
  const official = { ...config, source: 'official' };
  const full = (id) => topic(id, { access: 'full', source: 'official' });
  const result = await monitor.run(official, source([full('0'), full('1'), full('2')]), start + 120000);
  assert.equal(result.baselined, 1);
  assert.equal(gateway.events.size, 1);
  await monitor.run(official, source([full('3'), full('2')]), start + 180000);
  assert.equal(gateway.events.size, 2);
});

test('optional full supplement happens once, only for recently announced previews', async () => {
  const storage = new Memory(); const gateway = fakeGateway(); const monitor = new Monitor(storage, gateway);
  await monitor.run(config, source([topic('1')]), start);
  await monitor.run(config, source([topic('2')]), start + 60000);
  const official = { ...config, source: 'official', supplement: true };
  const full = [topic('1', { access: 'full' }), topic('2', { access: 'full' })];
  await monitor.run(official, source(full), start + 120000);
  await monitor.run(official, source(full), start + 180000);
  assert.equal(gateway.events.size, 2);
  assert.ok([...gateway.events.keys()].some((id) => id.endsWith(':2:full')));
});

test('foreign authors are ignored and watch states remain independent', async () => {
  const gateway = fakeGateway();
  const a = new Monitor(new Memory(), gateway); const b = new Monitor(new Memory(), gateway);
  const other = { ...config, identity: '22:33', groupId: '22', authorId: '33', watchId: 'b' };
  await a.run(config, source([]), start); await b.run(other, source([]), start);
  await a.run(config, source([topic('9', { authorId: '999' }), topic('7')]), start + 60000);
  await b.run(other, source([topic('7', { groupId: '22', authorId: '33' })]), start + 60000);
  assert.equal(gateway.events.size, 2);
});

test('failure backs off without establishing a baseline', async () => {
  const storage = new Memory(); const monitor = new Monitor(storage, fakeGateway());
  const broken = { ...source([]), scan: async () => { throw new MonitorError('PUBLIC_HTTP_429'); } };
  assert.equal((await monitor.run(config, broken, start)).state, 'error');
  assert.equal((await monitor.run(config, source([]), start + 60000)).state, 'waiting');
  assert.equal((await monitor.run(config, source([topic('1')]), start + 300000)).state, 'baseline');
});

test('public parser verifies owner, filters other names and retains huge IDs', () => {
  const page = { groupId: config.groupId, group: { name: '测试' },
    people: [{ name: config.authorName, role: '星主', href: '/footprint/' + config.authorId }],
    topics: [{ id: '82258414284414212', ownerName: config.authorName, html: '<p>可见 &amp; 内容...</p>', time: '刚刚' },
      { id: '2', ownerName: '另一作者', html: '其他内容' }] };
  const html = '<script type="application/json" id="__NUXT_DATA__">' + stringify({ data: { dynamic: page } }) + '</script>';
  const result = parsePublicPage(html, config);
  assert.equal(result.topics.length, 1);
  assert.equal(result.topics[0].id, '82258414284414212');
  assert.equal(result.topics[0].text, '可见 & 内容...');
  assert.equal(result.topics[0].access, 'preview');
  assert.throws(() => parsePublicPage(html, { ...config, authorId: '123' }), /PUBLIC_OWNER_UNVERIFIED/);
  assert.throws(() => parsePublicPage('<html>login</html>', config), /PUBLIC_PAGE_FORMAT_CHANGED/);
});

test('configuration rejects unsafe numeric IDs, duplicate identities and invalid source', () => {
  assert.equal(idString('82258414284414212'), '82258414284414212');
  assert.throws(() => idString(82258414284414212), /UNSAFE_NUMERIC_ID/);
  const watch = readWatches()[0];
  assert.throws(() => readWatches([watch, { ...watch, id: 'duplicate' }]), /DUPLICATE_WATCH_IDENTITY/);
  assert.throws(() => readWatches([{ ...watch, source: 'cookie' }]), /INVALID_WATCH/);
});

test('public network failures distinguish timeout and keep bounded diagnostic messages', async (context) => {
  const warning = context.mock.method(console, 'warn', () => {});
  const timeout = publicSource(config, async () => { throw new DOMException('Source timed out', 'TimeoutError'); });
  await assert.rejects(timeout.scan(), /PUBLIC_FETCH_TIMEOUT/);
  const failure = publicSource(config, async () => { throw new TypeError('x'.repeat(500)); });
  await assert.rejects(failure.scan(), /PUBLIC_FETCH_FAILED/);
  assert.equal(warning.mock.calls[0].arguments[0], 'PUBLIC_FETCH_TIMEOUT');
  assert.equal(warning.mock.calls[1].arguments[2].length, 200);
});

test('official normalization filters exact owner and retains article body', () => {
  const raw = { id: '82258414284414212', owner: { id: config.authorId, name: '示例星主' },
    content: '短摘要', article: { title: '长文', content: '<p>完整正文</p>' } };
  assert.equal(normalizeOfficial(raw, config, true).text, '完整正文');
  assert.equal(normalizeOfficial(raw, { ...config, authorId: '123' }, true), null);
  assert.throws(() => normalizeOfficial({ ...raw, id: 82258414284414212 }, config), /UNSAFE_NUMERIC_ID/);
});

test('official adapter follows documented MCP envelope and top-level projection', async () => {
  const calls = []; let closed = false;
  const raw = { topic_id: '82258414284414212', type: 'talk', title: '长文', content: '正文',
    owner: { user_id: config.authorId, name: config.authorName },
    group: { group_id: config.groupId, name: '测试' } };
  const fake = {
    connect: async () => {},
    listTools: async () => ({ tools: [{ name: 'call_zsxq_api', inputSchema: { properties: { query: {}, shape: {} } } }] }),
    callTool: async (request) => {
      calls.push(request);
      const data = calls.length === 1 ? { topics: [raw] } : { topic: raw };
      return { content: [{ type: 'text', text: JSON.stringify({ success: true, status_code: 200, body: { succeeded: true, resp_data: data } }) }] };
    },
    close: async () => { closed = true; },
  };
  const source = officialSource({ ...config, mcpUrl: 'https://api.zsxq.com/mcp/fake-key' }, () => fake);
  const snapshot = await source.scan();
  const detail = await source.expand(snapshot.topics[0]);
  assert.equal(detail.text, '正文'); assert.equal(detail.access, 'full');
  assert.equal(calls[0].arguments.shape, 'topic.excerpt');
  assert.equal(calls[0].arguments.query.shape, undefined);
  assert.equal(calls[1].arguments.shape, 'topic.brief');
  assert.equal(calls[1].arguments.path, '/v2/topics/82258414284414212/info');
  await source.close(); assert.equal(closed, true);
  assert.throws(() => unwrapOfficial({ structuredContent: { success: true, status_code: 200, body: { succeeded: false } } }), /OFFICIAL_PERMISSION_OR_API_ERROR/);
  assert.throws(() => unwrapOfficial({ structuredContent: { success: false, status_code: 429 } }), /OFFICIAL_HTTP_429/);
});

test('message escapes untrusted HTML and labels oversized authorized text as excerpt', () => {
  const rendered = renderMessage(topic('1', { text: '<img src=x onerror=alert(1)>', images: ['javascript:alert(1)'] }));
  assert.ok(rendered.content.includes('&lt;img'));
  assert.ok(!rendered.content.includes('<img src="javascript:'));
  assert.ok(rendered.title.includes('公开预览'));
  assert.ok(renderMessage(topic('1', { access: 'full', text: '长'.repeat(16001) })).title.includes('节选'));
});

test('pushplus acceptance is not delivery, enqueue is idempotent', async () => {
  let sends = 0; const storage = new Memory();
  const queue = new Queue(storage, async () => { sends++; return { state: 'accepted', shortCode: 'receipt', hasCallback: true }; });
  await queue.enqueue(event('a')); await queue.enqueue(event('a'));
  await queue.drain(config, start); await queue.drain(config, start + 60000);
  assert.equal(sends, 1); assert.equal((await queue.get('a')).status, 'accepted');
  const job = await queue.get('a');
  await assert.rejects(queue.callback(job.callbackId, { shortCode: 'wrong', sendStatus: 2 }), /CALLBACK_RECEIPT_MISMATCH/);
  await queue.callback(job.callbackId, { shortCode: 'receipt', sendStatus: 2 });
  await queue.callback(job.callbackId, { shortCode: 'receipt', sendStatus: 1 });
  assert.equal((await queue.get('a')).status, 'delivered');
});

test('network uncertainty does not retry, but a later callback can confirm delivery', async () => {
  let sends = 0; const queue = new Queue(new Memory(), async () => { sends++; throw new Error('timeout'); });
  await queue.enqueue(event('a')); await queue.drain(config, start); await queue.drain(config, start + 60000);
  assert.equal(sends, 1); assert.equal((await queue.get('a')).status, 'uncertain');
  await queue.callback((await queue.get('a')).callbackId, { shortCode: 'late-receipt', sendStatus: 2 });
  assert.equal((await queue.get('a')).status, 'delivered');
});

test('explicit rejection retries at most three times with delay', async () => {
  let sends = 0; const queue = new Queue(new Memory(), async () => { sends++; return { state: 'rejected', code: 'PUSHPLUS_905' }; });
  await queue.enqueue(event('a'));
  for (const offset of [0, 60000, 301000, 902000, 1803000]) await queue.drain(config, start + offset);
  assert.equal(sends, 3); assert.equal((await queue.get('a')).status, 'failed');
});

test('all watches share a four-per-minute limit and rolling daily budget', async () => {
  let sends = 0; const queue = new Queue(new Memory(), async () => ({ state: 'accepted', shortCode: String(++sends) }));
  for (let i = 0; i < 6; i++) await queue.enqueue(event(String(i), 'watch-' + i));
  await queue.drain(config, start); await queue.drain(config, start + 1000);
  assert.equal(sends, 4);
  await queue.drain({ ...config, dailyBudget: 5 }, start + 60000);
  assert.equal(sends, 5);
});

test('interrupted in-flight jobs become uncertain rather than being resent', async () => {
  let sends = 0; const storage = new Memory(); const queue = new Queue(storage, async () => { sends++; });
  await queue.enqueue(event('a'));
  await storage.put('job:a', { ...await queue.get('a'), status: 'sending' });
  await queue.drain(config, start);
  assert.equal(sends, 0); assert.equal((await queue.get('a')).status, 'uncertain');
});

test('rate limit uses each request time even when earlier network calls were slow', async () => {
  let now = start; let slow = true; let sends = 0;
  const queue = new Queue(new Memory(), async () => {
    if (slow) now += 10000;
    return { state: 'accepted', shortCode: String(++sends) };
  }, () => now);
  for (let i = 0; i < 8; i++) await queue.enqueue(event(String(i)));
  await queue.drain(config, start);
  assert.equal(sends, 4);
  now = start + 61000; slow = false;
  await queue.drain(config, now);
  assert.equal(sends, 5);
});

test('test-push targeting does not release unrelated queued posts', async () => {
  const sent = []; const queue = new Queue(new Memory(), async (job) => { sent.push(job.id); return { state: 'accepted', shortCode: job.id }; });
  await queue.enqueue(event('ordinary')); await queue.enqueue(event('test'));
  await queue.drain(config, start, 'test');
  assert.deepEqual(sent, ['test']); assert.equal((await queue.get('ordinary')).status, 'queued');
});

test('budget-blocked tests resume on normal drain while paused watches stay held', async () => {
  const sent = []; const storage = new Memory();
  const queue = new Queue(storage, async (job) => { sent.push(job.id); return { state: 'accepted', shortCode: job.id }; });
  await storage.put('budget', [start]);
  await queue.enqueue({ ...event('test'), kind: 'test' });
  await queue.enqueue({ ...event('paused'), identity: '11:22' });
  const limited = { ...config, dailyBudget: 1, activeIdentities: [] };
  await queue.drain(limited, start, 'test');
  assert.deepEqual(sent, []);
  assert.equal((await queue.get('test')).status, 'queued');
  await queue.drain({ ...limited, enabled: false }, start + 86400001);
  assert.deepEqual(sent, []);
  await queue.drain(limited, start + 86400001);
  assert.deepEqual(sent, ['test']);
  assert.equal((await queue.get('paused')).status, 'queued');
});

test('paused or removed watches keep their queue on hold', async () => {
  const sent = []; const storage = new Memory();
  const queue = new Queue(storage, async (job) => { sent.push(job.id); return { state: 'accepted', shortCode: job.id }; });
  await queue.enqueue({ ...event('paused'), identity: '11:22' });
  await queue.enqueue({ ...event('active'), identity: '33:44' });
  await queue.drain({ ...config, activeIdentities: ['33:44'] }, start);
  assert.deepEqual(sent, ['active']);
  assert.equal((await queue.get('paused')).status, 'queued');
  assert.equal(await storage.get('payload:active'), undefined);
  assert.ok(await storage.get('payload:paused'));
});

test('a lost cross-object enqueue response does not duplicate delivery', async () => {
  let sends = 0; let loseResponse = true;
  const queue = new Queue(new Memory(), async () => ({ state: 'accepted', shortCode: String(++sends) }));
  const gateway = { get: (id) => queue.get(id), enqueue: async (entry) => {
    const result = await queue.enqueue(entry);
    if (loseResponse) { loseResponse = false; throw new Error('lost response'); }
    return result;
  } };
  const monitor = new Monitor(new Memory(), gateway);
  await monitor.run(config, source([]), start);
  assert.equal((await monitor.run(config, source([topic('7')]), start + 60000)).state, 'error');
  await queue.drain(config, start + 60000);
  await monitor.run(config, source([topic('7')]), start + 121000);
  await queue.drain(config, start + 121000);
  assert.equal(sends, 1);
});

test('sender includes callback and treats invalid responses as uncertain', async () => {
  const before = Date.now();
  const sender = pushplusSender({ ...config, baseUrl: 'https://example.com', callbackSecret: 'secret' }, async (url, init) => {
    const payload = JSON.parse(init.body);
    assert.equal(payload.channel, 'wechat'); assert.equal(payload.template, 'html');
    assert.equal(payload.content, '<p>正文</p>');
    assert.equal(payload.callbackUrl, 'https://example.com/callback/secret/uuid');
    assert.ok(Number.isSafeInteger(payload.timestamp));
    assert.ok(payload.timestamp >= before + 600000 && payload.timestamp <= Date.now() + 600000, 'Expiry must be a future millisecond timestamp');
    return Response.json({ code: 200, data: 'r' });
  });
  assert.equal((await sender({ ...event('a'), callbackId: 'uuid' })).state, 'accepted');
  const invalid = pushplusSender(config, async () => new Response('unexpected'));
  assert.equal((await invalid(event('a'))).state, 'uncertain');
});

test('chat delivery uses the documented channel and plain text while retaining body and links', async () => {
  const rendered = renderMessage(topic('32', { title: '原始标题', text: '正文第一行\n第二行 & <literal>',
    images: ['https://example.com/image.png'], files: [{ name: '研究附件', url: 'https://example.com/report.pdf?a=1&b=2' }] }));
  let payload;
  const sender = pushplusSender({ ...config, pushChannel: 'clawbot' }, async (url, init) => {
    payload = JSON.parse(init.body);
    return Response.json({ code: 200, data: 'chat-receipt' });
  });
  assert.equal((await sender({ ...event('chat'), ...rendered })).state, 'accepted');
  assert.equal(payload.channel, 'clawbot'); assert.equal(payload.template, 'txt');
  assert.ok(payload.content.startsWith(rendered.title));
  for (const value of ['原始标题', '正文第一行\n第二行 & <literal>', '研究附件', '公开页面可见内容',
    'https://example.com/image.png', 'https://example.com/report.pdf?a=1&b=2', 'https://wx.zsxq.com/topic/32']) {
    assert.ok(payload.content.includes(value), value);
  }
  for (const html of ['<p>', '<a href=', '<img src=', '&amp;', '&lt;']) assert.ok(!payload.content.includes(html));
  let qqPayload;
  const qqSender = pushplusSender({ ...config, pushChannel: 'qq' }, async (url, init) => {
    qqPayload = JSON.parse(init.body);
    return Response.json({ code: 200, data: 'qq-receipt' });
  });
  assert.equal((await qqSender({ ...event('qq'), ...rendered })).state, 'accepted');
  assert.equal(qqPayload.channel, 'qq'); assert.equal(qqPayload.template, 'txt');
  assert.ok(qqPayload.title.startsWith(rendered.title + '｜'));
  assert.ok(qqPayload.title.includes('正文第一行'));
  assert.ok(qqPayload.content.startsWith(rendered.title));
  assert.ok(qqPayload.content.includes('正文第一行\n第二行 & <literal>'));
  assert.ok(!qqPayload.content.includes('<p>'));
  assert.throws(() => pushplusSender({ ...config, pushChannel: 'unknown' }), /INVALID_PUSH_CHANNEL/);
  assert.throws(() => readConfig({ PUSH_CHANNEL: 'unknown' }), /INVALID_PUSH_CHANNEL/);
});

test('legacy HTML payload conversion ignores executable text and retains only HTTPS links', () => {
  const converted = notificationText('<p>正文 &amp; 原文</p><script>bad()</script><style>hidden</style>' +
    '<a href="https://example.com/post?a=1&amp;b=2">原帖</a><img src="https://example.com/image">' +
    '<a href="javascript:alert(1)">附件</a>');
  assert.ok(converted.includes('正文 & 原文'));
  assert.ok(converted.includes('https://example.com/post?a=1&b=2'));
  assert.ok(converted.includes('https://example.com/image'));
  for (const invalid of ['bad()', 'hidden', 'javascript:', '<p>']) assert.ok(!converted.includes(invalid));
});

test('switching delivery channel retains deduplication and sends pending legacy payloads through chat', async () => {
  const storage = new Memory(); const payloads = [];
  const fetcher = async (url, init) => {
    payloads.push(JSON.parse(init.body)); return Response.json({ code: 200, data: String(payloads.length) });
  };
  const original = new Queue(storage, pushplusSender(config, fetcher));
  await original.enqueue(event('sent')); await original.enqueue(event('pending'));
  await original.drain(config, start, 'sent');
  const chatConfig = { ...config, pushChannel: 'clawbot' };
  const switched = new Queue(storage, pushplusSender(chatConfig, fetcher));
  await switched.enqueue(event('sent')); await switched.drain(chatConfig, start + 60000);
  assert.deepEqual(payloads.map((payload) => payload.channel), ['wechat', 'clawbot']);
  assert.equal(payloads[1].content, '标题\n\n正文');
  assert.equal((await switched.get('sent')).channel, 'wechat');
  assert.equal((await switched.get('pending')).channel, 'clawbot');
});

test('full-length Chinese messages stay within the queue size without storing a second body', async () => {
  const rendered = renderMessage(topic('long', { access: 'full', text: '长'.repeat(16000) }));
  const queued = { ...event('long'), ...rendered };
  assert.ok(new TextEncoder().encode(JSON.stringify(queued)).length < 110000);
  assert.equal(queued.textContent, undefined);
  const queue = new Queue(new Memory(), async () => ({ state: 'accepted', shortCode: 'long' }));
  assert.equal((await queue.enqueue(queued)).status, 'queued');
  assert.equal(notificationText(rendered.content).match(/长/g).length, 16000);
});

test('provider rejection retains a bounded reason without leaking credentials or URLs', async () => {
  const secret = 'example-secret-token-00000000000000';
  const sender = pushplusSender({ ...config, pushToken: secret, callbackSecret: 'private-callback' }, async () => Response.json({
    code: 999, msg: `消息过期 token=${secret} callback=private-callback https://example.com/private?token=${secret}\n${'长'.repeat(500)}`,
  }));
  const result = await sender(event('a'));
  assert.equal(result.code, 'PUSHPLUS_999'); assert.equal(result.state, 'rejected');
  assert.ok(result.providerMessage.startsWith('消息过期')); assert.ok(result.providerMessage.length <= 300);
  for (const value of [secret, 'private-callback', 'https://', '\n']) assert.ok(!result.providerMessage.includes(value));
  assert.equal(pushplusMessage({ token: secret }), '');
});

test('rejected send records its reason and a later acceptance clears the old error', async () => {
  let calls = 0;
  const queue = new Queue(new Memory(), async () => ++calls === 1 ?
    { state: 'rejected', code: 'PUSHPLUS_999', providerMessage: '消息时间戳已过期' } :
    { state: 'accepted', shortCode: 'accepted-later' });
  await queue.enqueue(event('recovery')); await queue.drain(config, start);
  assert.equal((await queue.get('recovery')).providerMessage, '消息时间戳已过期');
  await queue.drain(config, start + 300001);
  const recovered = await queue.get('recovery');
  assert.equal(recovered.status, 'accepted'); assert.equal(recovered.code, undefined); assert.equal(recovered.providerMessage, undefined);
});

test('official nested callbacks update delivery and reject unrelated events or invalid statuses', async () => {
  const queue = new Queue(new Memory(), async () => ({ state: 'accepted', shortCode: 'official-receipt', hasCallback: true }));
  await queue.enqueue(event('callback')); await queue.drain(config, start);
  const job = await queue.get('callback');
  for (const invalid of [null, { event: 'add_friend', messageInfo: { shortCode: 'official-receipt', sendStatus: 2 } },
    { event: 'message_complate', messageInfo: null }, { shortCode: 'official-receipt', sendStatus: null }]) {
    await assert.rejects(queue.callback(job.callbackId, invalid), /INVALID_CALLBACK/);
  }
  await queue.callback(job.callbackId, { event: 'message_complate', messageInfo: {
    shortCode: 'official-receipt', sendStatus: 3, message: '微信公众号未关注，用户标识 abcdef0123456789abcdef0123456789',
  } });
  const failed = await queue.get('callback');
  assert.equal(failed.status, 'failed'); assert.equal(failed.code, 'PUSHPLUS_DELIVERY_FAILED');
  assert.ok(failed.providerMessage.includes('微信公众号未关注')); assert.ok(!failed.providerMessage.includes('abcdef0123456789'));
  await queue.callback(job.callbackId, { event: 'message_complate', messageInfo: { shortCode: 'official-receipt', sendStatus: 2 } });
  const delivered = await queue.get('callback');
  assert.equal(delivered.status, 'delivered'); assert.equal(delivered.providerMessage, undefined); assert.equal(delivered.code, undefined);
});

test('delivery feedback distinguishes provider refusal, rate waits and missing local callbacks', () => {
  const rejected = deliveryFeedback({ status: 'queued', code: 'PUSHPLUS_999', providerMessage: '消息过期' });
  assert.equal(rejected.type, 'danger'); assert.ok(rejected.text.includes('消息过期')); assert.ok(!rejected.text.includes('等待发送额度'));
  const old = deliveryFeedback({ status: 'queued', code: 'PUSHPLUS_999' });
  assert.ok(old.text.includes('旧记录'));
  assert.ok(deliveryFeedback({ status: 'queued' }).text.includes('等待发送额度'));
  assert.ok(deliveryFeedback({ status: 'accepted', hasCallback: false }).text.includes('未配置回调'));
});

test('public health exposes no watch details and admin requires a token', async () => {
  const health = await worker.fetch(new Request('https://example.com/health'), {});
  assert.deepEqual(await health.json(), { ok: true, service: 'zsxq-owner-push' });
  assert.equal((await worker.fetch(new Request('https://example.com/admin/watches'), { ADMIN_TOKEN: 'a'.repeat(32) })).status, 401);
  const env = { ADMIN_TOKEN: 'a'.repeat(32), CONFIG: { idFromName: () => 'config', get: () => ({
    fetch: async () => Response.json({ watches: readWatches() }),
  }) } };
  const response = await worker.fetch(new Request('https://example.com/admin/watches', { headers: { Authorization: 'Bearer ' + 'a'.repeat(32) } }), env);
  assert.equal(response.status, 200); assert.equal((await response.json())[0].id, 'example-author');
});
