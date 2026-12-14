import watches from '../config/watches.json' with { type: 'json' };

export const DEFAULTS = Object.freeze({
  GROUP_ID: '123456789012',
  AUTHOR_ID: '987654321098',
  AUTHOR_NAME: '示例星主',
  SOURCE_MODE: 'public',
});

export class MonitorError extends Error {
  constructor(code, retryAfter = 0, status = 400) {
    super(code);
    this.code = code;
    this.retryAfter = retryAfter;
    this.status = status;
  }
}

export function readPushChannel(value = 'wechat') {
  if (!['wechat', 'clawbot', 'qq'].includes(value)) throw new MonitorError('INVALID_PUSH_CHANNEL');
  return value;
}

export function idString(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) {
    throw new MonitorError('UNSAFE_NUMERIC_ID');
  }
  const result = String(value ?? '');
  if (!/^[0-9]{1,30}$/.test(result)) throw new MonitorError('INVALID_ID');
  return result;
}

export function readWatches(list = watches) {
  if (!Array.isArray(list) || list.length > 10) throw new MonitorError('INVALID_WATCH_LIST');
  const ids = new Set();
  const identities = new Set();
  return list.map((watch) => {
    if (!watch || typeof watch !== 'object' || Array.isArray(watch)) throw new MonitorError('INVALID_WATCH');
    const allowed = new Set(['id', 'groupId', 'authorId', 'authorName', 'groupName', 'source', 'enabled', 'supplementOnUpgrade', 'identity']);
    if (Object.keys(watch).some((key) => !allowed.has(key))) throw new MonitorError('UNSUPPORTED_WATCH_FIELD');
    if (typeof watch.id !== 'string' || !/^[a-zA-Z0-9_-]{1,50}$/.test(watch.id) || ids.has(watch.id)) {
      throw new MonitorError('INVALID_OR_DUPLICATE_WATCH_ID');
    }
    const identity = `${idString(watch.groupId)}:${idString(watch.authorId)}`;
    if (identities.has(identity)) throw new MonitorError('DUPLICATE_WATCH_IDENTITY');
    if (typeof watch.authorName !== 'string' || !watch.authorName.trim() ||
        watch.authorName.length > 100 ||
        (watch.groupName !== undefined && (typeof watch.groupName !== 'string' || watch.groupName.length > 150)) ||
        !['public', 'official'].includes(watch.source) ||
        (watch.enabled !== undefined && typeof watch.enabled !== 'boolean') ||
        (watch.supplementOnUpgrade !== undefined && typeof watch.supplementOnUpgrade !== 'boolean')) {
      throw new MonitorError('INVALID_WATCH');
    }
    ids.add(watch.id); identities.add(identity);
    return { id: watch.id, groupId: idString(watch.groupId), authorId: idString(watch.authorId),
      authorName: watch.authorName.trim(), groupName: (watch.groupName || '').trim(), source: watch.source,
      enabled: watch.enabled !== false, supplementOnUpgrade: watch.supplementOnUpgrade === true, identity };
  });
}

export function readConfig(env = {}, watch = readWatches()[0]) {
  const source = watch.source;
  if (!['public', 'official'].includes(source)) throw new MonitorError('INVALID_SOURCE_MODE');
  const base = env.PUBLIC_BASE_URL || '';
  if (base && (new URL(base).protocol !== 'https:' || new URL(base).pathname !== '/')) {
    throw new MonitorError('INVALID_PUBLIC_BASE_URL');
  }
  return {
    source,
    watchId: watch.id,
    identity: watch.identity || `${watch.groupId}:${watch.authorId}`,
    enabled: env.ENABLED === 'true' && watch.enabled !== false,
    groupId: idString(watch.groupId),
    authorId: idString(watch.authorId),
    authorName: watch.authorName,
    supplement: watch.supplementOnUpgrade === true,
    baseUrl: base ? new URL(base).origin : '',
    pushToken: env.PUSHPLUS_TOKEN || '',
    pushChannel: readPushChannel(env.PUSH_CHANNEL),
    adminToken: env.ADMIN_TOKEN || '',
    callbackSecret: env.CALLBACK_SECRET || '',
    mcpUrl: env.ZSXQ_MCP_URL || '',
    dailyBudget: Math.floor(Math.min(2000, Math.max(1, Number(env.PUSH_DAILY_BUDGET) || 200))),
  };
}

export async function readLimited(response, maxBytes) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new MonitorError('RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}
