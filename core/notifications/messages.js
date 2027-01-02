'use strict';

const templates = {
  en: {
    title: 'New blogroll request', fields: ['Site name', 'Website', 'Description'],
    review: 'Review this request in the admin portal.',
    test: 'Blogroll notification test', confirmation: 'If you received this message, blogroll notifications are working.',
  },
  'zh-hans': {
    title: '新的友链申请', fields: ['网站名称', '网站地址', '网站简介'],
    review: '请前往管理后台审核。',
    test: '友链申请通知测试', confirmation: '如果你收到了这条消息，说明友链申请通知已配置成功。',
  },
  'zh-hant': {
    title: '新的友鏈申請', fields: ['網站名稱', '網站地址', '網站簡介'],
    review: '請前往管理後台審核。',
    test: '友鏈申請通知測試', confirmation: '如果你收到了這則訊息，表示友鏈申請通知已設定成功。',
  },
};

export const supportsLocale = locale => typeof locale === 'string' && Object.hasOwn(templates, locale);

export function notificationMessage(locale, site) {
  const text = templates[locale];
  const title = 'Easy Blogroll · ' + (site ? text.title : text.test);
  if (!site) return { title, body: text.confirmation };
  const fields = [site.siteName, site.siteUrl, site.siteDescription];
  const lines = fields.map((value, i) => text.fields[i] + (locale === 'en' ? ': ' : '：') + value);
  return { title, body: [...lines, '', text.review].join('\n') };
}
