'use strict';

import { eq, inArray, sql } from 'drizzle-orm';
import { position } from '../database/site-order.js';
import { write } from './unit-of-work.js';

// The admin unit serializes changes via the settings lock or D1 revision guard.
// Include deleted links so restoring one never reuses another link's position.
export async function lastPosition({ orm, schema: { sites } }) {
  const [row] = await orm.select({ last: sql`max(${position(sites)})`.mapWith(Number) })
    .from(sites).where(eq(sites.isApproved, true));
  return row.last ?? 0;
}

export async function assignPositions(ctx, ids, positions, approve = false) {
  const { orm, schema: { sites } } = ctx;
  // Three parameters per row, plus the approval flag. D1 allows 100 per statement.
  for (let i = 0; i < ids.length; i += 32) {
    const chunk = ids.slice(i, i + 32);
    const cases = chunk.map((id, index) => sql`WHEN ${id} THEN ${positions[i + index]}`);
    const sortOrder = sql`CASE ${sites.id} ${sql.join(cases, sql` `)} ELSE ${sites.sortOrder} END`;
    await write(ctx, orm.update(sites).set({ sortOrder, isApproved: approve || undefined }).where(inArray(sites.id, chunk)));
  }
}
