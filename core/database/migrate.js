'use strict';

import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate as migrateMysql } from 'drizzle-orm/mysql2/migrator';
import { opaque } from '../admin/security.js';
import {
  assertDatabaseReady, checkPostgresSchema, hasMigrationLedger, assertInstallation, listTables, migrationHistory,
  migrationLedger, projectTables,
} from './readiness.js';

const legacyTables = new Set(['blogroll_schema_migrations', 'blogroll_migration_lock']);
const mysqlLock = "CONCAT('blogroll:', LEFT(SHA2(DATABASE(), 256), 54))";
const postgresLock = "hashtextextended('blogroll-drizzle-migrations:' || current_database() || ':' || ?::text, 0)";

async function lockDatabase(db) {
  if (db.dialect === 'mysql') {
    const [lock] = await db.query(`SELECT GET_LOCK(${mysqlLock}, 120) AS locked`);
    if (Number(lock?.locked) !== 1) throw new Error('Cannot acquire the database migration lock. Retry after the current migration finishes.');
  } else {
    await db.query(`SELECT pg_advisory_lock(${postgresLock})`, [db.schemaName]);
  }
}

async function unlockDatabase(db) {
  if (db.dialect === 'mysql') {
    await db.query(`SELECT RELEASE_LOCK(${mysqlLock})`);
  } else {
    await db.query(`SELECT pg_advisory_unlock(${postgresLock})`, [db.schemaName]);
  }
}

async function ensurePostgresSchema(db) {
  const target = pg.escapeIdentifier(db.schemaName);
  const exists = await checkPostgresSchema(db, { migrating: true });
  const currentSchema = async () => (await db.query('SELECT current_schema() AS name'))[0].name;
  let name = await currentSchema();
  if (!exists && name === null) {
    await db.query(`CREATE SCHEMA IF NOT EXISTS ${target}`);
    name = await currentSchema();
  }
  if (name !== db.schemaName) {
    throw new Error(`PostgreSQL cannot select schema ${target}. Check search_path and schema USAGE privileges.`);
  }
}

// Drizzle's PostgreSQL migrator always issues CREATE SCHEMA, even when the
// schema exists. Keep its ledger format without requiring database CREATE.
async function migratePostgres(orm, schemaName, pending) {
  if (!pending.length) return;
  const ledger = sql`${sql.identifier(schemaName)}.${sql.identifier(migrationLedger)}`;
  await orm.execute(sql`CREATE TABLE IF NOT EXISTS ${ledger} (
    id SERIAL PRIMARY KEY,
    hash text NOT NULL,
    created_at bigint
  )`);
  await orm.transaction(async tx => {
    for (const migration of pending) {
      for (const statement of migration.sql) await tx.execute(sql.raw(statement));
      await tx.execute(sql`INSERT INTO ${ledger} (hash, created_at)
        VALUES (${migration.hash}, ${migration.folderMillis})`);
    }
  });
}

async function initializeInstallation(orm, { admins, settings, installationSecrets }) {
  try {
    await orm.transaction(async tx => {
      await tx.insert(admins).values({ id: 1, webauthnUserHandle: randomBytes(32) });
      await tx.insert(settings).values({ id: 1 });
      await tx.insert(installationSecrets).values({ id: 1, buildSecret: opaque(), totpEncryptionKey: randomBytes(32) });
    });
  } catch {
    // Drizzle query errors include bound values, including installation secrets.
    throw new Error('Could not initialize installation settings. Check the database connection and permissions, then restore a backup or reinitialize in a new database or schema.');
  }
}

export async function migrate(database) {
  await database.withConnection(async db => {
    const isMysql = db.dialect === 'mysql';
    const migrationsFolder = fileURLToPath(new URL(`../../drizzle/${db.dialect}/`, import.meta.url));
    const options = { migrationsFolder, migrationsTable: migrationLedger };
    await lockDatabase(db);
    let migrationError;
    try {
      if (!isMysql) await ensurePostgresSchema(db);
      const tables = await listTables(db);
      const ledgerExists = hasMigrationLedger(db, tables);
      if (!isMysql) {
        const [encoding] = await db.query('SHOW server_encoding');
        if (encoding.server_encoding !== 'UTF8') throw new Error('PostgreSQL must use UTF-8');
      }
      const history = ledgerExists ? await migrationHistory(db) : [];
      const fresh = !history.length;
      const knownTables = new Set(projectTables(db.dialect));
      if (tables.some(({ name }) => legacyTables.has(name) || (fresh && knownTables.has(name)))) {
        throw new Error('Incomplete installation or pre-Drizzle installation. Restore a backup or reinitialize in a new database or schema.');
      }
      const migrations = readMigrationFiles(options);
      if (history.some((row, index) =>
        row.hash !== migrations[index]?.hash || Number(row.created_at) !== migrations[index]?.folderMillis)) {
        if (!isMysql) {
          throw new Error(`PostgreSQL schema ${pg.escapeIdentifier(db.schemaName)} migration history does not match this release. Check the configured schema and deploy the matching migration files.`);
        }
        throw new Error('Database migration history does not match this release. Check that you are deploying the current migration files.');
      }
      if (!fresh) {
        await assertInstallation(db, tables, history.length);
        if (history.length === migrations.length) return;
      }
      if (isMysql) await migrateMysql(db.orm, options);
      else await migratePostgres(db.orm, db.schemaName, migrations.slice(history.length));
      if (fresh) await initializeInstallation(db.orm, db.schema);
      await assertDatabaseReady(db);
    } catch (error) {
      migrationError = error;
      throw error;
    } finally {
      try {
        await unlockDatabase(db);
      } catch (error) {
        // eslint-disable-next-line no-unsafe-finally -- Surface unlock errors only after a successful migration.
        if (!migrationError) throw error;
      }
    }
  });
}
