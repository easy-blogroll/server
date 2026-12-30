'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { adminRoutes } from '../../core/admin/routes.js';
import { bindApplication } from '../../core/service.js';
import { freshD1 } from '../../test-support/d1.js';

const origin = 'https://owner.example';
const admin = '/api/admin/v1';
const password = 'admin password';

test('admin routes read JSON before database work and ignore bodies on single-site actions and logout', async () => {
  const stop = new Error('before transaction');
  const handle = adminRoutes({}, { adminPassword: password, prepare: () => { throw stop; } });
  for (const [method, path, json] of [
    ['PATCH', admin + '/site/approve/1', false],
    ['PATCH', admin + '/site/restore/bad', false],
    ['DELETE', admin + '/site?ids=1', false],
    ['POST', '/api/v1/logout', false],
    ['POST', '/api/v1/login/passkey/options', true],
    ['POST', admin + '/site/approve', true],
    ['PATCH', admin + '/site/restore', true],
    ['PATCH', admin + '/site/restore/1/extra', true],
    ['PATCH', admin + '/passkeys/1', true],
    ['PATCH', admin + '/webhooks/1', true],
  ]) {
    const request = new Request(origin + path, { method, headers: { origin, 'content-type': 'application/json' }, body: '{' });
    await assert.rejects(handle(request, new URL(request.url).pathname), stop);
    assert.equal(request.bodyUsed, json, path);
  }
});

test('protected actions authenticate before reporting malformed input and preserve renewal on errors', {
  skip: !process.env.TEST_WRANGLER && 'set TEST_WRANGLER to the Wrangler executable',
}, async t => {
  const { database } = await freshD1(t);
  let now = Date.now();
  const app = bindApplication(database, { BLOGROLL_ADMIN_PASSWORD: password }, { now: () => now });
  const request = (method, path, cookie = '', body) => app.fetch(new Request(origin + path, {
    method, headers: { origin, cookie, 'content-type': 'application/json' }, body,
  }));
  const signedIn = await request('POST', '/api/v1/login', '', JSON.stringify({ method: 'password', password }));
  const cookie = signedIn.headers.get('set-cookie').split(';')[0];
  async function check(method, path, session, body, code) {
    const response = await request(method, admin + path, session, body);
    assert.equal((await response.json()).error.code, code, path);
  }
  await check('PATCH', '/site/restore', '', '{', 'UNAUTHENTICATED');
  await check('PATCH', '/unknown', '', '{', 'UNAUTHENTICATED');
  now += 29 * 60000;
  await check('PATCH', '/site/restore', cookie, '{', 'INVALID_JSON');
  now += 29 * 60000;
  await check('PATCH', '/site/restore/bad', cookie, '{', 'INVALID_FORMAT');
  now += 29 * 60000;
  assert.equal((await request('GET', admin + '/session', cookie)).status, 204);
  await check('PATCH', '/unknown', cookie, '{', 'INVALID_JSON');
  await check('PATCH', '/unknown', cookie, '{}', 'NOT_FOUND');
  await check('DELETE', '/site/approve', cookie, undefined, 'NOT_FOUND');
  await check('DELETE', '/site/purge/1', cookie, undefined, 'NOT_FOUND');
  await check('DELETE', '/webhooks/01', cookie, undefined, 'NOT_FOUND');
});
