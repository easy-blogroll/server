'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { freshDatabase } from '../../test-support/database.js';

function freshPostgres(t) {
  const url = new URL(process.env.TEST_PG_URL);
  url.searchParams.delete('schema');
  return freshDatabase(t, url.href);
}

test('PostgreSQL defaults to public when opening a pool directly', async () => {
  const database = openDatabase({ dialect: 'postgres', options: {} });
  try {
    assert.equal(database.schemaName, 'public');
  } finally {
    await database.close();
  }
});

for (const [source, schema] of [['default', 'public'], ['PG_SCHEMA', 'blogroll'], ['URL', 'select'], ['URL', 'blogroll-test']]) {
  test(`PostgreSQL uses the ${source} schema ${schema} and UTC for queries and transactions`, {
    skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
  }, async t => {
    const { env, root } = await freshPostgres(t);
    const url = new URL(env.DATABASE_URL);
    await root.query(`ALTER DATABASE ${url.pathname.slice(1)} SET timezone = 'Asia/Shanghai'`);
    if (source === 'URL') url.searchParams.set('schema', schema);
    if (source === 'PG_SCHEMA') env.PG_SCHEMA = schema;
    const database = openDatabase(databaseConfig({ ...env, DATABASE_URL: url.href }));
    try {
      if (schema !== 'public') await database.query(`CREATE SCHEMA "${schema}"`);
      const statement = "SELECT current_schema() AS name, current_setting('TimeZone') AS zone";
      const expected = [{ name: schema, zone: 'UTC' }];
      assert.deepEqual(await database.query(statement), expected);
      await database.transaction(async ({ orm, query }) => {
        assert.deepEqual(await query(statement), expected);
        assert.deepEqual((await orm.execute(statement)).rows, expected);
      });
    } finally {
      await database.close();
    }
  });
}

test('PostgreSQL never falls back to public when the configured schema or table is missing', {
  skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
}, async t => {
  const { env } = await freshPostgres(t);
  const database = openDatabase(databaseConfig({ ...env, PG_SCHEMA: 'blogroll' }));
  try {
    await database.query('CREATE TABLE public.sites AS SELECT 1 AS id');
    assert.deepEqual(await database.query('SELECT id FROM public.sites'), [{ id: 1 }]);
    await assert.rejects(database.query('SELECT id FROM sites'), { code: '42P01' });

    await database.query('CREATE SCHEMA blogroll');
    await assert.rejects(database.query('SELECT id FROM sites'), { code: '42P01' });

    await database.query('CREATE TABLE blogroll.sites AS SELECT 2 AS id');
    assert.deepEqual(await database.query('SELECT id FROM sites'), [{ id: 2 }]);
  } finally {
    await database.close();
  }
});

test('PostgreSQL reapplies the configured schema and UTC after replacing a pooled connection', {
  skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
}, async t => {
  const { env, root } = await freshPostgres(t);
  const name = new URL(env.DATABASE_URL).pathname.slice(1);
  await root.query(`ALTER DATABASE ${name} SET timezone = 'Asia/Shanghai'`);
  let pool;
  const database = openDatabase(databaseConfig({ ...env, PG_SCHEMA: 'blogroll' }), {
    onPool(value) { pool = value; },
  });
  try {
    await database.query('CREATE SCHEMA blogroll');
    const statement = `SELECT pg_backend_pid() AS pid, current_schema() AS schema,
      current_setting('TimeZone') AS zone`;
    const [before] = await database.query(statement);
    const client = await pool.connect();
    client.release(true);
    const [after] = await database.query(statement);

    assert.notEqual(after.pid, before.pid);
    for (const session of [before, after]) {
      assert.equal(session.schema, 'blogroll');
      assert.equal(session.zone, 'UTC');
    }
  } finally {
    await database.close();
  }
});
