'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { bindApplication } from '../../core/application.js';
import { startServer } from '../../index.js';
import { freshDatabase } from '../../test-support/database.js';
import { freshD1 } from '../../test-support/d1.js';

const password = 'test password';
const config = { BLOGROLL_ADMIN_PASSWORD: password };

for (const type of ['MYSQL', 'PG', 'D1']) {
  const source = type === 'D1' ? process.env.TEST_WRANGLER : process.env[`TEST_${type}_URL`];
  test(`${type} preserves page boundaries, deleted positions and publication revisions on reorder`, { skip: !source }, async t => {
    if (type === 'D1') return verifyOrder((await freshD1(t)).database);
    const { env } = await freshDatabase(t, source);
    const server = await startServer({ ...env, ...config });
    try {
      await verifyOrder(server.database);
    } finally {
      await server.close();
    }
  });
}

async function verifyOrder(database) {
  const app = bindApplication(database, config);
  const peer = bindApplication(database, config);
  const origin = 'https://example.org';
  const endpoint = '/api/admin/v1/';
  let cookie = '';
  const send = (method, path, body) => app.fetch(new Request(origin + path, {
    method, headers: { origin, cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }));
  const order = body => send('PATCH', endpoint + 'sites/order', body);
  const list = async () => (await send('GET', endpoint + 'sites?status=approved&limit=8')).json();
  const published = async () => {
    const [{ secret }] = await database.query('SELECT build_secret AS secret FROM installation_secrets');
    const result = await peer.fetch(new Request(origin + '/api/v1/sites', { headers: { authorization: 'Bearer ' + secret } }));
    return (await result.json()).map(row => Number(row.siteName));
  };
  assert.equal((await order({})).status, 401);
  const login = await send('POST', '/api/v1/login', { method: 'password', password });
  cookie = login.headers.get('set-cookie').split(';')[0];
  const ids = Array.from({ length: 9 }, (_, i) => i + 1);
  const grid = ['{% lg %}', ...ids.map(id => id + ' | https://example.com/' + id), '{% endlg %}'].join('\n');
  assert.equal((await send('POST', endpoint + 'sites/import', { source: grid })).status, 201);
  assert.deepEqual(await published(), ids);
  const { page, limit, sitesRevision, items } = await list();
  assert.equal(sitesRevision, 1);
  const input = { page, limit, sitesRevision, orderedIds: items.map(row => row.id) };
  assert.deepEqual(await (await order(input)).json(), { changedCount: 0, approvedListChanged: false, sitesRevision });
  for (const invalid of [{ page: 0 }, { limit: 101 }, { sitesRevision: -1 }, { orderedIds: [1, 1] }, { orderedIds: ['1'] }]) {
    assert.equal((await order({ ...input, ...invalid })).status, 400);
  }
  for (const orderedIds of [[1], ids.slice(1)]) assert.equal((await order({ ...input, orderedIds })).status, 409);
  const orderedIds = [1, 4, 7, 8, 2, 3, 5, 6];
  const results = await Promise.all([1, 2].map(() => order({ ...input, orderedIds })));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.deepEqual(await results.find(r => r.ok).json(), { changedCount: 7, approvedListChanged: true, sitesRevision: 2 });
  assert.equal((await results.find(r => !r.ok).json()).error.code, 'ORDER_CONFLICT');
  assert.deepEqual((await list()).items.map(row => row.id), orderedIds);
  assert.deepEqual(await published(), [...orderedIds, 9]);
  assert.equal((await send('DELETE', endpoint + 'site/4')).status, 200);
  const moved = [9, 1, 7, 8, 2, 3, 5, 6];
  assert.equal((await order({ ...input, orderedIds: moved, sitesRevision: 3 })).status, 200);
  assert.equal((await send('PATCH', endpoint + 'site/restore/4')).status, 200);
  assert.deepEqual(await published(), [9, 4, 1, 7, 8, 2, 3, 5, 6]);
  // Simulate an approval from the old release with a fallback ID tied at slot 2.
  await database.query('UPDATE sites SET sort_order = NULL WHERE id = 2');
  const legacy = await list();
  const reversed = legacy.items.map(row => row.id).reverse();
  assert.equal((await order({ ...input, orderedIds: reversed, sitesRevision: legacy.sitesRevision })).status, 200);
  assert.deepEqual(await published(), [...reversed, 6]);
}
