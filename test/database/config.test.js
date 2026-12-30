'use strict';

import assert from 'node:assert/strict';
import test from 'node:test';
import { databaseConfig } from '../../core/database/config.js';

test('prefixed connection settings and equivalent URL fields can be combined', () => {
  assert.deepEqual(databaseConfig({
    DATABASE_URL: 'postgresql://owner:p%40ss@[::1]:5433/blogroll?sslmode=verify-full',
    PG_HOST: '::1', PG_PORT: '5433', PG_PASSWORD: 'p@ss', PG_DATABASE: 'blogroll',
  }), {
    dialect: 'postgres',
    schemaName: 'public',
    options: { host: '::1', database: 'blogroll', port: 5433, user: 'owner', password: 'p@ss', ssl: { rejectUnauthorized: true } },
  });
  for (const mode of ['require', 'verify-full']) {
    assert.deepEqual(databaseConfig({ DATABASE_URL: `mysql://owner@db/blogroll?sslmode=${mode}` }).options.ssl,
      { rejectUnauthorized: true, verifyIdentity: true });
  }
  assert.deepEqual(databaseConfig({ MYSQL_HOST: 'db', MYSQL_USER: 'user', MYSQL_DATABASE: 'schema' }), {
    dialect: 'mysql', options: { host: 'db', database: 'schema', user: 'user' },
  });
});

test('only PostgreSQL defaults to public when no schema is supplied', () => {
  for (const env of [
    { PG_HOST: 'db', PG_USER: 'owner', PG_DATABASE: 'app' },
    { DATABASE_URL: 'postgres://owner@db/app' },
  ]) {
    assert.deepEqual(databaseConfig(env), {
      dialect: 'postgres', schemaName: 'public', options: { host: 'db', user: 'owner', database: 'app' },
    });
  }
  assert.deepEqual(databaseConfig({ DATABASE_URL: 'mysql://owner@db/app' }), {
    dialect: 'mysql', options: { host: 'db', user: 'owner', database: 'app' },
  });
});

test('PG_SCHEMA selects PostgreSQL independently of the required database name', () => {
  const env = { PG_HOST: 'db', PG_USER: 'owner', PG_SCHEMA: 'links' };
  assert.throws(() => databaseConfig(env), /database name/);
  for (const config of [
    { ...env, PG_DATABASE: 'app' },
    { DATABASE_URL: 'postgres://owner@db/app', PG_SCHEMA: 'links' },
  ]) {
    assert.deepEqual(databaseConfig(config), {
      dialect: 'postgres', schemaName: 'links', options: { host: 'db', user: 'owner', database: 'app' },
    });
  }
  assert.throws(() => databaseConfig({ DATABASE_URL: 'mysql://owner@db/app', PG_SCHEMA: 'links' }), /Conflicting database engines/);
});

test('PostgreSQL URL schema is decoded separately from driver options and works with TLS', () => {
  for (const config of [
    { DATABASE_URL: 'postgres://owner@db/app?schema=blog%5Flinks&sslmode=require' },
    { DATABASE_URL: 'postgresql://owner@db/app?sslmode=verify-full&schema=blog_links', PG_SCHEMA: 'blog_links' },
  ]) {
    assert.deepEqual(databaseConfig(config), {
      dialect: 'postgres', schemaName: 'blog_links',
      options: { host: 'db', user: 'owner', database: 'app', ssl: { rejectUnauthorized: true } },
    });
  }
});

test('PG_SCHEMA and decoded URL schema enforce the same identifier and reserved name rules', () => {
  const DATABASE_URL = 'postgres://owner@db/app';
  for (const config of [
    schema => ({ DATABASE_URL, PG_SCHEMA: schema }),
    schema => ({ DATABASE_URL: DATABASE_URL + '?schema=' + encodeURIComponent(schema) }),
  ]) {
    for (const schema of ['_', 'blogroll-test', '_links2', 'public', 'pg', 'information_schema2', 'a'.repeat(63)]) {
      assert.equal(databaseConfig(config(schema)).schemaName, schema);
    }
    for (const schema of [
      '', 'a'.repeat(64), '2links', 'Links', '友链', '-links', 'a.b', 'a,b', 'a b', 'a\n', '"links"',
      'pg_', 'pg_catalog', 'pg_links', 'information_schema',
    ]) {
      assert.throws(() => databaseConfig(config(schema)), /Invalid PostgreSQL schema name/, JSON.stringify(schema));
    }
  }
  assert.throws(() => databaseConfig({ DATABASE_URL: DATABASE_URL + '?schema=pg%5Fcatalog' }), /Invalid PostgreSQL schema name/);
});

test('URL schema rejects conflicting values and is unavailable for MySQL', () => {
  const DATABASE_URL = 'postgres://owner@db/app?schema=links';
  assert.equal(databaseConfig({ DATABASE_URL: DATABASE_URL + '&schema=%6Cinks', PG_SCHEMA: 'links' }).schemaName, 'links');
  assert.throws(() => databaseConfig({ DATABASE_URL, PG_SCHEMA: 'public' }), /Conflicting database schema/);
  assert.throws(() => databaseConfig({ DATABASE_URL, PG_SCHEMA: 'other' }), /Conflicting database schema/);
  assert.throws(() => databaseConfig({ DATABASE_URL: DATABASE_URL + '&schema=other' }), /Conflicting database schema/);
  assert.throws(() => databaseConfig({ DATABASE_URL: 'mysql://owner@db/app?schema=links' }), /Unsupported database URL option/);
});

test('MYSQL_SCHEMA neither supplies a database name nor selects MySQL', () => {
  const env = { MYSQL_HOST: 'db', MYSQL_USER: 'owner', MYSQL_SCHEMA: 'old' };
  assert.throws(() => databaseConfig(env), /database name/);
  assert.equal(databaseConfig({ ...env, MYSQL_DATABASE: 'app' }).options.database, 'app');
  for (const DATABASE_URL of ['mysql://owner@db/app', 'postgres://owner@db/app']) {
    assert.deepEqual(databaseConfig({ DATABASE_URL, MYSQL_SCHEMA: 'old' }), databaseConfig({ DATABASE_URL }));
  }
});

test('complete MySQL and PostgreSQL settings work independently and reject mixed engines', () => {
  const mysql = {
    MYSQL_HOST: 'db', MYSQL_PORT: '3308', MYSQL_USER: 'owner', MYSQL_PASSWORD: 'p@ss', MYSQL_DATABASE: 'app',
  };
  const postgres = {
    PG_HOST: 'db', PG_PORT: '5433', PG_USER: 'owner', PG_PASSWORD: 'p@ss', PG_DATABASE: 'app', PG_SCHEMA: 'links',
  };
  const options = { host: 'db', user: 'owner', password: 'p@ss', database: 'app' };
  assert.deepEqual(databaseConfig(mysql), { dialect: 'mysql', options: { ...options, port: 3308 } });
  assert.deepEqual(databaseConfig(postgres), {
    dialect: 'postgres', schemaName: 'links', options: { ...options, port: 5433 },
  });
  assert.throws(() => databaseConfig({ ...mysql, ...postgres }), /Conflicting database engines/);
});

test('both engines reject each conflicting URL and environment field', () => {
  for (const [prefix, protocol] of [['MYSQL', 'mysql'], ['PG', 'postgresql']]) {
    const DATABASE_URL = `${protocol}://owner:p%40ss@db:1234/app`;
    for (const field of ['host', 'port', 'user', 'password', 'database']) {
      const key = `${prefix}_${field.toUpperCase()}`;
      const env = { DATABASE_URL, [key]: field === 'port' ? '5678' : 'other' };
      assert.throws(() => databaseConfig(env), new RegExp(`Conflicting database ${field}`), key);
    }
  }
});

test('legacy MYSQL_DB_* and PG_DB_* variables are ignored', () => {
  for (const prefix of ['MYSQL', 'PG']) {
    const legacy = {
      [`${prefix}_DB_HOST`]: 'old',
      [`${prefix}_DB_USER`]: 'old',
      [`${prefix}_DB_DATABASE`]: 'old',
      [`${prefix}_DB_SCHEMA`]: 'old',
      [`${prefix}_DB_PASSWORD`]: 'old',
      [`${prefix}_DB_PORT`]: '3307',
    };
    assert.throws(() => databaseConfig(legacy), /required/);
    for (const env of [
      { DATABASE_URL: 'mysql://owner@db/app' },
      { DATABASE_URL: 'postgres://owner@db/app' },
      { MYSQL_HOST: 'db', MYSQL_USER: 'owner', MYSQL_DATABASE: 'app' },
      { PG_HOST: 'db', PG_USER: 'owner', PG_DATABASE: 'app', PG_SCHEMA: 'links' },
    ]) {
      assert.deepEqual(databaseConfig({ ...env, ...legacy }), databaseConfig(env));
    }
  }
});

test('MySQL RSA key retrieval is limited to local development without TLS', () => {
  for (const env of [
    { DATABASE_URL: 'mysql://owner:pass@localhost/blogroll' },
    { DATABASE_URL: 'mysql://owner@[::1]:3306/blogroll', NODE_ENV: 'development' },
    { MYSQL_HOST: '127.0.0.1', MYSQL_USER: 'owner', MYSQL_DATABASE: 'blogroll' },
  ]) assert.equal(databaseConfig(env).options.allowPublicKeyRetrieval, true);

  for (const env of [
    { DATABASE_URL: 'mysql://owner@localhost/blogroll', NODE_ENV: 'production' },
    { DATABASE_URL: 'mysql://owner@localhost/blogroll?sslmode=verify-full' },
    { DATABASE_URL: 'mysql://owner@localhost.example.com/blogroll' },
    { DATABASE_URL: 'mysql://owner@192.168.1.1/blogroll' },
    { DATABASE_URL: 'postgres://owner@localhost/blogroll' },
  ]) assert.equal(databaseConfig(env).options.allowPublicKeyRetrieval, undefined);
});

test('rejects unsupported, ambiguous and incomplete database configuration before startup', () => {
  for (const env of [
    {}, { DATABASE_URL: 'invalid' }, { DATABASE_URL: 'file:///db' }, { PG_PORT: '2.5' }, { MYSQL_HOST: 'db', PG_USER: 'u' },
    { DATABASE_URL: 'mysql://u@db/app', MYSQL_DATABASE: 'other' },
    { DATABASE_URL: 'mysql://u@db/app?allowPublicKeyRetrieval=true' },
    { DATABASE_URL: 'postgres://u@db/app?sslmode=disable' }, { DATABASE_URL: 'mysql://u@db/app#fragment' },
  ]) assert.throws(() => databaseConfig(env));
});

test('PostgreSQL passes channel_binding through without choosing a binding policy', () => {
  const base = 'postgresql://owner@db/app?schema=links';
  for (const mode of ['require', 'prefer', 'disable', '', 'future']) {
    const { options, schemaName } = databaseConfig({ DATABASE_URL: base + '&sslmode=require&channel_binding=' + mode });
    assert.equal(schemaName, 'links');
    assert.deepEqual(options, {
      host: 'db', database: 'app', user: 'owner', ssl: { rejectUnauthorized: true }, channel_binding: mode,
    });
  }
  assert.equal(databaseConfig({ DATABASE_URL: base + '&channel_binding=require' }).options.ssl, undefined);
  assert.equal(Object.hasOwn(databaseConfig({ DATABASE_URL: base }).options, 'channel_binding'), false);
});

test('unknown URL parameters warn safely and do not stop parsing on either engine', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  for (const engine of ['mysql', 'postgres']) {
    const DATABASE_URL = engine + '://owner:secret@db/app?application_name=secret&bad%0Asecret=secret&sslmode=require';
    const config = databaseConfig({ DATABASE_URL });
    assert.equal(config.options.ssl.rejectUnauthorized, true);
    assert.equal(Object.hasOwn(config.options, 'application_name'), false);
  }
  assert.equal(warn.mock.callCount(), 4);
  for (const [index, { arguments: args }] of warn.mock.calls.entries()) {
    if (index % 2 === 0) assert.match(args.join(' '), /application_name/);
    assert.doesNotMatch(args.join(' '), /secret|owner|[\r\n]/);
  }
});

test('invalid or unsupported security and engine options identify the parameter without exposing values', () => {
  for (const engine of ['postgres', 'mysql']) {
    for (const option of [
      'sslmode=secret',
      'allowPublicKeyRetrieval=true', 'sslrootcert=secret', 'ssl=false', 'rejectUnauthorized=false',
      'tlsVersion=secret', 'require_auth=secret', 'gssencmode=secret', 'enableChannelBinding=false',
      'enableCleartextPlugin=secret', 'authSwitchHandler=secret', 'insecureAuth=secret', 'passwordSha1=secret',
      ...(engine === 'mysql' ? ['schema=secret', 'channel_binding=require'] : ['schema=-secret']),
    ]) {
      const DATABASE_URL = engine + '://owner:secret@db/app?' + option;
      assert.throws(() => databaseConfig({ DATABASE_URL }), error => {
        assert.ok(error.message.includes(option.split('=')[0]), error.message);
        assert.doesNotMatch(error.message, /secret|owner/);
        return true;
      }, option);
    }
  }
});
