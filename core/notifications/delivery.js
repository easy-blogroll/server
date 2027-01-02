'use strict';

import { createHmac } from 'node:crypto';
import { NOTIFICATION_CHANNELS } from './channels.js';
import { notificationMessage } from './messages.js';

function dingTalk({ webhookUrl, secret }, text) {
  const url = new URL(webhookUrl);
  if (secret) {
    const timestamp = String(Date.now());
    const sign = createHmac('sha256', secret).update(timestamp + '\n' + secret).digest('base64');
    url.searchParams.set('timestamp', timestamp);
    url.searchParams.set('sign', sign);
  }
  return {
    url: url.href, payload: { msgtype: 'text', text: { content: text } },
    accepted: data => data.errcode === 0,
    reason(data) {
      if (/keyword|关键词|关键字/i.test(data.errmsg)) return 'DINGTALK_KEYWORD';
      if (/signature|sign |签名|加签/i.test(data.errmsg)) return 'DINGTALK_SIGNATURE';
      if (/access_token|token不合法/i.test(data.errmsg)) return 'NOTIFICATION_AUTH';
      if (/ip地址|ip not|ip is/i.test(data.errmsg)) return 'NOTIFICATION_PERMISSION';
    },
  };
}

const providers = {
  [NOTIFICATION_CHANNELS.BARK]({ url }, text, message) {
    const target = new URL(url);
    target.pathname = target.pathname.replace(/\/+$/, '');
    return {
      url: target.href, payload: message, accepted: data => data.code === 200,
      reason: data => data.code === 400 || data.code === 404 ? 'BARK_DEVICE' : null,
    };
  },
  [NOTIFICATION_CHANNELS.DINGTALK_BOT]: dingTalk,
  [NOTIFICATION_CHANNELS.TELEGRAM_BOT]: ({ botToken, chatId }, text) => ({
    url: 'https://api.telegram.org/bot' + botToken + '/sendMessage',
    payload: { chat_id: chatId, text, link_preview_options: { is_disabled: true } },
    accepted: data => data.ok === true,
    reason(data) {
      if (data.error_code === 401 || data.error_code === 404) return 'INVALID_BOT_TOKEN';
      if (/chat not found/i.test(data.description)) return 'INVALID_CHAT_ID';
      if (data.error_code === 403) return 'NOTIFICATION_PERMISSION';
    },
  }),
};

// Self-hosted endpoints are allowed. Never log or return their response text.
async function readResult(response) {
  if (!response.body) return {};
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 65536) {
      reader.cancel().catch(() => {});
      return {};
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {};
  } catch {
    return {};
  }
}

export async function deliverNotification({ channel, params, locale }, site, fetch) {
  const message = notificationMessage(locale, site);
  const target = providers[channel](params, message.title + '\n\n' + message.body, message);
  const signal = AbortSignal.timeout(10_000);
  try {
    const response = await fetch(target.url, {
      method: 'POST', redirect: 'manual', credentials: 'omit', signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(target.payload),
    });
    const data = await readResult(response);
    if (response.ok && target.accepted(data)) return null;
    if (response.status === 429) return 'NOTIFICATION_LIMIT';
    const reason = target.reason(data);
    if (reason) return reason;
    if (response.status === 401) return 'NOTIFICATION_AUTH';
    if (response.status === 403) return 'NOTIFICATION_PERMISSION';
    return 'NOTIFICATION_REJECTED';
  } catch (error) {
    return signal.aborted || error?.name === 'TimeoutError' ? 'NOTIFICATION_TIMEOUT' : 'NOTIFICATION_NETWORK';
  }
}
