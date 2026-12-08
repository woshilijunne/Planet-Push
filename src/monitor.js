import { MonitorError } from './config.js';
import { renderMessage } from './content.js';

export class Monitor {
  constructor(storage, gateway) { this.storage = storage; this.gateway = gateway; }

  async run(config, source, now = Date.now()) {
    const meta = await this.storage.get('meta') || { runs: 0, failures: 0 };
    if (!config.enabled) return { state: 'paused' };
    if (now < (meta.nextPollAt || 0) || now - (meta.lastAttemptAt || 0) < 45000) {
      return { state: 'waiting', nextPollAt: meta.nextPollAt };
    }
    meta.lastAttemptAt = now;
    await this.storage.put('meta', meta);
    try {
      const snapshot = await source.scan();
      const baseline = meta.activeSource !== config.source;
      let queued = 0;
      let baselined = 0;
      const warnings = [...snapshot.warnings];
      for (const topic of snapshot.topics) {
        if (topic.groupId !== config.groupId || topic.authorId !== config.authorId) continue;
        const key = `seen:${topic.id}`;
        const record = await this.storage.get(key);
        if (!record && baseline) {
          await this.storage.put(key, { firstSeenAt: now, baseline: true });
          baselined++;
          continue;
        }
        let kind = record ? '' : 'new';
        if (record && config.supplement && config.source === 'official' &&
            record.notificationAccess === 'preview' && !record.fullQueued &&
            now - record.notificationAt <= 86400000) {
          const previous = await this.gateway.get(`${config.identity}:${topic.id}:new`);
          if (['accepted', 'delivered'].includes(previous?.status)) kind = 'full';
        }
        if (!kind) continue;
        if (queued >= 3) { warnings.push('MORE_TOPICS_DEFERRED'); continue; }
        const expanded = await source.expand(topic);
        if (kind === 'full' && expanded.access !== 'full') continue;
        const eventId = `${config.identity}:${topic.id}:${kind}`;
        await this.gateway.enqueue({
          id: eventId, watchId: config.watchId, identity: config.identity, topicId: topic.id, kind,
          createdAt: now, ...renderMessage(expanded, kind),
        });
        await this.storage.put(key, {
          ...record, firstSeenAt: record?.firstSeenAt || now,
          notificationAt: record?.notificationAt || now,
          notificationAccess: record?.notificationAccess || expanded.access,
          fullQueued: record?.fullQueued || expanded.access === 'full',
        });
        queued++;
      }
      Object.assign(meta, {
        activeSource: config.source, runs: meta.runs + 1, failures: 0, lastError: null,
        lastSuccessAt: now, nextPollAt: now + 45000, groupName: snapshot.groupName,
        lastSeenCount: snapshot.topics.length, lastQueuedCount: queued,
        lastBaselineCount: baselined, warnings: [...new Set(warnings)],
      });
      await this.storage.put('meta', meta);
      return { state: baseline ? 'baseline' : 'ok', queued, baselined, warnings: meta.warnings };
    } catch (error) {
      meta.failures++;
      meta.lastError = error instanceof MonitorError ? error.code : 'MONITOR_OPERATION_FAILED';
      const delay = meta.lastError.includes('429') ? 300000 :
        Math.min(900000, 60000 * 2 ** Math.min(meta.failures - 1, 4));
      meta.nextPollAt = now + delay;
      await this.storage.put('meta', meta);
      return { state: 'error', code: meta.lastError, nextPollAt: meta.nextPollAt };
    } finally { await source.close(); }
  }
}
