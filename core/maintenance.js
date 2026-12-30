'use strict';

import { lte } from 'drizzle-orm';

export async function runMaintenance(database, now = Date.now()) {
  // Each delete commits independently so a retry can finish a partial cleanup.
  await database.withConnection(async ({ orm, schema: { authFlows, adminSessions } }) => {
    await orm.delete(authFlows).where(lte(authFlows.expiresAt, new Date(now)));
    await orm.delete(adminSessions).where(lte(adminSessions.expiresAt, new Date(now)));
  });
}
