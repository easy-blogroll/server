'use strict';

import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../../index.js';
import { bindApplication } from '../../core/service.js';
import { freshDatabase } from '../../test-support/database.js';
import { freshD1 } from '../../test-support/d1.js';

const endpoint = '/api/admin/v1/settings/notifications';
const bark = { channel: 'bark', locale: 'zh-hans', params: { url: 'http://bark.test:8000/key' } };
const telegram = { channel: 'telegram_bot', locale: 'en', params: { botToken: '123:private', chatId: '@channel' } };

for (const [engine, source] of Object.entries({ MYSQL: process.env.TEST_MYSQL_URL, PG: process.env.TEST_PG_URL, D1: process.env.TEST_WRANGLER })) {
  test(engine + ' isolates draft notifications and records outcomes only for the active configuration', { skip: !source, timeout: 60000 }, async t => {
    const env = { BLOGROLL_ADMIN_PASSWORD: 'test password', TURNSTILE_SECRET_KEY: 'test' };
    const calls = [];
    const tasks = [];
    const log = t.mock.method(console, 'error', () => {});
    let respond = () => Response.json({ code: 200 });
    const dependencies = {
      waitUntil: task => tasks.push(task),
      async fetch(url, { body }) {
        if (url.startsWith('https://challenges.cloudflare.com/')) {
          return Response.json({ action: 'blogroll_submit', success: body.get('response') === 'verified' });
        }
        calls.push({ url, body });
        return respond();
      },
    };
    let service;
    let origin;
    let send;
    if (engine === 'D1') {
      const { database } = await freshD1(t);
      service = bindApplication(database, env, dependencies);
      send = service.fetch;
      origin = 'https://owner.example';
    } else {
      const target = await freshDatabase(t, source);
      service = await startServer({ ...target.env, ...env }, dependencies);
      send = fetch;
      origin = 'http://127.0.0.1:' + service.server.address().port;
    }
    const pending = Promise.withResolvers();
    try {
      let cookie = '';
      const request = (path, body, method = body ? 'POST' : 'GET', headers) => send(new Request(origin + path, {
        method, headers: { origin, cookie, 'content-type': 'application/json', ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }));
      const settings = async () => (await request(endpoint)).json();
      const status = async () => (await request(endpoint + '/status')).json();
      const save = data => request(endpoint, data ? { enabled: true, ...data } : { enabled: false }, 'PATCH');
      const trial = data => request(endpoint + '/test', data);
      const submit = (name, turnstileToken = 'verified') => request('/api/v1/submit', {
        siteName: 'Example', siteUrl: 'https://visitor.test/' + name, siteDescription: 'Description',
        faviconUrl: 'https://visitor.test/icon', turnstileToken,
      });
      const drain = async () => {
        assert.equal(tasks.length, 1);
        await tasks.pop();
      };
      const db = service.database;
      assert.equal((await request(endpoint)).status, 401);
      assert.equal((await trial(bark)).status, 401);
      const login = await request('/api/v1/login', { method: 'password', password: env.BLOGROLL_ADMIN_PASSWORD });
      cookie = login.headers.get('set-cookie').split(';')[0];
      assert.equal((await request(endpoint + '/test', bark, 'POST', { origin: 'https://other.test' })).status, 403);
      assert.deepEqual(await status(), { enabled: false });
      assert.equal((await submit('muted')).status, 201);
      await drain();
      assert.equal((await trial({ ...bark, params: {} })).status, 400);
      assert.equal((await save({ enabled: 'false' })).status, 400);
      assert.equal(calls.length, 0);
      assert.equal((await trial(bark)).status, 204);
      assert.equal((await settings()).channel, null);
      assert.match(calls[0].body, /通知测试/);
      assert.equal((await save(bark)).status, 204);
      assert.deepEqual((await settings()).params, bark.params);
      const resp = await request(endpoint + '/status');
      assert.equal(resp.headers.get('cache-control'), 'no-store');
      assert.doesNotMatch(await resp.text(), /key|bark.test/);
      assert.equal((await submit('bad', 'invalid')).status, 400);
      assert.equal((await submit('muted')).status, 409);
      assert.equal((await request('/api/admin/v1/sites/import', { source: '{% lg %}\nImported | /admin-site\n{% endlg %}' })).status, 201);
      assert.equal(calls.length, 1);
      assert.equal(tasks.length, 0);

      respond = () => Response.json({ code: 400, message: 'private' });
      const accepted = await submit('one');
      assert.equal(accepted.status, 201);
      assert.deepEqual(await accepted.json(), { status: 'pending' });
      await drain();
      assert.equal(calls.length, 2);
      assert.match(calls[1].body, /新的友链申请/);
      assert.doesNotMatch(calls[1].body, /verified|icon/);
      const failure = await status();
      assert.equal(failure.lastErrorCode, 'BARK_DEVICE');
      assert.ok(Date.parse(failure.lastErrorAt));
      const bad = await trial(bark);
      assert.equal(bad.status, 502);
      assert.doesNotMatch(await bad.text(), /private|bark.test/);
      assert.equal((await save()).status, 204);
      assert.deepEqual(await status(), { enabled: false });
      assert.deepEqual((await settings()).params, bark.params);
      assert.equal((await save({ ...bark, locale: 'en' })).status, 204);
      assert.deepEqual(await status(), failure);
      respond = () => Response.json({ code: 200, ok: true });
      assert.equal((await trial(telegram)).status, 204);
      assert.equal((await trial(bark)).status, 204);
      assert.deepEqual(await status(), failure);
      const olderSubmission = Promise.withResolvers();
      const dispatched = Promise.withResolvers();
      respond = () => {
        dispatched.resolve();
        return olderSubmission.promise;
      };
      await submit('before-recovery');
      await dispatched.promise;
      respond = () => Response.json({ code: 200 });
      assert.equal((await trial({ ...bark, locale: 'en' })).status, 204);
      assert.equal((await status()).lastErrorCode, null);
      olderSubmission.resolve(Response.json({ code: 400 }));
      await drain();
      assert.equal((await status()).lastErrorCode, null);

      const testStarted = Promise.withResolvers();
      const delayedTest = Promise.withResolvers();
      respond = () => {
        testStarted.resolve();
        return delayedTest.promise;
      };
      const slow = trial({ ...bark, locale: 'en' });
      await testStarted.promise;
      respond = () => Response.json({ code: 400 });
      await submit('newer');
      await drain();
      delayedTest.resolve(Response.json({ code: 200 }));
      assert.equal((await slow).status, 204);
      assert.equal((await status()).lastErrorCode, 'BARK_DEVICE');

      const started = Promise.withResolvers();
      respond = () => {
        started.resolve();
        return pending.promise;
      };
      assert.equal((await submit('late')).status, 201);
      await started.promise;
      respond = () => Response.json({ code: 200 });
      await submit('latest');
      assert.equal(tasks.length, 2);
      await tasks.pop();
      assert.equal((await status()).lastErrorCode, null);
      pending.resolve(Response.json({ code: 400 }));
      await drain();
      assert.equal((await status()).lastErrorCode, null);
      const switched = Promise.withResolvers();
      const sending = Promise.withResolvers();
      respond = () => {
        sending.resolve();
        return switched.promise;
      };
      await submit('switch');
      await sending.promise;
      assert.equal((await save(telegram)).status, 204);
      switched.resolve(Response.json({ code: 400 }));
      await drain();
      assert.equal((await status()).lastErrorCode, null);
      const [row] = await db.query('SELECT channel_params FROM notification_settings');
      assert.deepEqual(JSON.parse(row.channel_params), { version: 1, ...telegram.params });
      respond = () => Response.json({ ok: false, error_code: 401 });
      await submit('two');
      await drain();
      assert.equal((await status()).lastErrorCode, 'INVALID_BOT_TOKEN');
      respond = () => Response.json({ ok: true });
      await submit('three');
      await drain();
      assert.equal((await status()).lastErrorCode, null);
      const count = calls.length;
      await db.query("UPDATE notification_settings SET channel_params = 'broken'");
      assert.equal((await status()).issue, 'NOTIFICATION_INVALID');
      assert.equal((await submit('four')).status, 201);
      await drain();
      assert.equal(calls.length, count);
      assert.equal((await save()).status, 204);
      assert.equal((await save(bark)).status, 204);
      await db.query('UPDATE notification_settings SET channel_params = ?', ['{"version":2}']);
      assert.equal((await status()).issue, 'NOTIFICATION_UPGRADE');
      assert.equal((await save(telegram)).status, 409);
      assert.equal((await save()).status, 204);
      assert.equal((await db.query('SELECT channel_params FROM notification_settings'))[0].channel_params, '{"version":2}');
      assert.doesNotMatch(JSON.stringify(log.mock.calls.map(call => call.arguments)), /private|bark.test/);
    } finally {
      pending.resolve(Response.json({ code: 200 }));
      await service.close();
    }
  });
}
