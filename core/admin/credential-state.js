'use strict';

import { eq } from 'drizzle-orm';
import { adminUnit, locked, write } from './unit-of-work.js';

// Workers caps each PBKDF2 operation at 100,000 iterations. Chain three rounds
// with the installation's random handle as salt. Only cold instances derive it.
async function deriveMarker(password, salt) {
  let bytes = new TextEncoder().encode(password);
  for (let round = 0; round < 3; round++) {
    const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
    bytes = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', iterations: 100000, salt }, key, 256);
  }
  return Buffer.from(bytes);
}

export function prepareCredentials(database, password) {
  let ready;
  async function synchronize() {
    let derived;
    return adminUnit(database, async ctx => {
      const { orm, schema: { admins, adminCredentialState, adminSessions, authFlows } } = ctx;
      const [owner] = await locked(ctx, orm.select().from(admins).where(eq(admins.id, 1)));
      if (!owner) throw new Error('Administrator identity missing.');
      const [state] = await orm.select().from(adminCredentialState).where(eq(adminCredentialState.adminId, 1));
      const marker = password ? await (derived ??= deriveMarker(password, owner.webauthnUserHandle)) : null;
      if (marker ? state?.marker.equals(marker) : !state) return marker;
      await write(ctx, orm.delete(authFlows).where(eq(authFlows.adminId, 1)));
      await write(ctx, orm.delete(adminSessions).where(eq(adminSessions.adminId, 1)));
      if (state) await write(ctx, orm.delete(adminCredentialState).where(eq(adminCredentialState.adminId, 1)));
      if (marker) await write(ctx, orm.insert(adminCredentialState).values({ adminId: 1, marker }));
      return marker;
    });
  }
  return () => ready ??= synchronize().catch(error => {
    ready = undefined;
    throw error;
  });
}
