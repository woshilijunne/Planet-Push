import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const token = 'browser-test-admin-token-0000000000000000';
const seed = [{ id: 'example-author', groupId: '123456789012', authorId: '987654321098', authorName: '示例星主',
  groupName: '示例星球', source: 'public', enabled: true, supplementOnUpgrade: false }];

async function config(page) { return page.evaluate(async () => (await fetch('/admin/config')).json()); }
async function update(page, changes) {
  return page.evaluate(async (patch) => {
    const current = await (await fetch('/admin/config')).json();
    const response = await fetch('/admin/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...current, ...patch }) });
    if (!response.ok) throw new Error('Configuration update failed');
    return response.json();
  }, changes);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '监听列表', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const current = await (await fetch('/admin/credentials/pushplus')).json();
    const response = await fetch('/admin/credentials/pushplus', { method: 'DELETE',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision: current.revision }) });
    if (!response.ok) throw new Error('Credential reset failed');
  });
  await update(page, { enabled: false, dailyBudget: 200, watches: seed, pushChannel: 'wechat' });
  await page.reload();
  await expect(page.locator('[data-watch-row=example-author]')).toBeVisible();
});

test('real service state fits desktop and mobile', async ({ page }, info) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('switch', { name: '启用检测服务' })).not.toBeChecked();
  await expect(page.locator('#push-state')).toHaveText('未配置');
  await expect(page.locator('#runtime-badge')).toHaveText('本地预览');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const overflowing = await page.locator('button:visible, input:visible, select:visible').evaluateAll((elements) =>
    elements.filter((node) => node.scrollWidth > node.clientWidth + 3).map((node) => node.getAttribute('aria-label') || node.textContent));
  expect(overflowing).toEqual([]);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('console.png'), fullPage: true });
});

test('intermediate and narrow viewports have no horizontal overflow', async ({ page }, info) => {
  const widths = info.project.name === 'desktop' ? [768, 1024] : [360, 430];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const clipped = await page.locator('button:visible, input:visible, select:visible').evaluateAll((elements) =>
      elements.filter((node) => node.scrollWidth > node.clientWidth + 3).map((node) => node.getAttribute('aria-label') || node.textContent));
    expect(clipped).toEqual([]);
  }
});

test('previews content from the actual public source', async ({ page }, info) => {
  await page.getByRole('button', { name: '预览 示例星主', exact: true }).click();
  await expect(page.locator('#preview-dialog')).toBeVisible();
  await expect(page.locator('#preview-content .topic').first()).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#preview-content .notice')).toContainText('公开预览');
  expect(await page.locator('.topic-text').first().textContent()).toBeTruthy();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('preview.png'), fullPage: true });
  await page.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect(page.locator('#preview-dialog')).not.toBeVisible();
});

test('adds, pauses, edits and deletes a second watch without external collection', async ({ page }) => {
  await page.getByRole('button', { name: '新增监听', exact: true }).click();
  await page.getByLabel('星球链接或 ID', { exact: true }).fill('111222333');
  await page.getByLabel('星球名称', { exact: true }).fill('第二个观察星球');
  await page.getByLabel('作者名称', { exact: true }).fill('第二位星主');
  await page.getByLabel('作者 ID', { exact: true }).fill('999888777');
  await page.getByLabel('读取来源', { exact: true }).selectOption('official');
  await expect(page.locator('#source-notice')).toContainText('官方授权');
  await page.getByRole('button', { name: '保存监听', exact: true }).click();
  await expect(page.locator('#watch-dialog')).not.toBeVisible();
  await expect(page.getByRole('switch', { name: '监听 第二位星主' })).toBeChecked();
  await page.getByRole('switch', { name: '监听 第二位星主' }).uncheck();
  await expect(page.getByRole('switch', { name: '监听 第二位星主' })).not.toBeChecked();
  await page.getByRole('button', { name: '编辑 第二位星主', exact: true }).click();
  await page.getByLabel('作者名称', { exact: true }).fill('第二位作者');
  await page.getByRole('button', { name: '保存监听', exact: true }).click();
  await expect(page.getByRole('button', { name: '删除 第二位作者', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '删除 第二位作者', exact: true }).click();
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  expect((await config(page)).watches).toHaveLength(1);
});

test('independent phone and desktop sessions share watch changes and reject stale edits', async ({ page, browser }, info) => {
  const otherContext = await browser.newContext({ viewport: info.project.name === 'desktop'
    ? { width: 390, height: 844 } : { width: 1440, height: 960 } });
  try {
    const other = await otherContext.newPage();
    await other.goto('/');
    await expect(other.getByRole('heading', { name: '监听列表', exact: true })).toBeVisible();
    const before = await config(page);
    await other.getByRole('button', { name: '新增监听', exact: true }).click();
    await other.getByLabel('星球链接或 ID', { exact: true }).fill('123123123');
    await other.getByLabel('星球名称', { exact: true }).fill('同步测试星球');
    await other.getByLabel('作者名称', { exact: true }).fill('同步测试作者');
    await other.getByLabel('作者 ID', { exact: true }).fill('456456456');
    await other.getByRole('button', { name: '保存监听', exact: true }).click();
    await expect(other.locator('#watch-dialog')).not.toBeVisible();
    await page.getByRole('button', { name: '刷新状态', exact: true }).click();
    await expect(page.getByRole('button', { name: '编辑 同步测试作者', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '编辑 同步测试作者', exact: true }).click();
    await page.getByLabel('星球名称', { exact: true }).fill('过期编辑');
    await other.getByRole('switch', { name: '监听 同步测试作者', exact: true }).uncheck();
    await expect.poll(async () => (await config(other)).watches.find((watch) => watch.authorId === '456456456')?.enabled).toBe(false);
    await page.getByRole('button', { name: '保存监听', exact: true }).click();
    await expect(page.locator('#watch-form-error')).toContainText('其他窗口更新');
    const saved = await config(page);
    const shared = saved.watches.find((watch) => watch.authorId === '456456456');
    expect(shared.groupName).toBe('同步测试星球'); expect(shared.enabled).toBe(false);
    expect(saved.enabled).toBe(before.enabled); expect(saved.dailyBudget).toBe(before.dailyBudget);
    await page.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await other.getByRole('button', { name: '删除 同步测试作者', exact: true }).click();
    await other.locator('#confirm-submit').click();
    await expect(other.locator('#confirm-dialog')).not.toBeVisible();
    await page.getByRole('button', { name: '刷新状态', exact: true }).click();
    await expect(page.getByRole('button', { name: '编辑 同步测试作者', exact: true })).toHaveCount(0);
    expect((await config(page)).watches).toHaveLength(1);
  } finally { await otherContext.close(); }
});

test('source changes preserve identity and explain access requirements', async ({ page }) => {
  const before = (await config(page)).watches[0];
  await page.getByRole('button', { name: '编辑 示例星主', exact: true }).click();
  await page.getByLabel('读取来源', { exact: true }).selectOption('official');
  await expect(page.locator('#source-notice')).toContainText('成员权限');
  await expect(page.locator('#source-notice')).toContainText('去重');
  await page.getByRole('button', { name: '保存监听', exact: true }).click();
  await expect(page.locator('#watch-dialog')).not.toBeVisible();
  const after = (await config(page)).watches[0];
  expect(after.identity).toBe(before.identity); expect(after.source).toBe('official');
});

test('discovers the real owner and rejects a duplicate watch', async ({ page }) => {
  await page.getByRole('button', { name: '新增监听', exact: true }).click();
  await page.getByLabel('星球链接或 ID', { exact: true }).fill('https://www.zsxq.com/group/123456789012');
  await page.getByRole('button', { name: '读取星主', exact: true }).click();
  await expect(page.getByLabel('作者名称', { exact: true })).toHaveValue('示例星主', { timeout: 30000 });
  await expect(page.getByLabel('作者 ID', { exact: true })).toHaveValue('987654321098');
  await page.getByRole('button', { name: '保存监听', exact: true }).click();
  await expect(page.locator('#watch-form-error')).toContainText('已在监听列表中');
  expect((await config(page)).watches).toHaveLength(1);
});

test('a stale editor reports a conflict and keeps the newer configuration', async ({ page }) => {
  await page.getByRole('button', { name: '编辑 示例星主', exact: true }).click();
  await page.getByLabel('星球名称', { exact: true }).fill('未保存的名称');
  await update(page, { dailyBudget: 181 });
  await page.getByRole('button', { name: '刷新状态', exact: true }).evaluate((button) => button.click());
  await expect(page.locator('#budget-total')).toHaveText('181');
  await page.getByRole('button', { name: '保存监听', exact: true }).click();
  await expect(page.locator('#watch-form-error')).toContainText('其他窗口更新');
  const saved = await config(page);
  expect(saved.dailyBudget).toBe(181); expect(saved.watches[0].groupName).toBe(seed[0].groupName);
});

test('exports and imports configuration without credentials', async ({ page }, info) => {
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出配置', exact: true }).click();
  const file = await download; const path = info.outputPath('configuration.json'); await file.saveAs(path);
  const text = await readFile(path, 'utf8'); const data = JSON.parse(text);
  expect(data.watches).toHaveLength(1); expect(data.pushChannel).toBe('wechat');
  expect(text).not.toContain(token); expect(text).not.toContain('PUSHPLUS_TOKEN');
  await page.locator('#import-file').setInputFiles(path);
  await expect(page.locator('#confirm-message')).toContainText('1 条监听');
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  expect((await config(page)).enabled).toBe(false);
  await page.getByRole('button', { name: '导入配置', exact: true }).click();
  await page.locator('#import-file').setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.locator('#toast')).toContainText('无法读取配置');
});

test('chat selection survives refresh, saves and reloads without sending or changing watch identity', async ({ page }, info) => {
  const before = await config(page);
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  await expect(page.locator('#current-push-channel')).toHaveText('公众号通知');
  await page.getByLabel('微信接收方式', { exact: true }).selectOption('clawbot');
  await expect(page.locator('#channel-notice')).toContainText('10 条');
  await expect(page.locator('#channel-notice')).toContainText('24 小时');
  await expect(page.getByRole('link', { name: '官方说明', exact: true })).toHaveAttribute('href', 'https://www.pushplus.plus/doc/channel/clawbot.html');
  await page.getByRole('button', { name: '刷新状态', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('状态已刷新');
  await expect(page.locator('#push-channel')).toHaveValue('clawbot');
  expect((await config(page)).pushChannel).toBe('wechat');
  await page.locator('#channel-save').click();
  await expect(page.locator('#current-push-channel')).toHaveText('微信聊天 · ClawBot');
  const after = await config(page);
  expect(after.watches).toEqual(before.watches); expect(after.enabled).toBe(false);
  await page.reload();
  await expect(page.locator('#push-channel')).toHaveValue('clawbot');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const clipped = await page.locator('#channel-form select, #channel-form button').evaluateAll((elements) =>
    elements.filter((node) => node.scrollWidth > node.clientWidth + 3).map((node) => node.textContent));
  expect(clipped).toEqual([]);
  await page.screenshot({ path: info.outputPath('wechat-chat-settings.png'), fullPage: true });
  await page.locator('#view-settings').getByRole('button', { name: '测试推送', exact: true }).click();
  await expect(page.locator('#confirm-message')).toContainText('微信 ClawBot 对话');
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-error')).toContainText('尚未配置 pushplus');
  const status = await page.evaluate(async () => (await fetch('/admin/status')).json());
  expect(status.push.requestsInLast24h).toBe(0);
});

test('legacy backup import preserves the chat channel while a current backup can change it', async ({ page }) => {
  await update(page, { pushChannel: 'clawbot' }); await page.reload();
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  const legacy = { version: 1, dailyBudget: 170, watches: seed };
  await page.locator('#import-file').setInputFiles({ name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)) });
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  expect((await config(page)).pushChannel).toBe('clawbot');
  await expect(page.locator('#push-channel')).toHaveValue('clawbot');
  await page.locator('#import-file').setInputFiles({ name: 'current.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...legacy, pushChannel: 'wechat' })) });
  await expect(page.locator('#confirm-message')).toContainText('接收方式将改为公众号通知');
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  await expect(page.locator('#current-push-channel')).toHaveText('公众号通知');
  await expect(page.locator('#channel-notice')).not.toBeVisible();
});

test('session login works without persisting a secret in browser storage', async ({ page }) => {
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.locator('#login')).toBeVisible();
  await page.getByLabel('管理密钥', { exact: true }).fill('incorrect-token');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('#login-error')).toContainText('密钥不正确');
  await page.getByLabel('管理密钥', { exact: true }).fill(token);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('heading', { name: '监听列表', exact: true })).toBeVisible();
  const cookies = await page.context().cookies(); expect(cookies.find((cookie) => cookie.name === 'zsxq_console').httpOnly).toBe(true);
  expect(await page.evaluate(() => Object.values(localStorage).concat(Object.values(sessionStorage)).join(''))).not.toContain(token);
  await expect(page.locator('#admin-token')).toHaveValue('');
});

test('missing push credentials produce a concrete error without a message send', async ({ page }) => {
  await page.getByRole('button', { name: '投递记录', exact: true }).click();
  await page.locator('#view-deliveries').getByRole('button', { name: '测试推送', exact: true }).click();
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-error')).toContainText('尚未配置 pushplus');
  const status = await page.evaluate(async () => (await fetch('/admin/status')).json());
  expect(status.credentials.pushplus).toBe(false); expect(status.push.requestsInLast24h).toBe(0);
});

test('push credentials can be saved, updated and removed without exposing them', async ({ page }, info) => {
  const pushToken = '0123456789abcdef0123456789abcdef';
  const nextToken = 'fedcba9876543210fedcba9876543210';
  await page.locator('.status-strip').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await expect(page.locator('#pushplus-dialog')).toBeVisible();
  await expect(page.locator('#pushplus-environment')).toContainText('只保存在这台电脑');
  await expect(page.getByLabel('pushplus token', { exact: true })).toHaveAttribute('type', 'password');
  await page.getByLabel('pushplus token', { exact: true }).fill('contains spaces in a token');
  await page.getByRole('button', { name: '保存凭证', exact: true }).click();
  await expect(page.locator('#pushplus-form-error')).toContainText('不能包含空格');
  await page.getByLabel('pushplus token', { exact: true }).fill(pushToken);
  const response = page.waitForResponse((result) => result.url().endsWith('/admin/credentials/pushplus') && result.request().method() === 'PUT');
  await page.getByRole('button', { name: '保存凭证', exact: true }).click();
  expect(await (await response).text()).not.toContain(pushToken);
  await expect(page.locator('#pushplus-dialog')).not.toBeVisible();
  await expect(page.locator('#push-state')).toHaveText('已配置');
  await expect(page.getByRole('switch', { name: '启用检测服务' })).not.toBeChecked();
  await page.reload();
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  await expect(page.locator('#credential-pushplus')).toContainText('加密保存');
  await page.locator('#view-settings').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await expect(page.getByLabel('pushplus token', { exact: true })).toHaveValue('');
  await expect(page.locator('#pushplus-current')).toContainText('不回显');
  await page.screenshot({ path: info.outputPath('pushplus-settings.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('pushplus token', { exact: true }).fill(nextToken);
  await page.getByRole('button', { name: '保存凭证', exact: true }).click();
  await expect(page.locator('#pushplus-dialog')).not.toBeVisible();
  const status = await page.evaluate(async () => (await fetch('/admin/status')).text());
  expect(status).not.toContain(pushToken); expect(status).not.toContain(nextToken);
  expect(await page.evaluate(() => Object.values(localStorage).concat(Object.values(sessionStorage)).join(''))).not.toContain(nextToken);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出配置', exact: true }).click();
  const file = await download; const path = info.outputPath('without-push-credential.json'); await file.saveAs(path);
  const backup = await readFile(path, 'utf8'); expect(backup).not.toContain(pushToken); expect(backup).not.toContain(nextToken);
  await page.locator('#view-settings').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await page.getByRole('button', { name: '移除凭证', exact: true }).click();
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  await expect(page.locator('#push-state')).toHaveText('未配置');
  await page.reload();
  await expect(page.locator('#push-state')).toHaveText('未配置');
});

test('credential editing detects conflicts and clears cancelled or logged-out values', async ({ page }) => {
  await page.locator('.status-strip').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await page.getByLabel('pushplus token', { exact: true }).fill('0123456789abcdef0123456789abcdef');
  await page.evaluate(async () => {
    const current = await (await fetch('/admin/credentials/pushplus')).json();
    await fetch('/admin/credentials/pushplus', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: current.revision, token: 'fedcba9876543210fedcba9876543210' }) });
  });
  await page.getByRole('button', { name: '保存凭证', exact: true }).click();
  await expect(page.locator('#pushplus-form-error')).toContainText('其他窗口更新');
  await expect(page.getByLabel('pushplus token', { exact: true })).toHaveValue('');
  await page.getByLabel('pushplus token', { exact: true }).fill('0123456789abcdef0123456789abcdef');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pushplus-token')).toHaveValue('');
  await page.locator('.status-strip').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await page.getByLabel('pushplus token', { exact: true }).fill('0123456789abcdef0123456789abcdef');
  await page.getByRole('button', { name: '退出登录', exact: true }).evaluate((button) => button.click());
  await expect(page.locator('#login')).toBeVisible();
  await expect(page.locator('#pushplus-token')).toHaveValue('');
});

test('verification server blocks actual push delivery after a dummy credential is saved', async ({ page }) => {
  await page.locator('.status-strip').getByRole('button', { name: '配置微信推送', exact: true }).click();
  await page.getByLabel('pushplus token', { exact: true }).fill('0123456789abcdef0123456789abcdef');
  await page.getByRole('button', { name: '保存凭证', exact: true }).click();
  await expect(page.locator('#pushplus-dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  await page.locator('#view-settings').getByRole('button', { name: '测试推送', exact: true }).click();
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-error')).toContainText('测试环境已禁用实际发送');
  const status = await page.evaluate(async () => (await fetch('/admin/status')).json());
  expect(status.credentials.pushplus).toBe(true); expect(status.push.requestsInLast24h).toBe(0);
});

test('a rejected test shows its actual reason and survives refresh without calling pushplus', async ({ page }, info) => {
  const job = { id: 'test:rejected-fixture', kind: 'test', status: 'queued', attempts: 1, createdAt: Date.now(),
    code: 'PUSHPLUS_999', providerMessage: '消息时间戳已过期' };
  await page.route('**/admin/test-push', (route) => route.fulfill({ json: job }));
  await page.route('**/admin/status', async (route) => {
    const response = await route.fetch(); const status = await response.json();
    status.push.recent = [job]; status.push.pending = 1;
    await route.fulfill({ response, json: status });
  });
  await page.getByRole('button', { name: '运行设置', exact: true }).click();
  await page.locator('#view-settings').getByRole('button', { name: '测试推送', exact: true }).click();
  await page.locator('#confirm-submit').click();
  await expect(page.locator('#confirm-dialog')).not.toBeVisible();
  await expect(page.locator('#push-feedback')).toContainText('pushplus 拒绝');
  await expect(page.locator('#push-feedback')).toContainText('消息时间戳已过期');
  await expect(page.locator('#push-feedback')).not.toContainText('等待发送额度');
  await page.reload();
  await expect(page.locator('#push-feedback')).toContainText('消息时间戳已过期');
  await page.getByRole('button', { name: '投递记录', exact: true }).click();
  await expect(page.locator('#delivery-rows')).toContainText('等待重试');
  await expect(page.locator('#delivery-rows')).toContainText('消息时间戳已过期');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('rejected-push.png'), fullPage: true });
});

test('manual detection reaches the actual collector and preserves baseline', async ({ page }) => {
  await page.getByRole('switch', { name: '启用检测服务' }).check();
  await expect(page.locator('#service-state')).toHaveText('已启用');
  await page.getByRole('button', { name: '检查一次', exact: true }).click();
  await expect(page.locator('[data-watch-row=example-author] .check-meta')).toContainText('可见', { timeout: 30000 });
  const status = await page.evaluate(async () => (await fetch('/admin/status')).json());
  expect(status.watches[0].activeSource).toBe('public'); expect(status.watches[0].lastSeenCount).toBeGreaterThan(0);
  expect(status.push.requestsInLast24h).toBe(0);
  await page.getByRole('switch', { name: '启用检测服务' }).uncheck();
  await expect(page.locator('#service-state')).toHaveText('已暂停');
});
