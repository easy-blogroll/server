'use strict';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { freshD1, wranglerConfig, wranglerEnv } from '../../test-support/d1.js';
import { checkD1Installation, readinessQueries } from '../../core/database/d1-readiness.js';
import { assertD1Ready } from '../../core/database/d1-adapter.js';

const readMigration = name => readFileSync(new URL(`../../drizzle/d1/${name}.sql`, import.meta.url), 'utf8');
const baseline = readMigration('0000_baseline');

function memory(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return db;
}

test('D1 readiness requires the Wrangler ledger, expected migration, tables and installation keys', async t => {
  const db = memory(t);
  const database = { binding: {
    prepare: sql => db.prepare(sql),
    batch: statements => statements.map(statement => ({ results: statement.all() })),
  } };
  await assert.rejects(assertD1Ready(database), /no such table: d1_migrations/);
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec(baseline);
  await assert.rejects(assertD1Ready(database), /no such table: notification_settings/);
  db.exec(readMigration('0002_notification_settings'));
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("INSERT INTO d1_migrations VALUES (1, '0000_admin_portal.sql')");
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("UPDATE d1_migrations SET name = '0000_baseline.sql'");
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("INSERT INTO d1_migrations VALUES (2, '0001_site_order.sql')");
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("INSERT INTO d1_migrations VALUES (3, '0002_notification_settings.sql')");
  await assert.rejects(assertD1Ready(database), /Unexpected schema for sites.sort_order/);
  db.exec(readMigration('0001_site_order'));
  db.exec('CREATE TABLE unrelated (id integer)');
  await assertD1Ready(database);
  assert.equal(db.prepare('SELECT notification_enabled FROM notification_settings').get().notification_enabled, 0);
  assert.throws(() => db.exec('INSERT INTO notification_settings (id) VALUES (2)'), /notification_settings_id_check/);
  db.exec('DELETE FROM notification_settings');
  await assert.rejects(assertD1Ready(database), /installation is incomplete/);
  db.exec('INSERT INTO notification_settings (id) VALUES (1)');
  db.exec('ALTER TABLE webhooks RENAME COLUMN url TO old_url');
  await assert.rejects(assertD1Ready(database), /Unexpected schema for webhooks.url/);
  db.exec('ALTER TABLE webhooks RENAME COLUMN old_url TO url');
  await assertD1Ready(database);
  db.exec('DROP INDEX sites_site_url_key');
  await assert.rejects(assertD1Ready(database), /incompatible D1 index sites_site_url_key/);
  db.exec('CREATE INDEX sites_site_url_key ON sites (site_url)');
  await assert.rejects(assertD1Ready(database), /incompatible D1 index sites_site_url_key/);
  db.exec('DROP INDEX sites_site_url_key');
  db.exec('CREATE UNIQUE INDEX sites_site_url_key ON sites (site_url)');
  db.exec('DELETE FROM admins');
  await assert.rejects(assertD1Ready(database), /installation is incomplete/);
  db.exec('DROP TABLE webhooks');
  await assert.rejects(assertD1Ready(database), /webhooks is missing/);
});

test('D1 migration preserves the ID order of approved sites including trash', t => {
  const db = memory(t);
  db.exec(baseline);
  db.exec(`INSERT INTO sites (site_name, site_description, site_url, favicon_url, is_approved, deleted_at)
    VALUES ('A', '', '/a', '', 1, NULL), ('B', '', '/b', '', 0, NULL),
           ('C', '', '/c', '', 1, 123), ('D', '', '/d', '', 0, 123)`);
  db.exec(readMigration('0001_site_order'));
  const rows = db.prepare('SELECT sort_order FROM sites ORDER BY id').all();
  assert.deepEqual(rows.map(row => row.sort_order), [1, null, 3, null]);
});

test('fresh D1 installations get independent keys and canonical base64url build secrets', t => {
  const keys = new Set();
  for (let i = 0; i < 2; i++) {
    const db = memory(t);
    db.exec(baseline);
    const { build_secret: secret, totp_encryption_key: key } = db.prepare('SELECT * FROM installation_secrets').get();
    assert.equal(key.byteLength, 32);
    assert.equal(Buffer.from(secret, 'base64url').length, 32);
    assert.equal(Buffer.from(secret, 'base64url').toString('base64url'), secret);
    const owner = db.prepare('SELECT * FROM admins').get();
    assert.equal(owner.id, 1);
    assert.equal(owner.webauthn_user_handle.byteLength, 32);
    keys.add(Buffer.from(owner.webauthn_user_handle).toString('base64url'));
    keys.add(secret);
    keys.add(Buffer.from(key).toString('base64url'));
  }
  assert.equal(keys.size, 6);
});

test('D1 enforces URL identity in the trash, byte limits, single-line names and account ownership', t => {
  const db = memory(t);
  db.exec(baseline);
  const insert = db.prepare('INSERT INTO sites(site_name, site_description, site_url, favicon_url) VALUES (?, ?, ?, ?)');
  insert.run('猫', 'blog', 'https://example.com/Path', 'https://example.com/icon');
  db.exec('UPDATE sites SET deleted_at = 1');
  assert.throws(() => insert.run('猫', 'blog', 'https://example.com/Path', 'https://example.com/icon'), /UNIQUE/);
  insert.run('猫', 'blog', 'https://example.com/path', 'https://example.com/icon');
  assert.throws(() => insert.run('A\u2028B', 'blog', 'new', 'icon'), /sites_site_name_check/);
  assert.throws(() => insert.run('猫', 'blog', '猫'.repeat(683), 'icon'), /sites_site_url_check/);
  assert.throws(() => insert.run('猫', 'blog', 'new', '猫'.repeat(683)), /sites_favicon_url_check/);

  db.exec(`INSERT INTO admin_sessions VALUES (randomblob(32), 1, 2000);
    INSERT INTO auth_flows (flow_id, admin_id, purpose, session_hash, challenge, expires_at)
      SELECT randomblob(32), 1, 'passkey_register', token_hash, randomblob(32), 2000 FROM admin_sessions;
    DELETE FROM admins;`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admin_sessions').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM auth_flows').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sites').get().n, 2);
  assert.throws(() => db.exec('INSERT INTO d1_assert VALUES (0)'), /d1_precondition/);
});

test('D1 preserves creation time when approving or deleting an imported site', t => {
  const db = memory(t);
  db.exec(baseline);
  db.exec(`INSERT INTO sites (site_name, site_description, site_url, favicon_url) VALUES ('Site', '', '/site', '');
    UPDATE sites SET is_approved = 1;`);
  const createdAt = () => db.prepare('SELECT created_at FROM sites').get().created_at;
  const initial = createdAt();
  assert.ok(Math.abs(Date.now() - initial) < 10_000);
  db.exec('UPDATE sites SET deleted_at = 1');
  assert.equal(createdAt(), initial);
});

test('Wrangler preserves the owner handle on repeated migrations and readiness rejects its loss', {
  skip: !process.env.TEST_WRANGLER && 'set TEST_WRANGLER',
}, async t => {
  const { database, migrate, state } = await freshD1(t);
  const result = execFileSync(process.env.TEST_WRANGLER, [
    'd1', 'execute', 'DB', '--local', '--persist-to', state, '--config', wranglerConfig,
    '--json', '--command', readinessQueries.join('; '),
  ], { env: wranglerEnv, encoding: 'utf8', timeout: 30000 });
  checkD1Installation(JSON.parse(result).map(statement => statement.results));
  const owner = async () => (await database.query('SELECT id, hex(webauthn_user_handle) AS handle FROM admins'))[0];
  await assertD1Ready(database);
  const initial = await owner();
  assert.equal(initial.id, 1);
  assert.match(initial.handle, /^[A-F0-9]{64}$/);
  assert.match((await migrate()).stdout, /No migrations to apply/);
  assert.deepEqual(await owner(), initial);
  await database.query('DELETE FROM admins');
  await assert.rejects(assertD1Ready(database), /installation is incomplete/);
});
