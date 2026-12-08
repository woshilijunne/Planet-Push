import { Parser } from 'htmlparser2';
import { parse } from 'devalue';
import { idString, MonitorError, readLimited } from '../config.js';
import { plainText, httpsUrl } from '../content.js';

function parseGroupPage(html, groupId) {
  let collecting = false;
  let payload = '';
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'script' && attrs.id === '__NUXT_DATA__' && attrs.type === 'application/json') {
        collecting = true;
      }
    },
    ontext(text) { if (collecting) payload += text; },
    onclosetag(name) { if (name === 'script') collecting = false; },
  }, { decodeEntities: true });
  parser.end(html);
  if (!payload) throw new MonitorError('PUBLIC_PAGE_FORMAT_CHANGED');
  let root;
  try { root = parse(payload, { ShallowReactive: (v) => v, Reactive: (v) => v }); }
  catch { throw new MonitorError('PUBLIC_PAGE_FORMAT_CHANGED'); }
  const page = Object.values(root?.data || {}).find((value) =>
    value && String(value.groupId) === groupId && Array.isArray(value.topics));
  if (!page || !Array.isArray(page.people)) throw new MonitorError('PUBLIC_PAGE_FORMAT_CHANGED');
  return page;
}

export function parsePublicPage(html, config) {
  const page = parseGroupPage(html, config.groupId);
  const owner = page.people.find((person) => person.role === '星主' &&
    person.href === `/footprint/${config.authorId}`);
  if (!owner || owner.name !== config.authorName) throw new MonitorError('PUBLIC_OWNER_UNVERIFIED');
  const groupName = page.group?.name || page.title || config.groupId;
  const topics = page.topics.filter((topic) => topic.ownerName === owner.name).map((topic) => ({
    id: idString(topic.id),
    groupId: config.groupId,
    authorId: config.authorId,
    authorName: owner.name,
    groupName,
    source: 'public',
    access: 'preview',
    text: plainText(topic.html),
    title: '',
    timeLabel: String(topic.time || ''),
    url: `https://wx.zsxq.com/dweb2/index/topic_detail/${idString(topic.id)}`,
    images: (topic.images || []).map((image) => httpsUrl(image.url)).filter(Boolean),
    files: (topic.files || []).map((file) => ({ name: file.name || '', url: httpsUrl(file.url) })),
  }));
  return {
    topics: [...new Map(topics.map((topic) => [topic.id, topic])).values()],
    groupName,
    warnings: ['PUBLIC_PREVIEW_ONLY', 'PUBLIC_RECENT_WINDOW_LIMITED', 'PUBLIC_AUTHOR_MATCH_USES_VERIFIED_OWNER_NAME'],
  };
}

async function fetchPublicHtml(groupId, fetcher) {
  let response;
  try {
    response = await fetcher(`https://www.zsxq.com/group/${idString(groupId)}`, {
      headers: { Accept: 'text/html', 'Cache-Control': 'no-cache' },
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    const code = ['TimeoutError', 'AbortError'].includes(error?.name) ? 'PUBLIC_FETCH_TIMEOUT' : 'PUBLIC_FETCH_FAILED';
    console.warn(code, String(error?.name || 'Error'), String(error?.message || '').slice(0, 200));
    throw new MonitorError(code);
  }
  if (!response.ok) throw new MonitorError(`PUBLIC_HTTP_${response.status}`);
  return readLimited(response, 2_000_000);
}

export async function discoverPublicGroup(value, fetcher = fetch) {
  const groupId = idString(value);
  const page = parseGroupPage(await fetchPublicHtml(groupId, fetcher), groupId);
  const owner = page.people.find((person) => person.role === '星主' && /^[/]footprint[/][0-9]+$/.test(person.href));
  if (!owner?.name) throw new MonitorError('PUBLIC_OWNER_UNVERIFIED');
  return { groupId, groupName: page.group?.name || page.title || groupId,
    authorId: idString(owner.href.split('/').pop()), authorName: owner.name };
}

export function publicSource(config, fetcher = fetch) {
  return {
    async scan() {
      return parsePublicPage(await fetchPublicHtml(config.groupId, fetcher), config);
    },
    async expand(topic) { return topic; },
    async close() {},
  };
}
