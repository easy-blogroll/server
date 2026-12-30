'use strict';

import { eq } from 'drizzle-orm';
import { write } from './unit-of-work.js';
import { equal, invalidCredentials, notFound, opaque } from './security.js';
import { verifySecondFactor } from './totp.js';

export async function passwordLogin(ctx, body) {
  if (typeof body.password !== 'string' || !equal(body.password, ctx.adminPassword)) throw invalidCredentials();
  return verifySecondFactor(ctx, body);
}

export async function accountSettings(ctx, route) {
  const { orm, schema: { installationSecrets } } = ctx;
  if (route === 'GET /settings/build-secret') {
    const [row] = await orm.select({ secret: installationSecrets.buildSecret }).from(installationSecrets).where(eq(installationSecrets.id, 1));
    return Response.json(row);
  }
  if (route === 'POST /settings/build-secret/reset') {
    const secret = opaque();
    await write(ctx, orm.update(installationSecrets).set({ buildSecret: secret }).where(eq(installationSecrets.id, 1)));
    return Response.json({ secret });
  }
  throw notFound();
}
