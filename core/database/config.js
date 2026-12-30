'use strict';

const COMMON_FIELDS = { HOST: 'host', PORT: 'port', USER: 'user', PASSWORD: 'password' };
const ENGINES = {
  mysql: { prefix: 'MYSQL', fields: { ...COMMON_FIELDS, DATABASE: 'database' } },
  postgres: { prefix: 'PG', fields: { ...COMMON_FIELDS, DATABASE: 'database' } },
};

// Never ignore options that could change transport or authentication requirements.
const SECURITY_OPTIONS = new Set([
  'ca', 'cert', 'key', 'clientcert', 'clientkey', 'checkserveridentity', 'rejectunauthorized',
  'channelbinding', 'enablechannelbinding', 'requireauth', 'requirepeer', 'uselibpqcompat',
  'allowpublickeyretrieval', 'serverpublickey', 'trustservercertificate', 'allowcleartextpasswords',
  'passfile', 'password', 'password1', 'password2', 'password3', 'auth', 'authplugins', 'secureauth',
  'enablecleartextplugin', 'authswitchhandler', 'insecureauth', 'passwordsha1',
]);

function isSecurityOption(name) {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return SECURITY_OPTIONS.has(key) || /ssl|tls|^(gss|krb|scram|encrypt|verify|authentication|oauth)/.test(key);
}

function optionLabel(name) {
  return /^[a-zA-Z0-9_.-]{1,64}$/.test(name) ? name : '[invalid name]';
}

export function databaseConfig(env) {
  let dialect;
  let schemaName = env.PG_SCHEMA;
  const options = {};

  function select(engine) {
    if (dialect && dialect !== engine) throw new Error('Conflicting database engines');
    dialect = engine;
  }

  function assign(field, value) {
    if (field === 'port') {
      value = Number(value);
      if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error('Invalid database port');
    }
    if (field in options && options[field] !== value) throw new Error(`Conflicting database ${field}`);
    options[field] = value;
  }

  if (env.DATABASE_URL) {
    const url = URL.parse(env.DATABASE_URL);
    if (!url) throw new Error('Invalid database URL');
    const engine = url.protocol.replace(':', '').replace(/^postgresql$/, 'postgres');
    if (!Object.hasOwn(ENGINES, engine)) throw new Error('Unsupported database engine');
    select(engine);
    if (url.hash) throw new Error('Unexpected database URL fragment');
    for (const [name, value] of url.searchParams) {
      if (engine === 'postgres' && name === 'schema') {
        if (schemaName !== undefined && schemaName !== value) throw new Error('Conflicting database schema');
        schemaName = value;
        continue;
      }
      if (name === 'channel_binding' && engine === 'postgres' && value === 'require') {
        options.enableChannelBinding = true;
      } else if (name !== 'sslmode' || !['require', 'verify-full'].includes(value)) {
        if (name === 'schema' || isSecurityOption(name)) {
          throw new Error(`Unsupported database URL option: ${optionLabel(name)}`);
        }
        console.warn(`Ignoring unknown database URL option: ${optionLabel(name)}`);
        continue;
      }
      options.ssl = engine === 'mysql' ? { rejectUnauthorized: true, verifyIdentity: true } : { rejectUnauthorized: true };
    }
    assign('host', url.hostname.replace(/^\[|\]$/g, ''));
    if (url.port) assign('port', url.port);
    if (url.username) assign('user', decodeURIComponent(url.username));
    if (url.password) assign('password', decodeURIComponent(url.password));
    if (url.pathname.length > 1) assign('database', decodeURIComponent(url.pathname.slice(1)));
  }

  for (const [engine, { prefix, fields }] of Object.entries(ENGINES)) {
    for (const [key, field] of Object.entries(fields)) {
      const value = env[`${prefix}_${key}`];
      if (value === undefined) continue;
      select(engine);
      assign(field, value);
    }
  }
  if (schemaName !== undefined) {
    select('postgres');
    if (typeof schemaName !== 'string' || !/^[a-z_][a-z0-9_-]{0,62}$/.test(schemaName)
      || schemaName.startsWith('pg_') || schemaName === 'information_schema') {
      throw new Error('Invalid PostgreSQL schema name');
    }
  }
  if (!options.host || !options.database || !options.user) throw new Error('Database host, database name and user are required');
  // A cold caching_sha2_password login needs the server's RSA key without TLS.
  if (dialect === 'mysql' && env.NODE_ENV !== 'production' && !options.ssl
    && ['localhost', '127.0.0.1', '::1'].includes(options.host)) {
    options.allowPublicKeyRetrieval = true;
  }
  return dialect === 'postgres' ? { dialect, options, schemaName: schemaName ?? 'public' } : { dialect, options };
}
