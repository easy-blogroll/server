'use strict';

import { eq } from 'drizzle-orm';
import { write } from './unit-of-work.js';
import { equal, invalidCredentials, opaque } from './security.js';
import { verifySecondFactor } from './totp.js';

export async function passwordLogin(ctx, body) {
  if (typeof body.password !== 'string' || !equal(body.password, ctx.adminPassword)) throw invalidCredentials();
  return verifySecondFactor(ctx, body);
}

export async function getBuildSecret({ orm, schema: { installationSecrets } }) {
  const [row] = await orm.select({ secret: installationSecrets.buildSecret }).from(installationSecrets).where(eq(installationSecrets.id, 1));
  return Response.json(row);
}

export async function resetBuildSecret(ctx) {
  const { orm, schema: { installationSecrets } } = ctx;
  const secret = opaque();
  await write(ctx, orm.update(installationSecrets).set({ buildSecret: secret }).where(eq(installationSecrets.id, 1)));
  return Response.json({ secret });
}
