'use strict';

import snapshot from '../../drizzle/d1/meta/0002_snapshot.json' with { type: 'json' };
import journal from '../../drizzle/d1/meta/_journal.json' with { type: 'json' };
import { checkColumns, restore } from './structure.js';

// Wrangler and the Worker execute the same read-only checks. Only schema
// metadata and presence flags are returned to the deployment process.
const tables = Object.values(snapshot.tables);
const project = `t.type = 'table' AND t.name IN (SELECT value FROM json_each('${JSON.stringify(Object.keys(snapshot.tables))}'))`;
export const readinessQueries = [
  'SELECT name FROM d1_migrations ORDER BY id',
  `SELECT t.name AS relation, c.name, lower(c.type) AS type, c."notnull" AS required, c.pk
    FROM sqlite_schema t JOIN pragma_table_info(t.name) c WHERE ${project}`,
  `SELECT t.name AS relation, i.name, i."unique" AS is_unique, c.seqno, c.name AS field
    FROM sqlite_schema t JOIN pragma_index_list(t.name) i JOIN pragma_index_info(i.name) c
    WHERE ${project} AND i.partial = 0 ORDER BY c.seqno`,
  `SELECT EXISTS(SELECT 1 FROM settings WHERE id = 1)
    AND EXISTS(SELECT 1 FROM notification_settings WHERE id = 1)
    AND EXISTS(SELECT 1 FROM admins WHERE id = 1)
    AND EXISTS(SELECT 1 FROM installation_secrets WHERE id = 1) AS ready`,
];

export function checkD1Installation([history, columns, indexes, [row]]) {
  if (!journal.entries.every(({ tag }, index) => history[index]?.name === `${tag}.sql`)) {
    throw new Error(`D1 migration history is incomplete. ${restore}`);
  }
  for (const table of tables) {
    const fields = columns.filter(column => column.relation === table.name);
    if (!fields.length) throw new Error(`Required D1 table ${table.name} is missing. ${restore}`);
    checkColumns(table, fields, history.length > journal.entries.length);
    for (const index of Object.values(table.indexes)) {
      const keys = indexes.filter(key => key.relation === table.name && key.name === index.name);
      if (keys.length !== index.columns.length || keys.some((key, i) =>
        Boolean(key.is_unique) !== index.isUnique || key.field !== index.columns[i])) {
        throw new Error(`Missing or incompatible D1 index ${index.name}. ${restore}`);
      }
    }
  }
  if (!row.ready) throw new Error(`D1 installation is incomplete. ${restore}`);
}
