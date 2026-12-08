const COOKIE = 'zsxq_console';
const TTL = 8 * 60 * 60 * 1000;

export function equalSecret(left, right) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function loopback(url) { return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname); }

export function localConsole(request, env) {
  return env.LOCAL_CONSOLE === 'true' && loopback(new URL(request.url));
}

export function sameOrigin(request) {
  return request.headers.get('Origin') === new URL(request.url).origin &&
    request.headers.get('Sec-Fetch-Site') !== 'cross-site';
}

async function signature(value, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function cookieAttributes(request) {
  return `Path=/; HttpOnly; SameSite=Strict${new URL(request.url).protocol === 'https:' ? '; Secure' : ''}`;
}

export async function issueSession(request, env, now = Date.now()) {
  const value = `${now + TTL}.${crypto.randomUUID()}`;
  return `${COOKIE}=${value}.${await signature(value, env.ADMIN_TOKEN)}; Max-Age=${TTL / 1000}; ${cookieAttributes(request)}`;
}

export function expireSession(request) { return `${COOKIE}=; Max-Age=0; ${cookieAttributes(request)}`; }

export async function authorize(request, env, now = Date.now()) {
  if ((env.ADMIN_TOKEN || '').length < 32) return false;
  const authorization = request.headers.get('Authorization');
  if (authorization) return equalSecret(authorization, `Bearer ${env.ADMIN_TOKEN}`);
  const cookie = (request.headers.get('Cookie') || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(COOKIE + '='));
  if (!cookie) return false;
  const token = cookie.slice(COOKIE.length + 1);
  if (!/^[0-9]{13}[.][a-f0-9-]{36}[.][a-f0-9]{64}$/.test(token)) return false;
  const [expires, nonce, signed] = token.split('.');
  if (Number(expires) <= now || Number(expires) > now + TTL) return false;
  if (!['GET', 'HEAD'].includes(request.method) && !sameOrigin(request)) return false;
  return equalSecret(await signature(`${expires}.${nonce}`, env.ADMIN_TOKEN), signed);
}
