'use strict';

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { migrate } from '../../core/database/migrate.js';
import { assertDatabaseReady, migrationHistory, migrationLedger, projectTables } from '../../core/database/readiness.js';
import { freshDatabase } from '../../test-support/database.js';

const migrations = new URL('../../drizzle/postgres/', import.meta.url);
const qualifiedName = /(?:"(?:[^"]|"")+"|[a-z_][\w$]*)\s*\.\s*["a-z_]/i;
const schemaCommand = /\b(?:(?:create|alter|drop|set)\s+schema\b|set\s+(?:(?:local|session)\s+)?(?:search_path\b|"search_path"))/i;

test('PostgreSQL migrations use the schema selected by the migration runner', () => {
  const files = readdirSync(migrations).filter(name => name.endsWith('.sql'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const sql = readFileSync(new URL(file, migrations), 'utf8')
      .replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
    assert.doesNotMatch(sql, qualifiedName, file);
    assert.doesNotMatch(sql, schemaCommand, file);
  }
});

test('the migration guard catches schema-qualified foreign key targets', () => {
  assert.match('REFERENCES "public"."admins"("id")', qualifiedName);
  assert.match('REFERENCES custom_schema . admins(id)', qualifiedName);
  assert.doesNotMatch('REFERENCES "admins"("id")', qualifiedName);
});

test('the migration guard catches quoted and unquoted search_path changes', () => {
  assert.match('SET LOCAL "search_path" TO public', schemaCommand);
  assert.match('SET SESSION search_path = public', schemaCommand);
  assert.doesNotMatch('SET LOCAL "search_path_suffix" TO public', schemaCommand);
});

const live = { skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL' };

async function freshPostgres(t) {
  const url = new URL(process.env.TEST_PG_URL);
  url.searchParams.set('schema', 'blogroll');
  const { env } = await freshDatabase(t, url.href);
  return openDatabase(databaseConfig(env));
}

async function assertTables(database, names) {
  const rows = await database.query(`SELECT schemaname, tablename FROM pg_tables
    WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`);
  assert.deepEqual(rows.map(row => row.schemaname + '.' + row.tablename).sort(),
    names.map(name => 'blogroll.' + name).sort());
}

test('PostgreSQL creates the configured schema and preserves the installation on repeat migrations', live, async t => {
  const database = await freshPostgres(t);
  try {
    assert.deepEqual(await database.query('SELECT current_schema() AS name'), [{ name: null }]);
    await migrate(database);
    await assertTables(database, [migrationLedger, ...projectTables('postgres')]);
    await assertDatabaseReady(database);
    const history = await migrationHistory(database);
    const secrets = () => database.query('SELECT build_secret, totp_encryption_key FROM blogroll.installation_secrets');
    const before = await secrets();

    await migrate(database);
    await assertDatabaseReady(database);
    assert.deepEqual(await migrationHistory(database), history);
    const after = await secrets();
    assert.equal(after.length, 1);
    assert.ok(after[0].build_secret === before[0].build_secret);
    assert.ok(after[0].totp_encryption_key.equals(before[0].totp_encryption_key));
  } finally {
    await database.close();
  }
});

test('PostgreSQL keeps both ends of every foreign key in the configured schema', live, async t => {
  const database = await freshPostgres(t);
  try {
    await migrate(database);
    const keys = await database.query(`SELECT fk.conname,
      child.relnamespace::regnamespace::text AS child_schema,
      parent.relnamespace::regnamespace::text AS parent_schema
      FROM pg_constraint fk
      JOIN pg_class child ON child.oid = fk.conrelid
      JOIN pg_class parent ON parent.oid = fk.confrelid
      WHERE fk.contype = 'f'`);
    assert.equal(keys.length, 6);
    for (const key of keys) {
      assert.equal(key.child_schema, 'blogroll', key.conname);
      assert.equal(key.parent_schema, 'blogroll', key.conname);
    }
  } finally {
    await database.close();
  }
});

test('PostgreSQL rolls back failed DDL and retries after a conflicting view is removed', live, async t => {
  const database = await freshPostgres(t);
  try {
    await database.query('CREATE SCHEMA blogroll');
    await database.query('CREATE VIEW blogroll.webhooks AS SELECT 1 AS id');
    await assert.rejects(migrate(database), error => error.cause?.code === '42P07');
    await assertTables(database, [migrationLedger]);
    assert.deepEqual(await migrationHistory(database), []);

    await database.query('DROP VIEW blogroll.webhooks');
    await migrate(database);
    await assertTables(database, [migrationLedger, ...projectTables('postgres')]);
    await assertDatabaseReady(database);
  } finally {
    await database.close();
  }
});

for (const table of ['blogroll_schema_migrations', 'blogroll_migration_lock', 'webhooks']) {
  test(`PostgreSQL rejects incompatible ${table} only in the configured schema and preserves its rows`, live, async t => {
    const database = await freshPostgres(t);
    try {
      await database.query('CREATE SCHEMA blogroll');
      await database.query(`CREATE TABLE blogroll.${table} (legacy_value text)`);
      await database.query(`INSERT INTO blogroll.${table} VALUES ('original')`);

      await assert.rejects(migrate(database), /pre-Drizzle installation/);
      await assertTables(database, [table]);
      assert.deepEqual(await database.query(`SELECT * FROM blogroll.${table}`), [{ legacy_value: 'original' }]);

      await database.query(`ALTER TABLE blogroll.${table} SET SCHEMA public`);
      await migrate(database);
      await assertDatabaseReady(database);
      assert.deepEqual(await database.query(`SELECT * FROM public.${table}`), [{ legacy_value: 'original' }]);
    } finally {
      await database.close();
    }
  });
}
