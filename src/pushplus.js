import { MonitorError, readLimited, readPushChannel } from './config.js';
import { notificationText } from './content.js';

export function pushplusMessage(value, secrets = []) {
  if (typeof value !== 'string') return '';
  let result = value;
  for (const secret of secrets) if (secret) result = result.split(secret).join('[redacted]');
  return result.replace(/https?:[/][/][^\s<>"']+/gi, '[redacted-url]')
    .replace(/[a-zA-Z0-9_-]{16,}/g, '[redacted]')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
}


function qqTitle(job) {
  const excerpt = notificationText(job.content).replace(/\s+/g, ' ').trim().slice(0, 120);
  return excerpt ? `${job.title}｜${excerpt}` : job.title;
}

export function pushplusSender(config, fetcher = fetch) {
  const channel = readPushChannel(config.pushChannel);
  return async (job) => {
    if (!config.pushToken) throw new MonitorError('PUSHPLUS_TOKEN_REQUIRED');
    const callbackUrl = config.baseUrl && config.callbackSecret ?
      `${config.baseUrl}/callback/${encodeURIComponent(config.callbackSecret)}/${job.callbackId}` : undefined;
    try {
      const response = await fetcher('https://www.pushplus.plus/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: config.pushToken, title: channel === 'qq' ? qqTitle(job) : job.title,
          content: channel !== 'wechat' ? [job.title, notificationText(job.content)].filter(Boolean).join('\n\n') : job.content,
          template: channel !== 'wechat' ? 'txt' : 'html', channel, callbackUrl,
          timestamp: Date.now() + 600000,
        }),
        signal: AbortSignal.timeout(10000), redirect: 'manual',
      });
      const data = JSON.parse(await readLimited(response, 16384));
      if (response.ok && data.code === 200 && (typeof data.data === 'string' || typeof data.data === 'number')) {
        return { state: 'accepted', shortCode: String(data.data), hasCallback: !!callbackUrl };
      }
      if (response.ok && Number.isInteger(data.code) && data.code !== 200) {
        return { state: 'rejected', code: `PUSHPLUS_${data.code}`,
          providerMessage: pushplusMessage([data.msg, typeof data.data === 'string' ? data.data : ''].filter(Boolean).join('：'), [config.pushToken, config.callbackSecret]) };
      }
      return { state: 'uncertain', code: 'PUSHPLUS_RESPONSE_UNCERTAIN' };
    } catch {
      return { state: 'uncertain', code: 'PUSHPLUS_NETWORK_UNCERTAIN' };
    }
  };
}
