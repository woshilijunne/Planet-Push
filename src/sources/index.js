import { publicSource } from './public.js';
import { officialSource } from './official.js';

export function createSource(config) {
  return config.source === 'official' ? officialSource(config) : publicSource(config);
}
