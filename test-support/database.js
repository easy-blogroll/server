'use strict';

import { randomUUID } from 'node:crypto';
import { databaseConfig } from '../core/database/config.js';
import { openDatabase } from '../core/database/adapter.js';

export async function freshDatabase(t, source) {
  const root = openDatabase(databaseConfig({ DATABASE_URL: source }));
  const name = 'blogroll_test_' + randomUUID().replaceAll('-', '');
  try {
    await root.query('CREATE DATABASE ' + name + (root.dialect === 'postgres' ? " ENCODING 'UTF8' LOCALE 'C' TEMPLATE template0" : ''));
  } catch (error) {
    await root.close();
    throw error;
  }
  t.after(async () => {
    try {
      await root.query('DROP DATABASE ' + name);
    } finally {
      await root.close();
    }
  });
  const url = new URL(source);
  url.pathname = '/' + name;
  return { env: { DATABASE_URL: url.href, HOST: '127.0.0.1', PORT: '0' }, root };
}

export async function freshPostgresSchemas(t, source = process.env.TEST_PG_URL) {
  const url = new URL(source);
  url.searchParams.delete('schema');
  const { env } = await freshDatabase(t, url.href);
  return {
    publicEnv: env,
    blogA: { ...env, PG_SCHEMA: 'blog_a' },
    blogB: { ...env, PG_SCHEMA: 'blog_b' },
  };
}
