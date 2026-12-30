'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';

function createPool(t, params) {
  let pool;
  const db = openDatabase(databaseConfig({ DATABASE_URL: 'postgres://owner:secret@db/app?' + params }), {
    onPool(value) { pool = value; },
  });
  t.after(() => db.close());
  return pool;
}

test('ordinary TLS leaves authentication to the default pg client', t => {
  assert.equal(createPool(t, 'sslmode=require').Client, pg.Client);
});

for (const [method, message] of [
  ['authenticationCleartextPassword'],
  ['authenticationMD5Password', { salt: Buffer.alloc(4) }],
  ['authenticationSASL', { mechanisms: ['SCRAM-SHA-256'] }],
  ['authenticationSASLFinal', { data: 'v=YWJj' }],
  ['authenticationOk'],
]) {
  test('channel_binding rejects ' + method + ' before sending credentials or acquiring the connection', async t => {
    const pool = createPool(t, 'channel_binding=require');
    const password = t.mock.fn(() => 'secret');
    pool.options.password = password;
    let connection;
    t.mock.method(pool.Client.prototype, 'connect', function(callback) {
      connection = this.connection;
      t.mock.method(connection, 'connect', () => {});
      pg.Client.prototype.connect.call(this, callback);
      connection.stream.authorized = true;
      connection.emit(method, message);
      connection.emit('readyForQuery', { status: 'I' });
    });
    await assert.rejects(pool.connect(), /channel_binding/);
    assert.equal(password.mock.callCount(), 0);
    assert.equal(connection.stream.destroyed, true);
    assert.equal(pool.totalCount, 0);
  });
}

for (const outcome of ['unauthorized TLS', 'missing proof', 'bad proof', 'verified']) {
  test('channel_binding with PLUS and ' + outcome, async t => {
    const pool = createPool(t, 'channel_binding=require');
    const client = new pool.Client(pool.options);
    const { connection } = client;
    t.mock.method(connection, 'connect', () => {});
    connection.stream.authorized = outcome !== 'unauthorized TLS';
    connection.stream.getPeerCertificate = () => ({});
    const initial = t.mock.method(connection, 'sendSASLInitialResponseMessage', () => {});
    const connecting = client.connect();
    connection.emit('authenticationSASL', { mechanisms: ['SCRAM-SHA-256', 'SCRAM-SHA-256-PLUS'] });
    if (!connection.stream.authorized) {
      await assert.rejects(connecting, /channel_binding/);
      assert.equal(initial.mock.callCount(), 0);
      return;
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(initial.mock.calls[0].arguments[0], 'SCRAM-SHA-256-PLUS');
    if (outcome !== 'missing proof') {
      // Stand in for the completed challenge exchange and let pg check the final message.
      Object.assign(client.saslSession, { message: 'SASLResponse', serverSignature: 'YWJj' });
      connection.emit('authenticationSASLFinal', { data: outcome === 'verified' ? 'v=YWJj' : 'v=ZGVm' });
      if (outcome === 'bad proof') assert.equal(connection.stream.destroyed, true);
    }
    connection.emit('readyForQuery', { status: 'I' });
    if (outcome === 'verified') {
      assert.equal(await connecting, client);
      connection.stream.destroy();
    } else {
      await assert.rejects(connecting, outcome === 'missing proof' ? /channel_binding/ : /signature does not match/);
      assert.equal(connection.stream.destroyed, true);
    }
  });
}
