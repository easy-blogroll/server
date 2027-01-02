'use strict';

import pg from 'pg';
import { checkColumns, restore } from './structure.js';
import mysqlSnapshot from '../../drizzle/mysql/meta/0000_snapshot.json' with { type: 'json' };
import postgresSnapshot from '../../drizzle/postgres/meta/0000_snapshot.json' with { type: 'json' };
import mysqlSiteOrder from '../../drizzle/mysql/meta/0001_snapshot.json' with { type: 'json' };
import postgresSiteOrder from '../../drizzle/postgres/meta/0001_snapshot.json' with { type: 'json' };
import mysqlNotifications from '../../drizzle/mysql/meta/0002_snapshot.json' with { type: 'json' };
import postgresNotifications from '../../drizzle/postgres/meta/0002_snapshot.json' with { type: 'json' };
import mysqlHashes from '../../drizzle/mysql/hashes.json' with { type: 'json' };
import mysqlJournal from '../../drizzle/mysql/meta/_journal.json' with { type: 'json' };
import postgresHashes from '../../drizzle/postgres/hashes.json' with { type: 'json' };
import postgresJournal from '../../drizzle/postgres/meta/_journal.json' with { type: 'json' };

export const migrationLedger = '__drizzle_migrations';

const snapshots = { mysql: [mysqlSnapshot, mysqlSiteOrder, mysqlNotifications], postgres: [postgresSnapshot, postgresSiteOrder, postgresNotifications] };
const hashes = { mysql: mysqlHashes, postgres: postgresHashes };
const journals = { mysql: mysqlJournal, postgres: postgresJournal };
const retryInstruction = 'Run db:migrate against this database before starting the service.';

export function projectTables(dialect) {
  return Object.values(snapshots[dialect].at(-1).tables).map(table => table.name);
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

export async function installationState(db, notifications = true) {
  const notificationId = notifications ? `(SELECT id FROM ${tableName(db, 'notification_settings')} WHERE id = 1)` : '1';
  const [row] = await db.query(`SELECT (SELECT id FROM ${tableName(db, 'settings')} WHERE id = 1) AS settings_id,
    (SELECT id FROM ${tableName(db, 'admins')} WHERE id = 1) AS admin_id,
    ${notificationId} AS notification_id,
    (SELECT id FROM ${tableName(db, 'installation_secrets')} WHERE id = 1) AS installation_id`);
  return { notifications: row.notification_id === 1, admin: row.admin_id === 1, settings: row.settings_id === 1, secrets: row.installation_id === 1 };
}

export async function assertDatabaseReady(database) {
  const { dialect } = database;
  if (dialect === 'postgres') await checkPostgresSchema(database);
  const target = dialect === 'postgres' ? ` in PostgreSQL schema ${pg.escapeIdentifier(database.schemaName)}` : '';
  const tables = await listTables(database);
  if (!hasMigrationLedger(database, tables)) throw new Error(`Database migrations are missing${target}. ${retryInstruction}`);

  const history = await migrationHistory(database);
  const entries = journals[dialect].entries;
  if (entries.some(({ when, tag }, index) =>
    Number(history[index]?.created_at) !== when || history[index].hash !== hashes[dialect][tag])) {
    throw new Error(`Database migrations are incomplete${target}. Migration history does not match this release. Check the configured schema and release version. ${restore}`);
  }
  await assertInstallation(database, tables, entries.length, history.length > entries.length);
}

async function readColumns(db, names) {
  if (db.dialect === 'mysql') {
    return db.query(`SELECT table_name AS relation, column_name AS name,
      IF(column_type = 'tinyint(1)', 'boolean', column_type) AS type, collation_name AS collation,
      is_nullable = 'NO' AS required, column_key = 'PRI' AS pk
      FROM information_schema.columns WHERE table_schema = DATABASE()
      AND table_name IN (${names.map(() => '?').join(',')})`, names);
  }
  return db.query(`SELECT c.relname AS relation, a.attname AS name,
    replace(format_type(a.atttypid, a.atttypmod), 'character varying', 'varchar') AS type,
    co.collname AS collation, a.attnotnull AS required,
    EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS pk
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_collation co ON co.oid = a.attcollation
    WHERE n.nspname = ? AND c.relname = ANY(?::text[]) AND a.attnum > 0 AND NOT a.attisdropped`,
  [db.schemaName, names]);
}

export async function assertInstallation(db, tables, version, allowExtra = false) {
  const target = db.dialect === 'postgres' ? ` in PostgreSQL schema ${pg.escapeIdentifier(db.schemaName)}` : '';
  const snapshot = snapshots[db.dialect][version - 1];
  if (!snapshot) throw new Error('Missing Drizzle snapshot for this migration version.');
  const expected = Object.values(snapshot.tables);
  for (const table of expected) {
    if (!tables.some(({ name }) => name === table.name)) {
      throw new Error(`Required database table ${table.name} is missing${target}. ${restore}`);
    }
  }
  const names = expected.map(table => table.name);
  const columns = await readColumns(db, names);
  // PostgreSQL's information_schema hides constraints from SELECT-only roles.
  const constraints = db.dialect === 'mysql'
    ? await db.query(`SELECT table_name AS relation, constraint_name AS name
      FROM information_schema.table_constraints WHERE table_schema = DATABASE()
      AND table_name IN (${names.map(() => '?').join(',')}) AND enforced = 'YES'`, names)
    : await db.query(`SELECT c.relname AS relation, k.conname AS name
      FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ? AND c.relname = ANY(?::text[]) AND k.convalidated`, [db.schemaName, names]);
  for (const table of expected) {
    checkColumns(table, columns.filter(row => row.relation === table.name), allowExtra);
    const required = { ...table.uniqueConstraints, ...table.foreignKeys, ...(table.checkConstraints ?? table.checkConstraint) };
    for (const name of Object.keys(required)) {
      if (!constraints.some(row => row.relation === table.name && row.name === name)) {
        throw new Error(`Missing constraint ${table.name}.${name}. ${restore}`);
      }
    }
  }
  const installation = await installationState(db, names.includes('notification_settings'));
  if (!installation.notifications) throw new Error(`Database installation is incomplete${target}. Missing notification settings. ${restore}`);
  if (!installation.settings || !installation.secrets || !installation.admin) {
    throw new Error(`Database installation is incomplete${target}. Restore the settings, installation_secrets and admins tables from the same backup or reinitialize in a new database or schema.`);
  }
}
