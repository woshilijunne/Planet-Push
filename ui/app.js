import { createElement, Radio, ListFilter, Send, Settings, RefreshCw, LogOut, Plus, Search,
  Save, Download, Upload, Eye, Pencil, Trash2, Play, X, Inbox, LogIn } from 'lucide';
import { deliveryFeedback } from './delivery.js';

const icons = { Radio, ListFilter, Send, Settings, RefreshCw, LogOut, Plus, Search, Save, Download, Upload, Eye, Pencil, Trash2, Play, X, Inbox, LogIn };
const $ = (selector) => document.querySelector(selector);
const state = { config: null, status: null, view: 'watches', editing: null, editorRevision: null, preview: null, saving: false, refreshing: false, authenticated: false, credentialRevision: null, credentialSaving: false, testResult: null, channelDirty: false };
let confirmation;
let toastTimer;
let previewSequence = 0;

const errors = {
  UNAUTHORIZED: '登录已失效或管理密钥不正确，请重新登录。',
  ADMIN_TOKEN_NOT_CONFIGURED: '尚未配置管理密钥，请先完成服务端部署配置。',
  CONFIG_CONFLICT: '配置已在其他窗口更新，已刷新最新版本，请重新操作；编辑中的内容请关闭后重新打开核对。',
  INVALID_WATCH_LIST: '监听列表格式不正确，最多可添加 10 条。',
  INVALID_WATCH: '请检查作者名称、读取来源和监听选项。',
  INVALID_OR_DUPLICATE_WATCH_ID: '监听编号无效或重复，请检查导入配置。',
  DUPLICATE_WATCH_IDENTITY: '这个星球与作者的组合已在监听列表中。',
  UNSUPPORTED_WATCH_FIELD: '配置包含不支持的字段，请勿导入含密钥的文件。',
  INVALID_ID: '请填写正确的星球或作者 ID。',
  INVALID_CONFIGURATION: '配置格式不正确，发送预算需为 1 至 2000 的整数。',
  INVALID_PUSH_CHANNEL: '请选择公众号通知、微信聊天或 QQ 机器人。',
  PUBLIC_OWNER_UNVERIFIED: '公开页面无法确认这位作者是星主，请检查作者名称和 ID。',
  PUBLIC_PAGE_FORMAT_CHANGED: '公开页面暂时无法解析，可能未公开或页面结构已变化。',
  PUBLIC_FETCH_FAILED: '暂时无法连接知识星球，请稍后重试。',
  PUBLIC_FETCH_TIMEOUT: '知识星球连接超时，服务会退避后重试。',
  PUBLIC_HTTP_404: '未找到公开星球页面，请检查星球 ID。',
  PUBLIC_HTTP_429: '知识星球请求过于频繁，稍后会按退避时间重试。',
  OFFICIAL_MCP_URL_REQUIRED: '尚未配置知识星球官方授权凭据。',
  OFFICIAL_PERMISSION_OR_API_ERROR: '官方接口拒绝访问，请检查成员权限和星球的接口授权。',
  OFFICIAL_REQUEST_FAILED: '官方接口暂时连接失败，请检查授权配置与网络。',
  OFFICIAL_RESPONSE_FORMAT_CHANGED: '官方接口返回格式与适配器不一致，需要检查。',
  OFFICIAL_HTTP_429: '官方接口请求受限，稍后会按退避时间重试。',
  PUSHPLUS_TOKEN_REQUIRED: '尚未配置 pushplus 推送凭据，当前无法发送消息。',
  INVALID_PUSHPLUS_TOKEN: 'token 需为 16 至 256 个可见英文字符，不能包含空格或换行。',
  CREDENTIALS_KEY_REQUIRED: '服务端尚未配置凭证加密密钥，请先完成部署配置。',
  CREDENTIALS_DECRYPT_FAILED: '已保存的凭证暂时无法解密，请检查服务端加密密钥或重新保存 token。',
  CREDENTIAL_CONFLICT: '凭证已在其他窗口更新，请关闭配置框后重新打开。',
  INVALID_CREDENTIAL_REQUEST: '凭证请求格式不正确，请刷新页面后重试。',
  TEST_PUSH_DISABLED: '测试环境已禁用实际发送，凭证配置功能可以正常验证。',
  PUSH_QUEUE_FULL: '推送队列已满，请检查推送凭据和预算。',
  NETWORK_ERROR: '连接失败，请检查服务是否运行，然后刷新重试。',
  WATCH_NOT_FOUND: '这条监听已被删除或更名，请刷新列表。',
};

function errorText(error) { return errors[error.code] || `操作未完成（${error.code || 'UNKNOWN_ERROR'}），请稍后重试。`; }
function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function icon(name) { return createElement(icons[name] || Radio, { width: 18, height: 18, 'aria-hidden': 'true' }); }
function hydrateIcons(root = document) {
  root.querySelectorAll('i[data-icon]').forEach((node) => node.replaceWith(icon(node.dataset.icon)));
}
function badge(text, type = 'neutral') { return element('span', 'badge ' + type, text); }
function command(name, label, action, watchId, danger = false) {
  const button = element('button', 'icon-button' + (danger ? ' danger' : ''));
  button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
  button.dataset.action = action;
  if (watchId) button.dataset.watch = watchId;
  button.append(icon(name));
  return button;
}
function toast(message, failed = false) {
  clearTimeout(toastTimer);
  $('#toast').className = 'toast' + (failed ? ' error' : '');
  $('#toast').textContent = message; $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 5000);
}
function closeDialogs() { document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close()); }
function showLogin(message = '') {
  state.authenticated = false; closeDialogs();
  state.testResult = null; state.channelDirty = false;
  $('#pushplus-token').value = '';
  $('#application').hidden = true; $('#startup').hidden = true; $('#login').hidden = false;
  $('#preview-content').replaceChildren();
  $('#login-error').textContent = message;
}

async function api(path, { method = 'GET', data, timeout = 25000 } = {}) {
  let response;
  try {
    response = await fetch(path, { method, credentials: 'same-origin',
      headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(timeout),
    });
  } catch { throw { code: 'NETWORK_ERROR' }; }
  let result;
  try { result = await response.json(); } catch { throw { code: 'NETWORK_ERROR' }; }
  if (!response.ok) {
    if (response.status === 401 && state.authenticated) showLogin(errors.UNAUTHORIZED);
    throw result;
  }
  return result;
}

function timeLabel(value, full = false) {
  if (!value) return '尚未检测';
  const date = new Date(value);
  return date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: full ? '2-digit' : undefined,
    day: full ? '2-digit' : undefined, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
function sourceLabel(source) { return source === 'official' ? '授权读取' : '公开预览'; }
function channelLabel(channel) { return channel === 'clawbot' ? '微信聊天 · ClawBot' : channel === 'qq' ? 'QQ 机器人' : '公众号通知'; }
function watchState(watch, meta) {
  if (!watch.enabled) return ['已暂停', 'neutral'];
  if (!state.config.enabled) return ['待服务开启', 'neutral'];
  if (meta?.lastError) return ['检测异常', 'danger'];
  if (!meta?.lastSuccessAt) return ['等待首次检测', 'warning'];
  if (Date.now() - meta.lastSuccessAt > 300000) return ['等待检测', 'warning'];
  return ['正常', 'success'];
}

function renderWatches() {
  if (!state.config) return;
  const query = $('#watch-search').value.trim().toLowerCase();
  const source = $('#source-filter').value;
  const watches = state.config.watches.filter((watch) => (source === 'all' || source === watch.source) &&
    [watch.authorName, watch.groupName, watch.groupId, watch.authorId].some((value) => (value || '').toLowerCase().includes(query)));
  const rows = document.createDocumentFragment();
  for (const watch of watches) {
    const meta = state.status.watches.find((item) => item.identity === watch.identity);
    const row = element('tr'); row.dataset.watchRow = watch.id;
    const ownerCell = element('td');
    const owner = element('div', 'watch-owner');
    const description = element('div');
    description.append(element('strong', '', watch.authorName), element('div', 'muted', watch.groupName || meta?.groupName || `星球 ${watch.groupId}`));
    owner.append(element('span', 'avatar', [...watch.authorName][0]), description); ownerCell.append(owner);
    const sourceCell = element('td'); sourceCell.append(badge(sourceLabel(watch.source), watch.source));
    const checkCell = element('td'); const [label, type] = watchState(watch, meta);
    const check = badge(label, type);
    if (meta?.lastError) check.title = errorText({ code: meta.lastError }) + ' [' + meta.lastError + ']';
    checkCell.append(check);
    const timeCell = element('td', '', timeLabel(meta?.lastSuccessAt));
    if (meta?.lastSuccessAt) timeCell.append(element('div', 'check-meta', `可见 ${meta.lastSeenCount ?? 0} 条`));
    const toggleCell = element('td'); const toggle = element('label', 'switch');
    const input = element('input'); input.type = 'checkbox'; input.checked = watch.enabled;
    input.setAttribute('role', 'switch'); input.setAttribute('aria-label', '监听 ' + watch.authorName);
    input.dataset.toggle = watch.id; input.disabled = state.saving;
    toggle.append(input, element('span', 'switch-track')); toggleCell.append(toggle);
    const actionsCell = element('td'); const actions = element('div', 'row-actions');
    const run = command('Play', '检查一次', 'run-watch', watch.id); run.disabled = !state.config.enabled || !watch.enabled;
    actions.append(command('Eye', '预览 ' + watch.authorName, 'preview', watch.id), run,
      command('Pencil', '编辑 ' + watch.authorName, 'edit', watch.id), command('Trash2', '删除 ' + watch.authorName, 'delete', watch.id, true));
    actionsCell.append(actions); row.append(ownerCell, sourceCell, checkCell, timeCell, toggleCell, actionsCell); rows.append(row);
  }
  $('#watch-rows').replaceChildren(rows);
  $('#list-count').textContent = `${watches.length} 条监听`;
  $('#watch-count').textContent = state.config.watches.length;
  $('#empty-watches').hidden = watches.length > 0;
  $('#empty-message').textContent = state.config.watches.length ? '调整搜索条件查看其他监听。' : '添加需要关注的作者。';
}

function renderDeliveries() {
  const labels = { queued: ['待发送', 'neutral'], sending: ['发送中', 'warning'], accepted: ['已受理', 'official'],
    delivered: ['已送达', 'success'], uncertain: ['结果不明', 'warning'], failed: ['发送失败', 'danger'] };
  const rows = document.createDocumentFragment();
  for (const job of state.status.push.recent) {
    const row = element('tr');
    const watch = state.config.watches.find((item) => item.identity === job.identity || item.id === job.watchId);
    const title = job.kind === 'test' ? '推送通道测试' : (watch?.authorName || '已移除的监听');
    const titleCell = element('td'); titleCell.append(element('strong', '', title));
    titleCell.append(element('div', 'muted', job.kind === 'full' ? '授权正文补充' : job.kind === 'test' ? '测试消息' : `新帖 ${job.topicId}`));
    titleCell.append(element('div', 'muted', job.attempts ? channelLabel(job.channel) : '发送时使用当前接收方式'));
    const statusCell = element('td'); const [label, type] = job.status === 'queued' && job.code ? ['等待重试', 'danger'] : labels[job.status] || [job.status, 'neutral'];
    statusCell.append(badge(label, type));
    if (job.code) {
      const message = element('div', 'muted', job.code);
      message.title = job.providerMessage || deliveryFeedback(job)?.text || errorText({ code: job.code });
      statusCell.append(message);
    }
    if (job.providerMessage) statusCell.append(element('div', 'muted', job.providerMessage));
    row.append(titleCell, statusCell, element('td', '', String(job.attempts)), element('td', '', timeLabel(job.createdAt, true)));
    rows.append(row);
  }
  $('#delivery-rows').replaceChildren(rows);
  $('#empty-deliveries').hidden = state.status.push.recent.length > 0;
}

function renderPushFeedback() {
  const recent = state.status.push.recent;
  const job = recent.find((item) => item.id === state.testResult?.id) || state.testResult || recent.find((item) => item.kind === 'test');
  const feedback = deliveryFeedback(job);
  for (const selector of ['#push-feedback', '#delivery-feedback']) {
    const notice = $(selector); notice.hidden = !feedback;
    notice.textContent = feedback?.text || ''; notice.className = 'notice ' + (feedback?.type || 'neutral');
  }
}

function render() {
  const status = state.status;
  $('#runtime-badge').textContent = status.runtime === 'local' ? '本地预览' : '云端运行';
  $('#runtime-badge').className = 'badge ' + (status.runtime === 'local' ? 'neutral' : 'success');
  $('#service-toggle').checked = state.config.enabled; $('#service-toggle').disabled = state.saving;
  $('#service-state').textContent = state.config.enabled ? '已启用' : '已暂停';
  $('#push-state').replaceChildren(badge(status.credentials.pushplus ? '已配置' : '未配置', status.credentials.pushplus ? 'success' : 'warning'));
  $('#pending-count').textContent = status.push.pending; $('#budget-used').textContent = status.push.requestsInLast24h;
  $('#budget-total').textContent = state.config.dailyBudget;
  const notices = [];
  if (status.runtime === 'local') notices.push('当前为本地预览，自动定时检测需部署到云端。');
  if (!status.credentials.pushplus) notices.push('推送凭据尚未配置，消息暂不能发送。');
  $('#setup-notice').hidden = notices.length === 0; $('#setup-notice').textContent = notices.join(' ');
  const credential = status.credentials.pushplusInfo;
  $('#credential-pushplus').textContent = credential.error ? errorText({ code: credential.error }) : status.credentials.pushplus ?
    (credential.source === 'environment' ? '已配置，来自部署设置' : '已配置，服务端加密保存') : '未配置';
  $('#credential-scope').textContent = credentialScope();
  const cloudUrl = safeUrl(status.cloudConsoleUrl);
  $('#cloud-console-link').hidden = !cloudUrl;
  if (cloudUrl) $('#cloud-console-link').href = cloudUrl + '#settings';
  $('#credential-callback').textContent = status.credentials.callback ? '已配置' : '未配置，受理后无法确认最终送达';
  $('#credential-official').textContent = status.credentials.official ? '已配置，实际权限以接口返回为准' : '未配置，当前可使用公开来源';
  $('#environment-name').textContent = status.runtime === 'local' ? '本地预览' : 'Cloudflare 托管服务';
  $('#config-revision').textContent = `v${state.config.revision}`;
  $('#current-push-channel').textContent = channelLabel(state.config.pushChannel);
  $('#sidebar-channel').textContent = channelLabel(state.config.pushChannel) + ' · pushplus';
  $('#push-state-label').textContent = state.config.pushChannel === 'qq' ? 'QQ 推送' : '微信推送';
  if (document.activeElement !== $('#push-channel') && !state.channelDirty) $('#push-channel').value = state.config.pushChannel || 'wechat';
  $('#channel-save').disabled = state.saving; updateChannelNotice();
  if (document.activeElement !== $('#daily-budget')) $('#daily-budget').value = state.config.dailyBudget;
  $('#last-refresh').textContent = '更新于 ' + timeLabel(Date.now());
  renderWatches(); renderDeliveries(); renderPushFeedback();
}

function credentialScope() {
  return state.status.runtime === 'local' ? '当前为本地环境，凭证只保存在这台电脑。云端自动监听需在云端管理页单独配置。' :
    '凭证保存在当前云端服务，供每分钟自动监听使用。保存凭证不会发送消息或开启检测。';
}

function updateChannelNotice() {
  const channel = $('#push-channel').value;
  const notice = $('#channel-notice');
  if (channel === 'clawbot') {
    notice.textContent = '需先在 pushplus 绑定微信 ClawBot 并主动发一条消息。每收到 10 条或间隔 24 小时需再主动对话；一个微信号只能绑定一个 ClawBot。正文以纯文本和链接发送。';
    $('#channel-doc-link').href = 'https://www.pushplus.plus/doc/channel/clawbot.html';
  } else if (channel === 'qq') {
    notice.textContent = '需先在 pushplus 个人中心的渠道配置中绑定 QQ 机器人，默认发送到自己的 QQ。正文以纯文本和链接发送；pushplus 非会员在 QQ 中只显示标题摘要，不显示正文。请确认手机 QQ 通知已开启。';
    $('#channel-doc-link').href = 'https://www.pushplus.plus/doc/channel/qq.html';
  }
  notice.hidden = channel === 'wechat'; $('#channel-links').hidden = channel === 'wechat';
}

async function openPushplus() {
  $('#pushplus-form').reset(); $('#pushplus-form-error').textContent = '';
  const info = await api('/admin/credentials/pushplus');
  state.credentialRevision = info.revision;
  $('#pushplus-environment').textContent = credentialScope();
  $('#pushplus-current').textContent = info.error ? errorText({ code: info.error }) : info.configured ?
    '已有凭证，不回显原值。保存新 token 后替换。' : '当前未配置推送凭证。';
  $('#pushplus-save').disabled = !info.writable || state.credentialSaving;
  $('#pushplus-remove').hidden = !info.configured && !info.error;
  if (!info.writable) $('#pushplus-form-error').textContent = errors.CREDENTIALS_KEY_REQUIRED;
  if (state.authenticated) $('#pushplus-dialog').showModal();
}

async function savePushplus(event) {
  event.preventDefault();
  if (state.credentialSaving) return;
  const token = $('#pushplus-token').value.trim();
  if (!/^[\x21-\x7e]{16,256}$/.test(token)) { $('#pushplus-form-error').textContent = errors.INVALID_PUSHPLUS_TOKEN; return; }
  state.credentialSaving = true; $('#pushplus-save').disabled = true; $('#pushplus-remove').disabled = true;
  $('#pushplus-form-error').textContent = '';
  try {
    await api('/admin/credentials/pushplus', { method: 'PUT', data: { token, revision: state.credentialRevision } });
    $('#pushplus-dialog').close();
    await refresh(true); toast('推送凭证已保存，可单独发送测试消息');
  } catch (error) { $('#pushplus-form-error').textContent = errorText(error); }
  finally {
    $('#pushplus-token').value = ''; state.credentialSaving = false;
    $('#pushplus-save').disabled = false; $('#pushplus-remove').disabled = false;
  }
}

async function refresh(silent = false) {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const next = await api('/admin/status', { timeout: 60000 });
    if (state.config && next.configuration.revision < state.config.revision) return;
    state.status = next; state.config = next.configuration;
    $('#connection-error').hidden = true; render();
  } catch (error) {
    if (state.authenticated) { $('#connection-error').textContent = errorText(error); $('#connection-error').hidden = false; }
    if (!silent) throw error;
  } finally { state.refreshing = false; }
}

async function commit(changes) {
  if (state.saving) throw { code: 'CONFIG_BUSY' };
  state.saving = true;
  $('#service-toggle').disabled = true;
  try {
    const next = await api('/admin/config', { method: 'PUT', data: { ...state.config, ...changes } });
    state.config = next;
    await refresh(true);
    return next;
  } catch (error) {
    if (error.code === 'CONFIG_CONFLICT') await refresh(true);
    throw error;
  } finally { state.saving = false; render(); }
}

function switchView(view) {
  if (!['watches', 'deliveries', 'settings'].includes(view)) view = 'watches';
  state.view = view;
  for (const item of ['watches', 'deliveries', 'settings']) $('#view-' + item).hidden = item !== view;
  document.querySelectorAll('[data-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  $('#page-title').textContent = { watches: '监听列表', deliveries: '投递记录', settings: '运行设置' }[view];
  $('.add-watch').hidden = view !== 'watches';
  history.replaceState(null, '', '#' + view);
}

function groupId(value) {
  if (/^[0-9]{1,30}$/.test(value.trim())) return value.trim();
  try {
    const url = new URL(value);
    if (!['www.zsxq.com', 'wx.zsxq.com', 'zsxq.com'].includes(url.hostname)) throw new Error();
    const match = url.pathname.match(/^[/]group[/]([0-9]{1,30})[/]?$/);
    if (match) return match[1];
  } catch {}
  throw { code: 'INVALID_ID' };
}

function updateSourceNotice() {
  const official = $('#watch-source').value === 'official';
  $('#supplement-row').hidden = !official;
  let message = official ? '需具有星球成员权限及官方接口授权。切换后先对新来源建立基线，已见帖子继续去重。' : '仅读取公开可见内容，长帖可能截断。公开来源目前仅支持已验证的星主。';
  if (official && !state.status.credentials.official) message += ' 当前尚未配置官方授权凭据。';
  $('#source-notice').textContent = message;
}

function openEditor(id) {
  if (!id && state.config.watches.length >= 10) { toast('最多支持 10 条监听，请先移除不再使用的规则。', true); return; }
  const watch = state.config.watches.find((item) => item.id === id);
  state.editing = watch || null;
  state.editorRevision = state.config.revision;
  $('#watch-form').reset();
  $('#watch-dialog-title').textContent = watch ? '编辑监听' : '新增监听';
  $('#watch-group').value = watch?.groupId || ''; $('#watch-group-name').value = watch?.groupName || '';
  $('#watch-author-name').value = watch?.authorName || ''; $('#watch-author-id').value = watch?.authorId || '';
  $('#watch-source').value = watch?.source || 'public'; $('#watch-enabled').checked = watch?.enabled !== false;
  $('#watch-supplement').checked = watch?.supplementOnUpgrade || false;
  $('#watch-form button[type=submit]').disabled = false;
  $('#watch-form-error').textContent = ''; updateSourceNotice(); $('#watch-dialog').showModal();
}

function confirmAction(title, message, action, label = '确认', danger = false) {
  confirmation = action; $('#confirm-title').textContent = title; $('#confirm-message').textContent = message;
  $('#confirm-error').textContent = ''; $('#confirm-submit').textContent = label;
  $('#confirm-submit').className = danger ? 'danger-action' : 'primary'; $('#confirm-dialog').showModal();
}

async function saveWatch(event) {
  event.preventDefault();
  const button = $('#watch-form button[type=submit]');
  const watch = { id: state.editing?.id || 'watch-' + crypto.randomUUID().slice(0, 8),
    groupId: groupId($('#watch-group').value), groupName: $('#watch-group-name').value.trim(),
    authorId: $('#watch-author-id').value.trim(), authorName: $('#watch-author-name').value.trim(),
    source: $('#watch-source').value, enabled: $('#watch-enabled').checked,
    supplementOnUpgrade: $('#watch-source').value === 'official' && $('#watch-supplement').checked };
  const save = async () => {
    button.disabled = true; $('#watch-form-error').textContent = '';
    let conflict = false;
    try {
      const watches = state.config.watches.filter((item) => item.id !== watch.id);
      const index = state.editing ? state.config.watches.findIndex((item) => item.id === watch.id) : watches.length;
      watches.splice(Math.max(0, index), 0, watch);
      await commit({ watches, revision: state.editorRevision }); $('#watch-dialog').close(); toast('监听已保存');
    } catch (error) { conflict = error.code === 'CONFIG_CONFLICT'; $('#watch-form-error').textContent = errorText(error); }
    finally { button.disabled = conflict; }
  };
  if (state.editing && (state.editing.groupId !== watch.groupId || state.editing.authorId !== watch.authorId)) {
    confirmAction('更改监听对象', '星球或作者已改变，新对象将建立新的去重基线，原对象记录继续保留。', save, '保存更改');
  } else await save();
}

function safeUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; }
}
function originalLink(value, label) {
  const link = element('a', '', label); link.href = safeUrl(value); link.target = '_blank'; link.rel = 'noopener noreferrer'; return link;
}
async function openPreview(id = state.preview) {
  const watch = state.config.watches.find((item) => item.id === id);
  if (!watch) throw { code: 'WATCH_NOT_FOUND' };
  const sequence = ++previewSequence; state.preview = id;
  $('#preview-title').textContent = watch.authorName + '的内容'; $('#preview-group').textContent = watch.groupName || `星球 ${watch.groupId}`;
  const loading = element('div', 'loading'); loading.append(element('span', 'spinner'), document.createTextNode('正在读取内容'));
  $('#preview-content').replaceChildren(loading); if (!$('#preview-dialog').open) $('#preview-dialog').showModal();
  try {
    const snapshot = await api('/admin/preview?watch=' + encodeURIComponent(id));
    if (sequence !== previewSequence || !$('#preview-dialog').open) return;
    const fragment = document.createDocumentFragment();
    const message = watch.source === 'public' ? `公开预览，当前可见 ${snapshot.topics.length} 条；长帖可能截断，近期动态窗口有限。` : `授权列表摘要，当前返回 ${snapshot.topics.length} 条；实际推送会按权限读取帖子详情。`;
    fragment.append(element('div', 'notice ' + (watch.source === 'public' ? 'warning' : 'neutral'), message));
    if (!snapshot.topics.length) fragment.append(element('p', 'muted', '当前没有这位作者的可见帖子。'));
    for (const topic of snapshot.topics) {
      const article = element('article', 'topic'); const meta = element('div', 'topic-meta');
      meta.append(element('span', '', topic.timeLabel || '时间未提供'), originalLink(topic.url, '查看原帖')); article.append(meta);
      if (topic.title) article.append(element('h3', '', topic.title));
      article.append(element('p', 'topic-text', topic.text || '这条内容没有可读取的文字正文。'));
      if (topic.images?.length) {
        const images = element('div', 'topic-images');
        topic.images.slice(0, 9).forEach((url) => {
          if (!safeUrl(url)) return;
          const link = originalLink(url, ''); const image = element('img'); image.src = safeUrl(url); image.alt = '帖子图片';
          image.loading = 'lazy'; image.referrerPolicy = 'no-referrer'; link.append(image); images.append(link);
        }); article.append(images);
      }
      for (const file of topic.files || []) if (safeUrl(file.url)) { const link = originalLink(file.url, file.name || '附件'); link.className = 'topic-file'; article.append(link); }
      fragment.append(article);
    }
    $('#preview-content').replaceChildren(fragment);
  } catch (error) {
    if (sequence === previewSequence) $('#preview-content').replaceChildren(element('div', 'notice danger', errorText(error)));
  }
}

async function runWatch(id, button) {
  button.disabled = true;
  try {
    const result = await api('/admin/run?watch=' + encodeURIComponent(id), { method: 'POST', timeout: 90000 });
    const run = result.watches[0];
    if (run.state === 'error') throw { code: run.code };
    toast(run.state === 'baseline' ? '历史基线已建立，不发送现有帖子' : run.state === 'waiting' ? '正在等待检测间隔或退避时间' : run.state === 'paused' ? '检测服务已暂停' : `检测完成，新增 ${run.queued || 0} 条推送`);
    await refresh(true);
  } finally { button.disabled = false; }
}

const actions = {
  refresh: async () => { await refresh(); toast('状态已刷新'); },
  add: () => openEditor(),
  edit: (button) => openEditor(button.dataset.watch),
  preview: (button) => openPreview(button.dataset.watch),
  'refresh-preview': () => openPreview(),
  'run-watch': (button) => runWatch(button.dataset.watch, button),
  delete: (button) => {
    const watch = state.config.watches.find((item) => item.id === button.dataset.watch);
    confirmAction('删除监听', `删除“${watch.authorName}”的监听？该对象的去重记录保留，已排队内容将暂停。`, async () => {
      await commit({ watches: state.config.watches.filter((item) => item.id !== watch.id) }); toast('监听已删除');
    }, '删除监听', true);
  },
  discover: async (button) => {
    button.disabled = true; $('#watch-form-error').textContent = '';
    try {
      const result = await api('/admin/discover?group=' + encodeURIComponent(groupId($('#watch-group').value)));
      $('#watch-group').value = result.groupId; $('#watch-group-name').value = result.groupName;
      $('#watch-author-name').value = result.authorName; $('#watch-author-id').value = result.authorId; toast('星主信息已读取');
    } catch (error) { $('#watch-form-error').textContent = errorText(error); }
    finally { button.disabled = false; }
  },
  'configure-pushplus': () => openPushplus(),
  'remove-pushplus': () => {
    const revision = state.credentialRevision;
    $('#pushplus-dialog').close();
    confirmAction('移除推送凭证', '将停用当前环境的推送凭证。待发送消息保留，重新配置后可继续发送。', async () => {
      await api('/admin/credentials/pushplus', { method: 'DELETE', data: { revision } });
      await refresh(true); toast('当前环境的推送凭证已移除');
    }, '移除凭证', true);
  },
  'purge-tests': () => confirmAction('清理测试记录', '将删除全部测试推送的投递记录，真实监听记录保留。', async () => {
    const result = await api('/admin/purge-tests', { method: 'POST' });
    await refresh(true); toast(`已清理 ${result.removed} 条测试记录`);
  }, '清理'),
  'test-push': () => confirmAction('发送测试消息', state.config.pushChannel === 'clawbot' ?
    '将发送一条纯文本测试消息到已绑定的微信 ClawBot 对话。请先扫码绑定并主动发一条消息。' :
    state.config.pushChannel === 'qq' ?
    '将发送一条纯文本测试消息到已绑定的 QQ 机器人。请先在 pushplus 渠道配置中完成绑定。' :
    '将发送一条测试消息到当前 pushplus 账号绑定的微信公众号。', async () => {
    const result = await api('/admin/test-push', { method: 'POST', timeout: 60000 });
    state.testResult = result;
    await refresh(true);
    renderPushFeedback();
    const feedback = deliveryFeedback(result); toast(feedback.text, feedback.type === 'danger' || feedback.type === 'warning');
  }, '发送测试'),
  logout: async () => { await api('/auth/logout', { method: 'POST' }); showLogin(); },
  export: () => {
    const { watches, dailyBudget, pushChannel } = state.config;
    const blob = new Blob([JSON.stringify({ version: 1, dailyBudget, watches, pushChannel }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const link = element('a'); link.href = url;
    link.download = 'zsxq-watches-' + new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) + '.json';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  import: () => $('#import-file').click(),
};

document.addEventListener('click', async (event) => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.close) { $('#' + button.dataset.close).close(); return; }
  if (button.dataset.view) { switchView(button.dataset.view); return; }
  const action = actions[button.dataset.action];
  if (action) { try { await action(button); } catch (error) { toast(errorText(error), true); } }
});
$('#watch-search').addEventListener('input', renderWatches);
$('#source-filter').addEventListener('change', renderWatches);
$('#push-channel').addEventListener('change', () => { state.channelDirty = true; updateChannelNotice(); });
$('#channel-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await commit({ pushChannel: $('#push-channel').value });
    state.channelDirty = false; render(); toast('接收方式已保存：' + channelLabel(state.config.pushChannel));
  } catch (error) { toast(errorText(error), true); }
});
$('#watch-source').addEventListener('change', updateSourceNotice);
$('#watch-form').addEventListener('submit', (event) => saveWatch(event).catch((error) => { $('#watch-form-error').textContent = errorText(error); }));
$('#pushplus-form').addEventListener('submit', savePushplus);
$('#pushplus-dialog').addEventListener('close', () => { $('#pushplus-token').value = ''; });
window.addEventListener('pagehide', () => { $('#pushplus-token').value = ''; });
$('#service-toggle').addEventListener('change', async (event) => {
  try { await commit({ enabled: event.target.checked }); toast(state.config.enabled ? '检测服务已启用' : '检测服务已暂停'); }
  catch (error) { render(); toast(errorText(error), true); }
});
$('#watch-rows').addEventListener('change', async (event) => {
  if (!event.target.dataset.toggle) return;
  const id = event.target.dataset.toggle; const enabled = event.target.checked;
  try { await commit({ watches: state.config.watches.map((watch) => watch.id === id ? { ...watch, enabled } : watch) }); toast(enabled ? '监听已启用' : '监听已暂停'); }
  catch (error) { renderWatches(); toast(errorText(error), true); }
});
$('#budget-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try { await commit({ dailyBudget: Number($('#daily-budget').value) }); toast('发送预算已保存'); }
  catch (error) { toast(errorText(error), true); }
});
$('#confirm-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('#confirm-submit'); button.disabled = true;
  try { await confirmation(); $('#confirm-dialog').close(); }
  catch (error) { $('#confirm-error').textContent = errorText(error); }
  finally { button.disabled = false; }
});
$('#import-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  try {
    if (file.size > 120000) throw new Error();
    const input = JSON.parse(await file.text());
    if (!Array.isArray(input.watches) || input.watches.length > 10) throw new Error();
    confirmAction('导入配置', `用文件中的 ${input.watches.length} 条监听替换当前列表？${input.pushChannel ? '接收方式将改为' + channelLabel(input.pushChannel) + '。' : ''}服务开关和去重记录保留。`, async () => {
      await commit({ watches: input.watches, dailyBudget: input.dailyBudget ?? state.config.dailyBudget,
        pushChannel: input.pushChannel ?? state.config.pushChannel });
      state.channelDirty = false; render(); toast('配置已导入');
    }, '导入配置');
  } catch { toast('无法读取配置，请选择有效的 JSON 备份文件（不超过 120 KB、10 条监听）。', true); }
});
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const button = $('#login-form button'); button.disabled = true;
  try {
    await api('/auth/session', { method: 'POST', data: { token: $('#admin-token').value } });
    await enterApplication();
  } catch (error) { $('#login-error').textContent = errorText(error); }
  finally { $('#admin-token').value = ''; button.disabled = false; }
});

async function enterApplication() {
  state.authenticated = true; await refresh();
  $('#startup').hidden = true; $('#login').hidden = true; $('#application').hidden = false;
  switchView(location.hash.slice(1));
}
async function start() {
  hydrateIcons();
  try {
    const session = await api('/auth/session');
    if (session.authenticated) await enterApplication();
    else if (session.localAvailable && session.configured) { await api('/auth/local', { method: 'POST' }); await enterApplication(); }
    else showLogin(session.configured ? '' : errors.ADMIN_TOKEN_NOT_CONFIGURED);
  } catch (error) { showLogin(errorText(error)); }
}
setInterval(() => { if (state.authenticated && !document.hidden && !state.saving) refresh(true); }, 30000);
window.addEventListener('hashchange', () => switchView(location.hash.slice(1)));
start();
