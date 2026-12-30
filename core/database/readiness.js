'use strict';

import { getTableName } from 'drizzle-orm';
import pg from 'pg';
import mysqlJournal from '../../drizzle/mysql/meta/_journal.json' with { type: 'json' };
import postgresHashes from '../../drizzle/postgres/hashes.json' with { type: 'json' };
import postgresJournal from '../../drizzle/postgres/meta/_journal.json' with { type: 'json' };
import * as mysqlSchema from './mysql-schema.js';
import * as postgresSchema from './postgres-schema.js';

export const migrationLedger = '__drizzle_migrations';

const journals = { mysql: mysqlJournal, postgres: postgresJournal };
const schemas = { mysql: mysqlSchema, postgres: postgresSchema };
const retryInstruction = 'Run db:migrate against this database before starting the service.';

export function projectTables(dialect) {
  return Object.values(schemas[dialect]).map(getTableName);
}

function tableName(db, name) {
  return db.dialect === 'postgres'
    ? `${pg.escapeIdentifier(db.schemaName)}.${pg.escapeIdentifier(name)}`
    : name;
}

export function ledgerName(db) {
  return tableName(db, migrationLedger);
}

export async function checkPostgresSchema(db, { migrating = false } = {}) {
  const target = pg.escapeIdentifier(db.schemaName);
  const [access] = await db.query(`SELECT n.oid IS NOT NULL AS present,
    has_schema_privilege(n.oid, 'USAGE') AS usable,
    has_schema_privilege(n.oid, 'CREATE') AS writable,
    has_database_privilege(current_database(), 'CREATE') AS can_create_schema
    FROM (SELECT ?::text AS name) target
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = target.name`, [db.schemaName]);
  if (!access.present && !migrating) {
    throw new Error(`PostgreSQL schema ${target} is missing. Check PG_SCHEMA or run db:migrate to create it.`);
  }
  if (access.present && !access.usable) {
    throw new Error(`PostgreSQL schema ${target} is inaccessible. Grant USAGE on this schema to the database role.`);
  }
  if (migrating && access.present && !access.writable) {
    throw new Error(`Cannot migrate PostgreSQL schema ${target}. Grant CREATE on this schema to the database role.`);
  }
  if (migrating && !access.present && !access.can_create_schema) {
    throw new Error(`PostgreSQL schema ${target} is missing. Create it and grant USAGE and CREATE on the schema, or grant CREATE on the database to the database role.`);
  }
  return access.present;
}

export async function listTables(db) {
  if (db.dialect === 'mysql') {
    return db.query(`SELECT table_name AS name, table_schema AS namespace FROM information_schema.tables
      WHERE table_type = 'BASE TABLE' AND table_schema = DATABASE()`);
  }
  // information_schema.tables hides tables when the role has no grants.
  const rows = await db.query(`SELECT c.relname AS name, n.nspname AS namespace,
    has_table_privilege(c.oid, 'SELECT') AS readable FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ? AND c.relkind IN ('r', 'p')`, [db.schemaName]);
  const required = new Set([migrationLedger, ...projectTables('postgres')]);
  return rows.map(({ name, namespace, readable }) => {
    if (!readable && required.has(name)) {
      throw new Error(`Cannot read PostgreSQL table ${tableName(db, name)}. Grant SELECT to the database role.`);
    }
    return { name, namespace };
  });
}

export function hasMigrationLedger(db, tables) {
  return tables.some(({ name, namespace }) => name === migrationLedger &&
    (db.dialect !== 'postgres' || namespace === db.schemaName));
}

export function migrationHistory(db) {
  return db.query(`SELECT hash, created_at FROM ${ledgerName(db)} ORDER BY created_at`);
}

export async function installationState(db) {
  const [row] = await db.query(`SELECT (SELECT id FROM ${tableName(db, 'settings')} WHERE id = 1) AS settings_id,
    (SELECT id FROM ${tableName(db, 'admins')} WHERE id = 1) AS admin_id,
    (SELECT id FROM ${tableName(db, 'installation_secrets')} WHERE id = 1) AS installation_id`);
  return { admin: row.admin_id === 1, settings: row.settings_id === 1, secrets: row.installation_id === 1 };
}

export async function assertDatabaseReady(database) {
  const { dialect } = database;
  if (dialect === 'postgres') await checkPostgresSchema(database);
  const target = dialect === 'postgres' ? ` in PostgreSQL schema ${pg.escapeIdentifier(database.schemaName)}` : '';
  const tables = await listTables(database);
  if (!hasMigrationLedger(database, tables)) throw new Error(`Database migrations are missing${target}. ${retryInstruction}`);

  const history = await migrationHistory(database);
  if (dialect === 'postgres' && postgresJournal.entries.some(({ when, tag }, index) =>
    history[index] && (Number(history[index].created_at) !== when || history[index].hash !== postgresHashes[tag]))) {
    throw new Error(`Database migrations are incomplete${target}. Migration history does not match this release. Check the configured schema and release version.`);
  }
  if (!journals[dialect].entries.every(({ when }, index) => Number(history[index]?.created_at) === when)) {
    throw new Error(`Database migrations are incomplete${target}. ${retryInstruction}`);
  }
  for (const table of projectTables(dialect)) {
    if (!tables.some(({ name }) => name === table)) {
      throw new Error(`Required database table ${table} is missing${target}. ${retryInstruction}`);
    }
  }
  const installation = await installationState(database);
  if (!installation.settings || !installation.secrets || !installation.admin) {
    throw new Error(`Database installation is incomplete${target}. ${retryInstruction}`);
  }
}
