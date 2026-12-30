'use strict';

export const restore = 'Restore a backup or reinitialize in a new database or schema.';

export function checkColumns(table, rows, allowExtra) {
  const columns = new Map(rows.map(row => [row.name, row]));
  const primary = Object.values(table.compositePrimaryKeys).flatMap(key => key.columns);
  for (const column of Object.values(table.columns)) {
    const row = columns.get(column.name);
    const [type, collation] = column.type.split(' COLLATE ');
    if (!row || row.type !== type || Boolean(row.required) !== column.notNull
      || Boolean(row.pk) !== (column.primaryKey || primary.includes(column.name))
      || (collation && row.collation !== collation.replaceAll('"', ''))) {
      throw new Error(`Unexpected schema for ${table.name}.${column.name}. ${restore}`);
    }
    columns.delete(column.name);
  }
  if (!allowExtra && columns.size) throw new Error(`Unexpected columns in ${table.name}. ${restore}`);
}
