import { MonitorError } from './config.js';
import { pushplusMessage } from './pushplus.js';

const TERMINAL = new Set(['accepted', 'delivered', 'failed', 'uncertain']);

export class Queue {
  constructor(storage, send, clock = Date.now) { this.storage = storage; this.send = send; this.clock = clock; }

  async enqueue(event) {
    const known = await this.storage.get(`job:${event.id}`);
    if (known) return { id: event.id, status: known.status };
    if (new TextEncoder().encode(JSON.stringify(event)).length > 110000) {
      throw new MonitorError('MESSAGE_TOO_LARGE');
    }
    const pending = await this.storage.list({ prefix: 'pending:', limit: 1000 });
    if (pending.size >= 1000) throw new MonitorError('PUSH_QUEUE_FULL');
    const job = {
      id: event.id, watchId: event.watchId, identity: event.identity, topicId: event.topicId, kind: event.kind,
      createdAt: event.createdAt, status: 'queued', attempts: 0, nextAt: 0,
      callbackId: crypto.randomUUID(),
    };
    const order = String(9999999999999 - event.createdAt).padStart(13, '0');
    await this.storage.put({
      [`pending:${event.id}`]: { id: event.id, createdAt: event.createdAt },
      [`payload:${event.id}`]: event,
      [`job:${event.id}`]: job,
      [`history:${order}:${event.id}`]: event.id,
    });
    return { id: event.id, status: 'queued' };
  }

  async get(id) { return await this.storage.get(`job:${id}`) || null; }

  async drain(config, now = Date.now(), onlyId = '') {
    if (!config.enabled) return { state: 'paused' };
    if (!config.pushToken) return { state: 'blocked', code: 'PUSHPLUS_TOKEN_REQUIRED' };
    const pending = [...(await this.storage.list({ prefix: 'pending:', limit: 1000 })).values()]
      .filter((entry) => !onlyId || entry.id === onlyId)
      .sort((a, b) => a.createdAt - b.createdAt);
    const budget = (await this.storage.get('budget') || []).filter((at) => now - at < 86400000);
    const beganAt = this.clock();
    let sent = 0;
    for (const entry of pending) {
      let job = await this.get(entry.id);
      if (!job) throw new MonitorError('QUEUE_RECORD_MISSING');
      if (TERMINAL.has(job.status)) {
        await this.storage.delete([`pending:${job.id}`, `payload:${job.id}`]); continue;
      }
      if (job.status === 'sending') {
        await this.storage.put(`job:${job.id}`, { ...job, status: 'uncertain', code: 'INTERRUPTED_SEND' });
        await this.storage.delete([`pending:${job.id}`, `payload:${job.id}`]);
        continue;
      }
      if (!onlyId && job.kind !== 'test' && config.activeIdentities && !config.activeIdentities.includes(job.identity)) continue;
      const attemptedAt = now + Math.max(0, this.clock() - beganAt);
      if (job.nextAt > attemptedAt) continue;
      if (budget.length >= config.dailyBudget || budget.filter((at) => attemptedAt - at < 60000).length >= 4 || sent >= 4) break;
      budget.push(attemptedAt);
      await this.storage.put('budget', budget);
      job = { ...job, status: 'sending', attempts: job.attempts + 1, attemptedAt, channel: config.pushChannel || 'wechat' };
      await this.storage.put(`job:${job.id}`, job);
      await this.storage.put(`callback:${job.callbackId}`, job.id);
      let result;
      const payload = await this.storage.get(`payload:${job.id}`);
      try {
        if (!payload) throw new MonitorError('QUEUE_PAYLOAD_MISSING');
        result = await this.send({ ...payload, callbackId: job.callbackId });
      }
      catch { result = { state: 'uncertain', code: 'SENDER_RESULT_UNCERTAIN' }; }
      sent++;
      if (result.state === 'accepted') {
        job = { ...job, status: 'accepted', shortCode: result.shortCode, hasCallback: result.hasCallback, code: undefined, providerMessage: undefined };
      } else if (result.state === 'rejected') {
        job = { ...job, status: job.attempts < 3 ? 'queued' : 'failed',
          nextAt: attemptedAt + 300000 * job.attempts, code: result.code, providerMessage: pushplusMessage(result.providerMessage) };
      } else {
        job = { ...job, status: 'uncertain', code: result.code || 'UNKNOWN_SEND_RESULT' };
      }
      await this.storage.put(`job:${job.id}`, job);
      if (TERMINAL.has(job.status)) await this.storage.delete([`pending:${job.id}`, `payload:${job.id}`]);
    }
    return { state: 'ok', sent, requestsInLast24h: budget.length };
  }

  async callback(callbackId, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        (payload.event !== undefined && payload.event !== 'message_complate')) throw new MonitorError('INVALID_CALLBACK');
    const info = payload.messageInfo === undefined ? payload : payload.messageInfo;
    if (!info || typeof info !== 'object' || Array.isArray(info)) throw new MonitorError('INVALID_CALLBACK');
    const id = await this.storage.get(`callback:${callbackId}`);
    const job = id && await this.get(id);
    if (!job || !['string', 'number'].includes(typeof info.shortCode) || !String(info.shortCode) ||
        ![0, 1, 2, 3, '0', '1', '2', '3'].includes(info.sendStatus)) {
      throw new MonitorError('INVALID_CALLBACK');
    }
    if (job.shortCode && job.shortCode !== String(info.shortCode)) throw new MonitorError('CALLBACK_RECEIPT_MISMATCH');
    if (job.status === 'delivered') return { state: 'delivered' };
    const status = Number(info.sendStatus) === 2 ? 'delivered' :
      Number(info.sendStatus) === 3 ? 'failed' : 'accepted';
    if (job.callbackTerminal && status === 'accepted') return { state: job.status };
    await this.storage.put(`job:${id}`, { ...job, shortCode: String(info.shortCode), status,
      code: status === 'failed' ? 'PUSHPLUS_DELIVERY_FAILED' : undefined,
      providerMessage: status === 'failed' ? pushplusMessage(info.message) : undefined,
      callbackAt: Date.now(), callbackTerminal: ['delivered', 'failed'].includes(status) });
    await this.storage.delete([`pending:${id}`, `payload:${id}`]);
    return { state: status };
  }


  async purgeTests() {
    const history = await this.storage.list({ prefix: 'history:', limit: 1000 });
    let removed = 0;
    for (const [key, id] of history) {
      const job = await this.get(id);
      if (!job || job.kind !== 'test') continue;
      await this.storage.delete([key, `job:${id}`, `pending:${id}`, `payload:${id}`,
        ...(job.callbackId ? [`callback:${job.callbackId}`] : [])]);
      removed++;
    }
    return { removed };
  }

  async status(now = Date.now()) {
    const events = await this.storage.list({ prefix: 'history:', limit: 20 });
    const recent = [];
    for (const id of events.values()) recent.push(await this.get(id));
    return {
      pending: (await this.storage.list({ prefix: 'pending:', limit: 1000 })).size,
      requestsInLast24h: (await this.storage.get('budget') || []).filter((at) => now - at < 86400000).length,
      recent: recent.filter(Boolean),
    };
  }
}
