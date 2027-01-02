'use strict';

// Shared by the portal and the server. Only the listed fields can enter a saved configuration.
export const NOTIFICATION_CHANNELS = {
  BARK: 'bark',
  DINGTALK_BOT: 'dingtalk_bot',
  TELEGRAM_BOT: 'telegram_bot',
};

export const channels = {
  [NOTIFICATION_CHANNELS.BARK]: { version: 1, fields: ['url'] },
  [NOTIFICATION_CHANNELS.DINGTALK_BOT]: { version: 1, fields: ['webhookUrl', 'secret'] },
  [NOTIFICATION_CHANNELS.TELEGRAM_BOT]: { version: 1, fields: ['botToken', 'chatId'] },
};

export function fieldError(field, value) {
  if (field === 'secret' && value == null) return null;
  if (typeof value !== 'string' || !value.isWellFormed() || /[\0\r\n]/.test(value)) return 'INVALID_FORMAT';
  const text = value.trim();
  if (!text && field !== 'secret') return 'REQUIRED';
  if (field === 'url' || field === 'webhookUrl') {
    const authority = /^https?:\/\/([^/?#\\]+)/i.exec(text)?.[1];
    let url;
    try {
      url = new URL(text);
    } catch {
      return 'INVALID_NOTIFICATION_URL';
    }
    if (!authority || !url.hostname || authority.includes('@') || /[#\\\t]/.test(text)) return 'INVALID_NOTIFICATION_URL';
  }
  if (field === 'botToken' && !/^\d+:[\w-]+$/.test(text)) return 'INVALID_BOT_TOKEN';
  if (field === 'chatId' && !/^(?:-?\d+|@[\w]+)$/.test(text)) return 'INVALID_CHAT_ID';
  return null;
}
