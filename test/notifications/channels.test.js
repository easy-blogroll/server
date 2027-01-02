'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { deliverNotification } from '../../core/notifications/delivery.js';
import { decodeSettings, encodeParams, validateSettings } from '../../core/notifications/settings.js';
import { testNotification } from '../../core/admin/notifications.js';
import { notifySubmission } from '../../core/notifications/service.js';

const bark = { channel: 'bark', params: { url: 'http://bark:8080/device' }, locale: 'zh-hans' };
const ding = { channel: 'dingtalk_bot', params: { webhookUrl: 'https://ding.test/send?access_token=example', secret: 'SEC123' }, locale: 'zh-hant' };
const telegram = { channel: 'telegram_bot', params: { botToken: '123:token', chatId: '-100789' }, locale: 'en' };
const site = { siteName: '<site>*', siteDescription: 'Example', siteUrl: 'https://visitor.test/', faviconUrl: 'never-fetch', turnstileToken: 'never-send' };

test('channel schemas accept only their own fields and isolate corrupt or future versions', () => {
  for (const settings of [bark, ding, telegram]) {
    const current = validateSettings({ ...settings, params: { ...settings.params, extra: 'private', version: 9 } });
    assert.deepEqual(current, settings);
    const row = { ...current, enabled: true, params: encodeParams(current) };
    assert.deepEqual(JSON.parse(row.params), { version: 1, ...current.params });
    assert.deepEqual(decodeSettings(row).params, current.params);
    for (const params of ['bad', 'null', '{}', '{"version":1}', '{"version":0}']) {
      assert.equal(decodeSettings({ ...row, params }).issue, 'NOTIFICATION_INVALID');
    }
    assert.equal(decodeSettings({ ...row, params: '{"version":2}' }).issue, 'NOTIFICATION_UPGRADE');
  }
  for (const url of [' ', null, 'relative', 'ftp://host/key', 'http://user:pass@host/key', 'https://host/key#copy', 'https://host/\n', '\0', '\uD800']) {
    assert.throws(() => validateSettings({ ...bark, params: { url } }), { field: 'url' });
  }
  for (const channel of ['new', 'constructor', null, ['bark']]) assert.throws(() => validateSettings({ ...bark, channel }), { field: 'channel' });
  assert.throws(() => validateSettings({ ...bark, locale: 'de' }), { field: 'locale' });
  assert.throws(() => validateSettings({ ...telegram, params: { ...telegram.params, botToken: '../me' } }), { field: 'botToken' });
  assert.throws(() => validateSettings({ ...telegram, params: { ...telegram.params, chatId: 'name' } }), { field: 'chatId' });
  assert.deepEqual(validateSettings({ ...ding, params: { webhookUrl: ' http://localhost:1234 ' } }).params, { webhookUrl: 'http://localhost:1234' });
});

test('providers send plain text, distinct localized tests, optional signatures and no visitor credentials', async () => {
  const calls = [];
  const send = async (url, init) => {
    calls.push({ url, init, data: JSON.parse(init.body) });
    return Response.json({ code: 200, ok: true, errcode: 0 });
  };
  for (const settings of [bark, ding, telegram]) assert.equal(await deliverNotification(settings, site, send), null);
  const [push, signed, bot] = calls;
  assert.equal(push.url, bark.params.url);
  assert.deepEqual(push.data, {
    title: 'Easy Blogroll · 新的友链申请',
    body: '网站名称：<site>*\n网站地址：https://visitor.test/\n网站简介：Example\n\n请前往管理后台审核。',
  });
  const query = new URL(signed.url).searchParams;
  assert.equal(query.get('access_token'), 'example');
  assert.match(query.get('timestamp'), /^\d+$/);
  assert.equal(query.get('sign'), createHmac('sha256', 'SEC123').update(query.get('timestamp') + '\nSEC123').digest('base64'));
  assert.equal(signed.data.msgtype, 'text');
  assert.match(signed.data.text.content, /新的友鏈申請/);
  assert.equal(bot.url, 'https://api.telegram.org/bot123:token/sendMessage');
  assert.equal(bot.data.chat_id, '-100789');
  assert.match(bot.data.text, /New blogroll request/);
  assert.equal(bot.data.parse_mode, undefined);
  assert.ok(bot.data.link_preview_options.is_disabled);
  for (const { init } of calls) {
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.credentials, 'omit');
    assert.ok(init.signal instanceof AbortSignal);
    assert.match(init.body, /<site>\*/);
    assert.doesNotMatch(init.body, /never-/);
  }
  await deliverNotification({ ...ding, params: { webhookUrl: ding.params.webhookUrl } }, null, send);
  assert.equal(calls[3].url, ding.params.webhookUrl);
  assert.match(calls[3].data.text.content, /通知測試/);
  assert.doesNotMatch(calls[3].init.body, /visitor/);
});

test('a provider must acknowledge the request and its raw errors never escape', async t => {
  for (const [settings, response, code] of [
    [bark, Response.json({ code: 400 }), 'BARK_DEVICE'],
    [ding, Response.json({ errcode: 310000, errmsg: 'keywords not in content' }), 'DINGTALK_KEYWORD'],
    [ding, Response.json({ errcode: 310000, errmsg: 'signature mismatch' }), 'DINGTALK_SIGNATURE'],
    [ding, Response.json({ errmsg: 'invalid access_token' }), 'NOTIFICATION_AUTH'],
    [ding, Response.json({ errmsg: 'ip not allowed' }), 'NOTIFICATION_PERMISSION'],
    [telegram, Response.json({ ok: false, error_code: 401 }), 'INVALID_BOT_TOKEN'],
    [telegram, Response.json({ description: 'Bad Request: chat not found' }, { status: 400 }), 'INVALID_CHAT_ID'],
    [telegram, Response.json({ error_code: 403 }), 'NOTIFICATION_PERMISSION'],
    [telegram, Response.json({ ok: true }, { status: 502 }), 'NOTIFICATION_REJECTED'],
    [telegram, new Response(null, { status: 429 }), 'NOTIFICATION_LIMIT'],
    [ding, new Response(null, { status: 401 }), 'NOTIFICATION_AUTH'],
    [bark, new Response(null, { status: 403 }), 'NOTIFICATION_PERMISSION'],
    [bark, new Response('redirect', { status: 307 }), 'NOTIFICATION_REJECTED'],
    [ding, new Response('x'.repeat(66000)), 'NOTIFICATION_REJECTED'],
    [telegram, new Response('private'), 'NOTIFICATION_REJECTED'],
  ]) assert.equal(await deliverNotification(settings, site, async () => response), code);
  assert.equal(await deliverNotification(bark, site, async () => { throw new Error('private'); }), 'NOTIFICATION_NETWORK');
  const abort = t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  assert.equal(await deliverNotification(bark, site, async (_, { signal }) => signal.throwIfAborted()), 'NOTIFICATION_TIMEOUT');
  assert.deepEqual(abort.mock.calls[0].arguments, [10000]);
  const log = t.mock.method(console, 'error', () => {});
  await notifySubmission({ withConnection: () => { throw new Error('private'); } }, site);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /private/);
});

test('an accepted test is never reported as undelivered if clearing the warning fails', async t => {
  const send = t.mock.fn(async () => Response.json({ code: 200 }));
  const broken = { withConnection: async () => { throw new Error('offline'); } };
  const response = await testNotification(broken, { draft: bark, revision: 1, clearErrorAt: new Date() }, send);
  assert.deepEqual(await response.json(), { warning: 'NOTIFICATION_CLEAR_FAILED' });
  assert.equal(send.mock.callCount(), 1);
});
