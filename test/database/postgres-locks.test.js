'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { migrate } from '../../core/database/migrate.js';
import { assertDatabaseReady } from '../../core/database/readiness.js';
import { freshPostgresSchemas } from '../../test-support/database.js';

const postgres = { skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL' };

function migrateWithLockTimeout(database) {
  return migrate({
    withConnection: work => database.withConnection(async db => {
      // Fail before the pool's 10s idle eviction can release a leaked lock.
      await db.query('SET lock_timeout = \'5s\'');
      return work(db);
    }),
  });
}

async function withMigrationLocked(database, inspect) {
  const acquired = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const first = migrate({
    withConnection: work => database.withConnection(db => work({
      ...db,
      async query(statement, params) {
        const rows = await db.query(statement, params);
        if (statement.includes('pg_advisory_lock(')) {
          acquired.resolve(db.connection.processID);
          await resume.promise;
        }
        return rows;
      },
    })),
  });
  try {
    const holder = await Promise.race([acquired.promise, first]);
    assert.ok(holder, 'migration should acquire an advisory lock');
    await inspect(holder);
  } finally {
    resume.resolve();
    await first;
  }
}

test('PostgreSQL serializes concurrent migrations of the same schema', postgres, async t => {
  const { blogA } = await freshPostgresSchemas(t);
  const db = openDatabase(databaseConfig(blogA));
  try {
    let second;
    await withMigrationLocked(db, async holder => {
      second = migrateWithLockTimeout(db);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const waiting = await Promise.race([second, db.query(`
          SELECT pid FROM pg_locks
          WHERE locktype = 'advisory' AND NOT granted AND ? = ANY(pg_blocking_pids(pid))
        `, [holder])]);
        assert.ok(waiting, 'second migration bypassed the lock');
        if (waiting.length) return;
        await delay(10);
      }
      assert.fail('no migration waiting on the first session');
    });
    await second;
    await assertDatabaseReady(db);
  } finally {
    await db.close();
  }
});

test('PostgreSQL migrates another schema while the first migration holds its lock', postgres, async t => {
  const { blogA, blogB } = await freshPostgresSchemas(t);
  const first = openDatabase(databaseConfig(blogA));
  const second = openDatabase(databaseConfig(blogB));
  try {
    await withMigrationLocked(first, async () => {
      await migrateWithLockTimeout(second);
      await assertDatabaseReady(second);
    });
    await assertDatabaseReady(first);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
