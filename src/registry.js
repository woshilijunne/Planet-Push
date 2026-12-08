import { MonitorError, readWatches, readPushChannel } from './config.js';

const KEY = 'configuration:v1';

export class Configuration {
  constructor(storage, env = {}) { this.storage = storage; this.env = env; }

  async get() {
    let current = await this.storage.get(KEY);
    if (!current) {
      current = { version: 1, revision: 1, enabled: this.env.ENABLED === 'true',
        dailyBudget: Math.floor(Math.min(2000, Math.max(1, Number(this.env.PUSH_DAILY_BUDGET) || 200))),
        pushChannel: 'wechat', watches: readWatches(), updatedAt: Date.now() };
      await this.storage.put(KEY, current);
    }
    return { ...current, pushChannel: readPushChannel(current.pushChannel) };
  }

  async replace(input) {
    const current = await this.get();
    if (!input || typeof input !== 'object') throw new MonitorError('INVALID_CONFIGURATION');
    if (input.revision !== current.revision) throw new MonitorError('CONFIG_CONFLICT', 0, 409);
    if (!Array.isArray(input.watches) || typeof input.enabled !== 'boolean' || !Number.isInteger(input.dailyBudget) ||
        input.dailyBudget < 1 || input.dailyBudget > 2000) throw new MonitorError('INVALID_CONFIGURATION');
    const next = { version: 1, revision: current.revision + 1, enabled: input.enabled,
      pushChannel: readPushChannel(input.pushChannel === undefined ? current.pushChannel : input.pushChannel),
      dailyBudget: input.dailyBudget, watches: readWatches(input.watches), updatedAt: Date.now() };
    await this.storage.put(KEY, next);
    return next;
  }
}
