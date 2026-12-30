'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import hashes from '../../drizzle/postgres/hashes.json' with { type: 'json' };
import journal from '../../drizzle/postgres/meta/_journal.json' with { type: 'json' };
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { migrate } from '../../core/database/migrate.js';
import { startServer } from '../../index.js';
import { freshPostgresSchemas } from '../../test-support/database.js';

test('PostgreSQL readiness hashes match the SQL files used by Drizzle', () => {
  const migrationsFolder = fileURLToPath(new URL('../../drizzle/postgres/', import.meta.url));
  const migrations = readMigrationFiles({ migrationsFolder });
  assert.deepEqual(hashes, Object.fromEntries(journal.entries.map(({ tag }, index) => [tag, migrations[index].hash])));
});

test('PostgreSQL startup accepts later migrations but rejects a changed hash at a required timestamp', {
  skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
}, async t => {
  const { publicEnv: env } = await freshPostgresSchemas(t);
  const config = { ...env, PG_SCHEMA: 'blogroll', BLOGROLL_AUTO_MIGRATE: 'false' };
  const db = openDatabase(databaseConfig(config));
  try {
    await migrate(db);
    await db.query(`INSERT INTO blogroll.__drizzle_migrations (hash, created_at)
      SELECT 'future', MAX(created_at) + 1 FROM blogroll.__drizzle_migrations`);
    const service = await startServer(config);
    await service.close();

    await db.query('UPDATE blogroll.__drizzle_migrations SET hash = ? WHERE created_at = ?',
      ['changed', journal.entries[0].when]);
    await assert.rejects(async () => {
      const restarted = await startServer(config);
      await restarted.close();
    }, /"blogroll".*history does not match/);
  } finally {
    await db.close();
  }
});

for (const state of ['missing', 'empty']) {
  test(`PostgreSQL startup without automatic migration leaves the ${state} schema untouched`, {
    skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
  }, async t => {
    const { publicEnv: env } = await freshPostgresSchemas(t);
    const db = openDatabase(databaseConfig(env));
    try {
      if (state === 'empty') await db.query('CREATE SCHEMA blogroll');
      // Include empty schemas and relations outside the target, including public.
      const objects = () => db.query(`SELECT n.nspname, c.relname
        FROM pg_namespace n LEFT JOIN pg_class c ON c.relnamespace = n.oid
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
        ORDER BY n.nspname, c.relname`);
      const before = await objects();
      await assert.rejects(async () => {
        const service = await startServer({ ...env, PG_SCHEMA: 'blogroll', BLOGROLL_AUTO_MIGRATE: 'false' });
        await service.close();
      }, /db:migrate/);
      assert.deepEqual(await objects(), before);
    } finally {
      await db.close();
    }
  });
}

test('PostgreSQL startup rejects a missing target table even when public has the same table', {
  skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
}, async t => {
  const { publicEnv: env } = await freshPostgresSchemas(t);
  const config = { ...env, PG_SCHEMA: 'blogroll', BLOGROLL_AUTO_MIGRATE: 'false' };
  const db = openDatabase(databaseConfig(config));
  try {
    await migrate(db);
    await db.query('ALTER TABLE blogroll.webhooks SET SCHEMA public');
    await assert.rejects(async () => {
      const service = await startServer(config);
      await service.close();
    }, /Required database table webhooks is missing in PostgreSQL schema "blogroll"/);
    assert.deepEqual(await db.query("SELECT schemaname FROM pg_tables WHERE tablename = 'webhooks'"),
      [{ schemaname: 'public' }]);
  } finally {
    await db.close();
  }
});
