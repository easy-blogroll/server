'use strict';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openDatabase } from '../../core/database/adapter.js';
import { databaseConfig } from '../../core/database/config.js';
import { startServer } from '../../index.js';
import { migrateDatabase } from '../../scripts/db-migrate.js';
import { freshDatabase } from '../../test-support/database.js';

async function withLogin(admin, env, work) {
  const url = new URL(env.DATABASE_URL);
  const role = 'blogroll_' + randomUUID().replaceAll('-', '');
  url.username = role;
  url.password = randomUUID();
  await admin.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER PASSWORD '${url.password}'`);
  try {
    await work(role, { ...env, DATABASE_URL: url.href });
  } finally {
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE ${role}`);
  }
}

test('PostgreSQL uses one login for migration, startup, writes and restart with only schema grants', {
  skip: !process.env.TEST_PG_URL && 'set TEST_PG_URL',
}, async t => {
  const source = new URL(process.env.TEST_PG_URL);
  source.searchParams.set('schema', 'links');
  const { env } = await freshDatabase(t, source.href);
  const config = databaseConfig(env);
  const admin = openDatabase(config);
  try {
    await admin.query('CREATE SCHEMA links');
    await withLogin(admin, env, async (role, appEnv) => {
      await admin.query(`GRANT ALL PRIVILEGES ON SCHEMA links TO ${role}`);
      await migrateDatabase(appEnv);
      const service = await startServer(appEnv);
      try {
        const db = service.database;
        const access = await db.query(`SELECT current_user AS role, current_schema() AS name,
          has_database_privilege(current_database(), 'CREATE') AS can_create`);
        assert.deepEqual(access, [{ role, name: 'links', can_create: false }]);
        await db.query(`INSERT INTO sites (site_name, site_description, site_url, favicon_url)
          VALUES ('Example', 'About', 'https://example.com/', 'https://example.com/icon')`);
        await db.query('UPDATE sites SET is_approved = true');
      } finally {
        await service.close();
      }

      const restarted = await startServer(appEnv);
      try {
        const [{ build_secret: secret }] = await restarted.database.query('SELECT build_secret FROM installation_secrets');
        const response = await fetch(`http://127.0.0.1:${restarted.server.address().port}/api/v1/sites`, {
          headers: { authorization: 'Bearer ' + secret },
        });
        assert.equal(response.status, 200);
        const sites = await response.json();
        assert.equal(sites.length, 1);
        assert.equal(sites[0].siteUrl, 'https://example.com/');
      } finally {
        await restarted.close();
      }
    });
  } finally {
    await admin.close();
  }
});
