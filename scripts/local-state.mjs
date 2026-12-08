import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

export async function credentialsKey(directory) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'credentials-key');
  try { await writeFile(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const key = (await readFile(path, 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('LOCAL_CREDENTIALS_KEY_INVALID');
  return key;
}

export async function cloudConsoleUrl(path) {
  try {
    const connection = JSON.parse(await readFile(path, 'utf8'));
    const url = new URL(connection.Url);
    if (url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash) return url.origin;
  } catch {}
  return '';
}
