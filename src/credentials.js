import { MonitorError } from './config.js';

const STORAGE_KEY = 'credentials:pushplus:v1';
const encoder = new TextEncoder();
const context = encoder.encode(STORAGE_KEY);
const keyPattern = /^[a-f0-9]{64}$/i;
const hex = (bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
function bytes(value) {
  if (typeof value !== 'string' || !/^(?:[a-f0-9]{2})+$/i.test(value)) throw new Error('INVALID_CIPHERTEXT');
  return Uint8Array.from(value.match(/../g), (pair) => Number.parseInt(pair, 16));
}

export class PushplusCredentials {
  constructor(storage, env = {}) { this.storage = storage; this.env = env; }

  async key() {
    if (!keyPattern.test(this.env.CREDENTIALS_KEY || '')) throw new MonitorError('CREDENTIALS_KEY_REQUIRED', 0, 503);
    return crypto.subtle.importKey('raw', bytes(this.env.CREDENTIALS_KEY), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async resolve() {
    const saved = await this.storage.get(STORAGE_KEY);
    const result = { token: '', configured: false, revision: saved?.revision || 0, updatedAt: saved?.updatedAt || null,
      writable: keyPattern.test(this.env.CREDENTIALS_KEY || ''),
      source: saved?.disabled ? 'disabled' : saved ? 'saved' : this.env.PUSHPLUS_TOKEN ? 'environment' : 'none' };
    if (!saved) result.token = this.env.PUSHPLUS_TOKEN || '';
    else if (!saved.disabled) {
      try {
        const key = await this.key();
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(saved.iv), additionalData: context },
          key, bytes(saved.ciphertext));
        result.token = new TextDecoder('utf-8', { fatal: true }).decode(plaintext);
      } catch (error) { result.error = error.code === 'CREDENTIALS_KEY_REQUIRED' ? error.code : 'CREDENTIALS_DECRYPT_FAILED'; }
    }
    result.configured = !!result.token;
    return result;
  }

  async status() {
    const { token, ...status } = await this.resolve();
    return status;
  }

  async write(input, remove = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !Number.isInteger(input.revision) || input.revision < 0) throw new MonitorError('INVALID_CREDENTIAL_REQUEST');
    const previous = await this.storage.get(STORAGE_KEY);
    if (input.revision !== (previous?.revision || 0)) throw new MonitorError('CREDENTIAL_CONFLICT', 0, 409);
    const saved = { version: 1, revision: input.revision + 1, updatedAt: Date.now() };
    if (remove) saved.disabled = true;
    else {
      if (typeof input.token !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(input.token)) {
        throw new MonitorError('INVALID_PUSHPLUS_TOKEN');
      }
      const key = await this.key();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context }, key, encoder.encode(input.token));
      saved.iv = hex(iv); saved.ciphertext = hex(new Uint8Array(ciphertext));
    }
    // A tombstone prevents removal from silently reactivating an old deployment token.
    await this.storage.put(STORAGE_KEY, saved);
    return this.status();
  }
}
