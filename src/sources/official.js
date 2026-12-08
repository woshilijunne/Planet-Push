import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { idString, MonitorError } from '../config.js';
import { plainText, httpsUrl } from '../content.js';

export function unwrapOfficial(result) {
  if (result.isError) throw new MonitorError('OFFICIAL_PERMISSION_OR_API_ERROR');
  let value = result.structuredContent;
  if (!value) {
    const text = (result.content || []).filter((part) => part.type === 'text').map((part) => part.text).join('');
    try { value = JSON.parse(text); } catch { throw new MonitorError('OFFICIAL_RESPONSE_FORMAT_CHANGED'); }
  }
  if (value?.succeeded === false || value?.success === false || value?.error ||
      (value?.status_code && value.status_code >= 400)) {
    if (value?.status_code === 429) throw new MonitorError('OFFICIAL_HTTP_429');
    throw new MonitorError('OFFICIAL_PERMISSION_OR_API_ERROR');
  }
  const body = value?.body ?? value;
  if (body?.succeeded === false || body?.success === false || body?.error) {
    throw new MonitorError('OFFICIAL_PERMISSION_OR_API_ERROR');
  }
  return body?.resp_data ?? body?.data ?? body;
}

export function normalizeOfficial(topic, config, full = false) {
  const owner = topic.owner || topic.author || topic.talk?.owner;
  if (!owner) throw new MonitorError('OFFICIAL_AUTHOR_MISSING');
  const authorId = idString(owner.user_id ?? owner.id);
  if (authorId !== config.authorId) return null;
  if (topic.group?.group_id && idString(topic.group.group_id) !== config.groupId) {
    throw new MonitorError('OFFICIAL_GROUP_MISMATCH');
  }
  const id = idString(topic.id ?? topic.topic_id);
  const body = topic.talk || topic;
  const article = body.article || topic.article;
  const text = plainText(article?.content ?? body.content ?? body.text ?? topic.content ?? '');
  const rawImages = body.images || topic.images;
  const rawFiles = body.files || topic.files;
  const images = (Array.isArray(rawImages) ? rawImages : []).map((image) =>
    httpsUrl(image.original?.url || image.large?.url || image.url)).filter(Boolean);
  const files = (Array.isArray(rawFiles) ? rawFiles : []).map((file) => ({
    name: file.name || file.title || '', url: httpsUrl(file.download_url || file.url),
  }));
  if (full && !text && !images.length && !files.length) {
    throw new MonitorError('OFFICIAL_EMPTY_CONTENT');
  }
  return {
    id, groupId: config.groupId, authorId, authorName: owner.name || config.authorName,
    groupName: topic.group?.name || config.groupId, source: 'official',
    access: full ? 'full' : 'preview', text, title: article?.title || body.title || '',
    timeLabel: topic.create_time || topic.created_at || '', images, files,
    url: `https://wx.zsxq.com/dweb2/index/topic_detail/${id}`,
  };
}

export function officialSource(config, makeClient = () => new Client({ name: 'zsxq-owner-push', version: '1.0.0' })) {
  let client;
  let tool;
  let queryKey;
  async function connect() {
    if (client) return;
    let url;
    try { url = new URL(config.mcpUrl); } catch { throw new MonitorError('OFFICIAL_MCP_URL_REQUIRED'); }
    if (url.protocol !== 'https:' || url.hostname !== 'api.zsxq.com' || !url.pathname.startsWith('/mcp/')) {
      throw new MonitorError('OFFICIAL_MCP_URL_INVALID');
    }
    client = makeClient();
    await client.connect(new StreamableHTTPClientTransport(url), { timeout: 12000 });
    const available = await client.listTools({}, { timeout: 12000 });
    tool = available.tools.find((item) => ['call_zsxq_api', 'zsxq_v2_api'].includes(item.name));
    if (!tool) throw new MonitorError('OFFICIAL_API_TOOL_NOT_FOUND');
    const properties = tool.inputSchema?.properties || {};
    queryKey = 'query' in properties ? 'query' : 'params' in properties ? 'params' : 'query';
  }
  async function api(path, query, shape) {
    try {
      await connect();
      const result = await client.callTool({
        name: tool.name, arguments: { method: 'GET', path, [queryKey]: query, shape },
      }, undefined, { timeout: 12000 });
      return unwrapOfficial(result);
    } catch (error) {
      if (error instanceof MonitorError) throw error;
      // SDK errors may contain the credential-bearing URL.
      throw new MonitorError('OFFICIAL_REQUEST_FAILED');
    }
  }
  return {
    async scan() {
      const data = await api(`/v2/groups/${config.groupId}/topics`, {
        count: 30, scope: 'all',
      }, 'topic.excerpt');
      if (!Array.isArray(data?.topics)) throw new MonitorError('OFFICIAL_RESPONSE_FORMAT_CHANGED');
      return {
        topics: data.topics.map((topic) => normalizeOfficial(topic, config)).filter(Boolean),
        groupName: data.group?.name || config.groupId,
        warnings: ['OFFICIAL_LATEST_30_ONLY', 'OFFICIAL_LIVE_AUTH_NOT_VERIFIED_BY_THIS_BUILD'],
      };
    },
    async expand(topic) {
      const data = await api(`/v2/topics/${topic.id}/info`, {}, 'topic.brief');
      const raw = data.topic || data;
      const expanded = normalizeOfficial(raw, config, true);
      if (!expanded || expanded.id !== topic.id) throw new MonitorError('OFFICIAL_DETAIL_ID_MISMATCH');
      return { ...expanded, groupName: expanded.groupName === config.groupId ? topic.groupName : expanded.groupName };
    },
    async close() { await client?.close().catch(() => {}); client = undefined; },
  };
}
