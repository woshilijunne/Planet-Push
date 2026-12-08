import { Parser } from 'htmlparser2';

export function plainText(html) {
  let text = '';
  let ignored = 0;
  const blocks = new Set(['p', 'div', 'li', 'br', 'h1', 'h2', 'h3', 'blockquote']);
  const parser = new Parser({
    onopentag(name, attrs) {
      if (['script', 'style'].includes(name)) ignored++;
      if (ignored) return;
      if (blocks.has(name)) text += '\n';
      if (name === 'e' && attrs.title) {
        try { text += decodeURIComponent(attrs.title); } catch { text += attrs.title; }
      }
    },
    ontext(value) { if (!ignored) text += value; },
    onclosetag(name) {
      if (['script', 'style'].includes(name)) ignored = Math.max(0, ignored - 1);
      if (!ignored && blocks.has(name) && name !== 'br') text += '\n';
    },
  }, { decodeEntities: true });
  parser.end(String(html || ''));
  return text.replace(/\r/g, '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

export function httpsUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : ''; }
  catch { return ''; }
}

export function notificationText(html) {
  const links = new Set();
  const parser = new Parser({ onopentag(name, attrs) {
    const url = httpsUrl(name === 'a' ? attrs.href : name === 'img' ? attrs.src : '');
    if (url && links.size < 30) links.add(url);
  } }, { decodeEntities: true });
  parser.end(String(html || ''));
  return [plainText(html), ...links].filter(Boolean).join('\n\n');
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function renderMessage(topic, kind = 'new') {
  const clipped = (topic.text || '').length > 16000;
  const label = topic.access === 'full' ? (clipped ? '授权正文节选' : '授权正文') : '公开预览';
  const title = `${topic.authorName}｜${kind === 'full' ? '全文补充' : '新帖'}｜${label}`;
  const images = (topic.images || []).slice(0, 9).map(httpsUrl).filter(Boolean);
  const files = (topic.files || []).slice(0, 20).filter((file) => httpsUrl(file.url));
  const content = [
    `<p>${escapeHtml(topic.groupName)} · ${escapeHtml(label)}</p>`,
    topic.timeLabel ? `<p>${escapeHtml(topic.timeLabel)}</p>` : '',
    topic.title ? `<h3>${escapeHtml(topic.title)}</h3>` : '',
    `<p>${escapeHtml((topic.text || '此帖没有可读取的文字正文。').slice(0, 16000)).replace(/\n/g, '<br>')}</p>`,
    ...images.map((url) => `<p><img src="${escapeHtml(url)}" style="max-width:100%"></p>`),
    ...files.map((file) => `<p><a href="${escapeHtml(file.url)}">${escapeHtml(file.name || '附件')}</a></p>`),
    topic.access !== 'full' ? '<p>公开页面可见内容，长帖可能被截断；不代表会员全文。</p>' : '',
    clipped ? '<p>正文超过单条推送长度限制，请打开原帖查看其余内容。</p>' : '',
    `<p><a href="${escapeHtml(topic.url)}">查看原帖</a></p>`,
  ].join('');
  return { title, content };
}
