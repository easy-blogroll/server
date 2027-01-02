'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import mysqlHashes from '../../drizzle/mysql/hashes.json' with { type: 'json' };
import postgresHashes from '../../drizzle/postgres/hashes.json' with { type: 'json' };
import mysqlJournal from '../../drizzle/mysql/meta/_journal.json' with { type: 'json' };
import postgresJournal from '../../drizzle/postgres/meta/_journal.json' with { type: 'json' };
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { migrate } from '../../core/database/migrate.js';
import { assertDatabaseReady, ledgerName, migrationHistory } from '../../core/database/readiness.js';
import { startServer } from '../../index.js';
import { freshDatabase, freshPostgresSchemas } from '../../test-support/database.js';

for (const [dialect, journal, hashes] of [['mysql', mysqlJournal, mysqlHashes], ['postgres', postgresJournal, postgresHashes]]) {
  test(`${dialect} readiness hashes match the SQL files used by Drizzle`, () => {
    const migrationsFolder = fileURLToPath(new URL(`../../drizzle/${dialect}/`, import.meta.url));
    const migrations = readMigrationFiles({ migrationsFolder });
    assert.deepEqual(hashes, Object.fromEntries(journal.entries.map(({ tag }, index) => [tag, migrations[index].hash])));
  });
}

for (const type of ['MYSQL', 'PG']) {
  const source = process.env[`TEST_${type}_URL`];
  test(`${type} upgrades the baseline and backfills only approved sites including trash`, { skip: !source }, async t => {
    const { env } = await freshDatabase(t, source);
    const db = openDatabase(databaseConfig(env));
    try {
      await migrate(db);
      const [baseline] = await migrationHistory(db);
      await db.query('ALTER TABLE sites DROP COLUMN sort_order');
      await assert.rejects(assertDatabaseReady(db), /Unexpected schema for sites.sort_order/);
      await db.query('DROP TABLE notification_settings');
      await db.query(`DELETE FROM ${ledgerName(db)} WHERE created_at > ?`, [baseline.created_at]);
      await assert.rejects(assertDatabaseReady(db), /migrations are incomplete/);
      await db.query(`INSERT INTO sites (site_name, site_description, site_url, favicon_url, is_approved, deleted_at)
        VALUES ('A', '', '/a', '', true, NULL), ('B', '', '/b', '', false, NULL),
               ('C', '', '/c', '', true, CURRENT_TIMESTAMP), ('D', '', '/d', '', false, CURRENT_TIMESTAMP)`);
      await migrate(db);
      await assertDatabaseReady(db);
      const orders = () => db.query('SELECT sort_order FROM sites ORDER BY id');
      assert.deepEqual((await orders()).map(row => row.sort_order), [1, null, 3, null]);
      await db.query('UPDATE sites SET sort_order = 4 WHERE id = 1');
      await migrate(db);
      assert.deepEqual((await orders()).map(row => row.sort_order), [4, null, 3, null]);
    } finally {
      await db.close();
    }
  });

  test(`${type} refuses an earlier deployment and preserves its webhook configuration`, { skip: !source }, async t => {
    const { env } = await freshDatabase(t, source);
    const db = openDatabase(databaseConfig(env));
    try {
      await migrate(db);
      await db.query('INSERT INTO webhooks (name, url) VALUES (?, ?)', ['Previous target', 'https://example.test/hook']);
      await db.query(`UPDATE ${ledgerName(db)} SET created_at = 1`);
      await assert.rejects(migrate(db), /history does not match/);
      await assert.rejects(assertDatabaseReady(db), /migrations are incomplete/);
      assert.deepEqual(await db.query('SELECT name FROM webhooks'), [{ name: 'Previous target' }]);
    } finally {
      await db.close();
    }
  });
}

test('PG confines a damaged migration history to its own schema during migration and startup', {
  skip: !process.env.TEST_PG_URL,
}, async t => {
  const { publicEnv, blogA, blogB } = await freshPostgresSchemas(t);
  const db = openDatabase(databaseConfig(blogA));
  try {
    await migrate(db);
    const expected = await migrationHistory(db);
    await db.query('UPDATE blog_a.__drizzle_migrations SET hash = ?', ['changed']);
    const damaged = await migrationHistory(db);
    assert.notDeepEqual(damaged, expected);

    for (const env of [publicEnv, blogB]) {
      const service = await startServer(env);
      try {
        assert.deepEqual(await migrationHistory(service.database), expected);
        await migrate(service.database);
        assert.deepEqual(await migrationHistory(service.database), expected);
      } finally {
        await service.close();
      }
    }

    await assert.rejects(migrate(db), /history does not match/);
    await assert.rejects(async () => {
      const service = await startServer({ ...blogA, BLOGROLL_AUTO_MIGRATE: 'false' });
      await service.close();
    }, /"blog_a".*history does not match/);
    assert.deepEqual(await migrationHistory(db), damaged);
  } finally {
    await db.close();
  }
});

test('PG validates the configured ledger even when public comes first in search_path', {
  skip: !process.env.TEST_PG_URL,
}, async t => {
  const { env } = await freshDatabase(t, process.env.TEST_PG_URL);
  const db = openDatabase({ ...databaseConfig(env), schemaName: 'select' });
  try {
    await migrate(db);
    const expected = await migrationHistory(db);
    await db.query('CREATE TABLE public.__drizzle_migrations AS TABLE "select".__drizzle_migrations');
    await db.query('UPDATE public.__drizzle_migrations SET created_at = 1');
    await db.transaction(async tx => {
      await tx.query('SET LOCAL search_path = public, "select"');
      assert.deepEqual(await migrationHistory(tx), expected);
    });
    await migrate(db);
    await assertDatabaseReady(db);
  } finally {
    await db.close();
  }
});
