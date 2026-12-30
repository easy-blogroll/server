'use strict';

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { freshD1 } from '../../test-support/d1.js';
import { assertD1Ready } from '../../core/database/d1-adapter.js';

const readMigration = name => readFileSync(new URL(`../../drizzle/d1/${name}.sql`, import.meta.url), 'utf8');
const baseline = readMigration('0000_admin_portal');

function memory(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return db;
}

test('D1 readiness requires the Wrangler ledger, expected migration, tables and installation keys', async t => {
  const db = memory(t);
  const database = { query: sql => db.prepare(sql).all() };
  await assert.rejects(assertD1Ready(database), /ledger is missing/);
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec(baseline);
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("INSERT INTO d1_migrations VALUES (1, '0000_baseline.sql')");
  await assert.rejects(assertD1Ready(database), /history is incomplete/);
  db.exec("UPDATE d1_migrations SET name = '0000_admin_portal.sql'");
  db.exec(readMigration('0001_credential_state'));
  db.exec("INSERT INTO d1_migrations VALUES (2, '0001_credential_state.sql')");
  await assertD1Ready(database);
  db.exec('DELETE FROM admins');
  await assert.rejects(assertD1Ready(database), /installation is incomplete/);
  db.exec('DROP TABLE webhooks');
  await assert.rejects(assertD1Ready(database), /webhooks is missing/);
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
  const { database, migrate } = await freshD1(t);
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
