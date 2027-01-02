'use strict';

import assert from 'node:assert/strict';
import { freshDatabase } from '../../test-support/database.js';
import test from 'node:test';
import { startServer } from '../../index.js';
import { databaseConfig } from '../../core/database/config.js';
import { openDatabase } from '../../core/database/adapter.js';
import { migrate } from '../../core/database/migrate.js';
import { assertDatabaseReady, hasMigrationLedger, listTables, migrationHistory } from '../../core/database/readiness.js';

for (const type of ['MYSQL', 'PG']) {
  const source = process.env[`TEST_${type}_URL`];
  test(`${type} rejects old data, migrates before listening and preserves data on restart`, {
    skip: !source && `set TEST_${type}_URL to a server with CREATE DATABASE permission`,
  }, async t => {
    const { root, env } = await freshDatabase(t, source);
    const db = openDatabase(databaseConfig(env));
    try {
      await assert.rejects(assertDatabaseReady(db), /Database migrations are missing/);
      await db.query('CREATE TABLE sites (legacy integer)');
      await db.query('INSERT INTO sites VALUES (1)');
      await assert.rejects(migrate(db), /reinitialize/);
      assert.deepEqual(await db.query('SELECT legacy FROM sites'), [{ legacy: 1 }]);
      assert.equal(hasMigrationLedger(db, await listTables(db)), false);
      await db.query('DROP TABLE sites');
      const peers = await Promise.allSettled([startServer(env), startServer(env)]);
      const services = peers.filter(peer => peer.status === 'fulfilled').map(peer => peer.value);
      let history;
      let owner;
      try {
        const failed = peers.find(peer => peer.status === 'rejected');
        if (failed) throw failed.reason;
        const [first] = services;
        const response = await fetch(`http://127.0.0.1:${first.server.address().port}/missing`);
        assert.equal(response.status, 404);
        assert.equal((await response.json()).error.code, 'NOT_FOUND');
        history = await migrationHistory(db);
        assert.equal(history.length, 3);
        assert.match(history[0].hash, /^[a-f0-9]{64}$/);

        const save = (site, favicon = site) => db.query(
          'INSERT INTO sites (site_name, site_description, site_url, favicon_url) VALUES (?, ?, ?, ?)',
          ['Site', 'About', new URL(site).href, favicon],
        );
        await save('https://EXAMPLE.com');
        await db.query('UPDATE sites SET deleted_at = CURRENT_TIMESTAMP');
        await assert.rejects(save('https://example.com/'));
        await save('https://example.com/zh');
        await save('https://example.com/ZH');
        const limit = 'https://example.com/'.padEnd(2048, 'a');
        await save(limit);
        await assert.rejects(save(limit + 'a'));
        await assert.rejects(save('https://example.com/long-icon', limit + 'a'));

        [owner] = await db.query('SELECT * FROM admins');
        assert.deepEqual(Object.keys(owner).sort(), ['id', 'webauthn_user_handle']);
        assert.equal(owner.id, 1);
        assert.equal(owner.webauthn_user_handle.length, 32);
        await assert.rejects(db.query('UPDATE admins SET id = 2'));
        await db.query('INSERT INTO admin_sessions (admin_id, token_hash, expires_at) VALUES (1, ?, CURRENT_TIMESTAMP)', [Buffer.alloc(32)]);
        await assert.rejects(db.query(`INSERT INTO auth_flows (flow_id, admin_id, purpose, expires_at)
          VALUES (?, 1, 'passkey_login', CURRENT_TIMESTAMP)`, [Buffer.alloc(32)]));
        assert.equal((await db.query('SELECT * FROM settings'))[0].webhooks_enabled, undefined);
      } finally {
        await Promise.all(services.map(service => service.close()));
      }
      if (type === 'PG') {
        const [{ pid }] = await db.query('SELECT pg_backend_pid() AS pid');
        const lost = Promise.withResolvers();
        const log = t.mock.method(console, 'error', lost.resolve);
        await root.query('SELECT pg_terminate_backend(?)', [pid]);
        try {
          assert.equal(await Promise.race([lost.promise, new Promise((_, reject) => {
            setTimeout(() => reject(new Error('Idle client error was not handled')), 3000).unref();
          })]), 'PostgreSQL discarded an idle database connection');
        } finally {
          log.mock.restore();
        }
      }
      const restarted = await startServer(env);
      try {
        assert.deepEqual(await migrationHistory(db), history);
        assert.equal((await db.query('SELECT id FROM sites')).length, 4);
        assert.deepEqual((await db.query('SELECT * FROM admins'))[0], owner);
      } finally {
        await restarted.close();
      }
      await db.query('DELETE FROM admins');
      assert.deepEqual(await db.query('SELECT admin_id FROM admin_sessions'), []);
      await assert.rejects(assertDatabaseReady(db), /installation is incomplete/);
      await assert.rejects(migrate(db), /installation is incomplete/);
      await db.query('DROP TABLE webhooks');
      await assert.rejects(assertDatabaseReady(db), /webhooks/);
    } finally {
      await db.close();
    }
  });
}

test('concurrent MySQL migrations leave pooled connections available for DDL', {
  skip: !process.env.TEST_MYSQL_URL && 'set TEST_MYSQL_URL to a server with CREATE DATABASE permission',
}, async t => {
  const { env } = await freshDatabase(t, process.env.TEST_MYSQL_URL);
  const db = openDatabase(databaseConfig(env));
  try {
    // Eight cold starts share a pool of five connections.
    await Promise.all(Array.from({ length: 8 }, () => migrate(db)));
    assert.equal((await migrationHistory(db)).length, 3);
  } finally {
    await db.close();
  }
});

for (const type of ['MYSQL', 'PG']) {
  const source = process.env[`TEST_${type}_URL`];
  test(`${type} upgrades an existing blog without replacing the notification settings on restart`, { skip: !source }, async t => {
    const { env } = await freshDatabase(t, source);
    const db = openDatabase(databaseConfig(env));
    try {
      await migrate(db);
      const [owner] = await db.query('SELECT * FROM admins');
      const history = await migrationHistory(db);
      await db.query('DROP TABLE notification_settings');
      await db.query('DELETE FROM __drizzle_migrations WHERE hash = ?', [history[2].hash]);
      await assert.rejects(assertDatabaseReady(db), /migrations are incomplete/);
      await migrate(db);
      assert.deepEqual(await db.query('SELECT * FROM admins'), [owner]);
      const [defaults] = await db.query('SELECT * FROM notification_settings');
      assert.equal(Boolean(defaults.notification_enabled), false);
      assert.equal(defaults.channel_params, null);
      await assert.rejects(db.query('INSERT INTO notification_settings (id) VALUES (2)'));
      await db.query("UPDATE notification_settings SET notification_channel = 'bark'");
      await migrate(db);
      assert.deepEqual(await db.query('SELECT notification_channel FROM notification_settings'), [{ notification_channel: 'bark' }]);
    } finally {
      await db.close();
    }
  });

  test(`${type} preserves unrelated tables and never repairs damaged installations`, { skip: !source }, async t => {
    const { env } = await freshDatabase(t, source);
    const db = openDatabase(databaseConfig(env));
    try {
      await db.query('CREATE TABLE unrelated (value integer)');
      await db.query('INSERT INTO unrelated VALUES (42)');
      await migrate(db);
      assert.deepEqual(await db.query('SELECT value FROM unrelated'), [{ value: 42 }]);
      await db.query('ALTER TABLE webhooks ADD COLUMN unexpected int');
      await assert.rejects(migrate(db), /Unexpected columns in webhooks/);
      await assert.rejects(assertDatabaseReady(db), /Unexpected columns in webhooks/);
      await db.query('ALTER TABLE webhooks DROP COLUMN unexpected');
      await db.query('ALTER TABLE webhooks RENAME COLUMN url TO old_url');
      await assert.rejects(migrate(db), /Unexpected schema for webhooks.url/);
      await db.query('ALTER TABLE webhooks RENAME COLUMN old_url TO url');
      await db.query('DELETE FROM notification_settings');
      await assert.rejects(assertDatabaseReady(db), /Missing notification settings/);
      await assert.rejects(migrate(db), /Missing notification settings/);
      await db.query('INSERT INTO notification_settings (id) VALUES (1)');
      for (const table of ['admins', 'settings', 'installation_secrets']) await db.query('DELETE FROM ' + table);
      await assert.rejects(migrate(db), /installation is incomplete/);
      assert.deepEqual(await db.query('SELECT id FROM installation_secrets'), []);
      await db.query(type === 'PG' ? 'ALTER TABLE sites DROP CONSTRAINT sites_site_url_key' : 'ALTER TABLE sites DROP INDEX sites_site_url_key');
      await assert.rejects(migrate(db), /Missing constraint sites.sites_site_url_key/);
      await db.query('DROP TABLE webhooks');
      await assert.rejects(migrate(db), /webhooks is missing/);
      assert.deepEqual(await db.query('SELECT value FROM unrelated'), [{ value: 42 }]);
    } finally {
      await db.close();
    }
  });
}

test('MySQL refuses partial DDL after an interruption, including on retry', {
  skip: !process.env.TEST_MYSQL_URL,
}, async t => {
  const { env } = await freshDatabase(t, process.env.TEST_MYSQL_URL);
  const db = openDatabase(databaseConfig(env));
  try {
    await db.query('CREATE VIEW auth_flows AS SELECT 1 AS id');
    await assert.rejects(migrate(db), error => error.cause?.code === 'ER_TABLE_EXISTS_ERROR');
    await db.query('DROP VIEW auth_flows');
    assert.deepEqual(await migrationHistory(db), []);
    await assert.rejects(migrate(db), /Incomplete installation/);
    assert.deepEqual(await db.query('SELECT id FROM admins'), []);
    assert.deepEqual(await migrationHistory(db), []);
  } finally {
    await db.close();
  }
});
