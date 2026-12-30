'use strict';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { migrate } from '../../core/database/migrate.js';
import { assertDatabaseReady } from '../../core/database/readiness.js';
import { freshDatabase } from '../../test-support/database.js';

const live = { skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL' };

test('PostgreSQL distinguishes missing schema, schema grants, database CREATE and hidden tables', live, async t => {
  const { env } = await freshDatabase(t, process.env.TEST_PG_URL);
  const db = openDatabase({ ...databaseConfig(env), schemaName: 'links' });
  const role = 'diagnostics_' + randomUUID().replaceAll('-', '');
  try {
    await db.query(`CREATE ROLE ${role}`);
    try {
      await db.withConnection(async connection => {
        const restricted = { ...connection, withConnection: work => work(connection) };
        const sql = connection.query;
        await sql(`SET ROLE ${role}`);
        try {
          await assert.rejects(assertDatabaseReady(restricted), /schema "links" is missing.*db:migrate/);
          await assert.rejects(migrate(restricted), /schema "links" is missing.*CREATE on the database/);
          await db.query('CREATE SCHEMA links');
          await assert.rejects(assertDatabaseReady(restricted), /schema "links".*Grant USAGE/);
          await assert.rejects(migrate(restricted), /schema "links".*Grant USAGE/);
          await db.query(`GRANT USAGE ON SCHEMA links TO ${role}`);
          await assert.rejects(migrate(restricted), /schema "links".*Grant CREATE on this schema/);
          await db.query(`GRANT CREATE ON SCHEMA links TO ${role}`);
          await migrate(db);
          await db.query(`GRANT SELECT ON ALL TABLES IN SCHEMA links TO ${role}`);
          for (const table of ['__drizzle_migrations', 'sites']) {
            await db.query(`REVOKE SELECT ON links.${table} FROM ${role}`);
            await assert.rejects(assertDatabaseReady(restricted), new RegExp(`"links"\\."${table}".*Grant SELECT`));
            await db.query(`GRANT SELECT ON links.${table} TO ${role}`);
          }
          await assertDatabaseReady(restricted);
        } finally {
          await sql('RESET ROLE');
        }
      });
    } finally {
      await db.query(`DROP OWNED BY ${role}`);
      await db.query(`DROP ROLE ${role}`);
    }
  } finally {
    await db.close();
  }
});

test('PostgreSQL identifies the schema with incompatible migration history', live, async t => {
  const { env } = await freshDatabase(t, process.env.TEST_PG_URL);
  const db = openDatabase({ ...databaseConfig(env), schemaName: 'links' });
  try {
    await migrate(db);
    await db.query('UPDATE links.__drizzle_migrations SET created_at = 1');
    await assert.rejects(migrate(db), /"links".*history does not match.*Check/);
    await assert.rejects(assertDatabaseReady(db), /"links".*history does not match.*Check/);
  } finally {
    await db.close();
  }
});
