const explanations = {
  PUSHPLUS_900: '账号调用受限，请到 pushplus 后台检查账号状态和额度。',
  PUSHPLUS_903: 'token 无效，请核对 pushplus 用户 token 或消息 token。',
  PUSHPLUS_905: '账号未完成实名认证，请在 pushplus 完成后再试。',
  PUSHPLUS_999: '服务端校验未通过；旧记录未保存具体原因，请查看 pushplus 最新请求中的响应。',
};

export function deliveryFeedback(job) {
  if (!job) return null;
  const destination = job.channel === 'clawbot' ? '微信 ClawBot 对话' : job.channel === 'qq' ? 'QQ 机器人对话' : '微信通知';
  const detail = (job.providerMessage || explanations[job.code] || job.code || '请在 pushplus 后台核对。') +
    (job.channel === 'clawbot' ? ' 请检查 ClawBot 绑定及最近一次主动对话。' : job.channel === 'qq' ? ' 请检查 pushplus 中的 QQ 机器人绑定。' : '');
  if (job.status === 'queued' && job.code) return {
    type: 'danger', text: `pushplus 拒绝了本次请求（${job.code}）：${detail} 已保留重试记录。`,
  };
  if (job.status === 'failed') return { type: 'danger', text: `推送失败：${detail}` };
  if (job.status === 'uncertain') return { type: 'warning', text: '请求结果不明，为避免重复消息，不会自动重发。请在 pushplus 后台核对。' };
  if (job.status === 'accepted') return { type: 'neutral', text: job.hasCallback ?
    '测试消息已被 pushplus 受理，等待最终投递回调。' :
    `测试消息已被 pushplus 受理；当前环境未配置回调，请在${destination}或 pushplus 后台确认是否送达。` };
  if (job.status === 'delivered') return { type: 'neutral', text: `已收到测试消息的成功投递回调，请查看${destination}。` };
  return { type: 'neutral', text: job.status === 'queued' ? '测试消息已排队，等待发送额度。' : '测试消息正在发送。' };
}
