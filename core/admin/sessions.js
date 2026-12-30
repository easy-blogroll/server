'use strict';

import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { noContent, HttpError, invalidField } from '../http.js';
import { guard, locked, write } from './unit-of-work.js';
import { passwordLogin } from './account.js';
import { authenticatePasskey, passkeyOptions } from './passkeys.js';
import { cookie, cookieToken, digest, invalidCredentials, opaque } from './security.js';

const ttl = 30 * 60 * 1000;
const sessionCookie = 'blogroll_session';
const unauthenticated = () => new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
export const sessionToken = request => cookieToken(request, sessionCookie);

export async function authenticateSession(ctx, token, now, renew) {
  const { orm, schema: { adminSessions } } = ctx;
  if (!token) return false;
  const [record] = await locked(ctx, orm.select({ expiresAt: adminSessions.expiresAt }).from(adminSessions)
    .where(and(eq(adminSessions.tokenHash, token), gt(adminSessions.expiresAt, new Date(now)))));
  if (!record) return false;
  guard(ctx, sql`EXISTS (SELECT 1 FROM admin_sessions WHERE token_hash = ${sql.param(token, adminSessions.tokenHash)} AND expires_at > ${now})`);
  const expiresAt = new Date(now + ttl);
  if (renew && expiresAt > record.expiresAt) {
    await write(ctx, orm.update(adminSessions).set({ expiresAt }).where(and(
      eq(adminSessions.tokenHash, token), lt(adminSessions.expiresAt, expiresAt),
    )), { renewal: true });
  }
  return true;
}

export async function currentCredential(ctx, marker) {
  const { orm, schema: { adminCredentialState } } = ctx;
  const [state] = await locked(ctx, orm.select().from(adminCredentialState).where(eq(adminCredentialState.adminId, 1)));
  return state?.marker.equals(marker);
}

export async function sessionContext(tx, { request, origin, marker, clock, adminPassword, protectedApi }) {
  const { orm, schema: { admins, settings } } = tx;
  // Authenticated writes take installation and account locks in the same order.
  if (!tx.batch && protectedApi && request.method !== 'GET') {
    await orm.select({ id: settings.id }).from(settings).where(eq(settings.id, 1)).for('update');
  }
  // The installation has one admin. Lock this row first for every account operation,
  // including session renewal, key enrollment and completion of one-time flows.
  const [admin] = await locked(tx, orm.select().from(admins).where(eq(admins.id, 1)));
  guard(tx, admin
    ? sql`EXISTS (SELECT 1 FROM admins WHERE id = 1 AND webauthn_user_handle = ${sql.param(admin.webauthnUserHandle, admins.webauthnUserHandle)})`
    : sql`NOT EXISTS (SELECT 1 FROM admins WHERE id = 1)`);
  if (!await currentCredential(tx, marker)) throw unauthenticated();
  const now = clock();
  const session = sessionToken(request);
  if (protectedApi && (!admin || !await authenticateSession(tx, session, now, true))) throw unauthenticated();
  return { ...tx, adminPassword, admin, now, session, request, origin };
}

export async function logout(ctx) {
  const { orm, schema: { adminSessions }, session, origin } = ctx;
  if (session) await write(ctx, orm.delete(adminSessions).where(eq(adminSessions.tokenHash, session)));
  const response = noContent();
  response.headers.set('set-cookie', cookie(sessionCookie, '', origin, 0));
  return response;
}

export function loginOptions(ctx) {
  if (!ctx.admin) throw invalidCredentials();
  return passkeyOptions(ctx, false);
}

export async function login(ctx, body) {
  const { orm, schema: { adminSessions }, admin, now, origin } = ctx;
  if (!admin) throw invalidCredentials();
  let recoveryCodeRotated = false;
  let cleared;
  if (body.method === 'password') recoveryCodeRotated = await passwordLogin(ctx, body);
  else if (body.method === 'passkey') cleared = await authenticatePasskey(ctx, body);
  else throw invalidField('method', 'INVALID_FORMAT', 'Select a sign-in method.');
  const token = opaque();
  await write(ctx, orm.insert(adminSessions).values({ adminId: 1, tokenHash: digest(token), expiresAt: new Date(now + ttl) }));
  const response = Response.json({ recoveryCodeRotated });
  response.headers.append('set-cookie', cookie(sessionCookie, token, origin));
  if (cleared) response.headers.append('set-cookie', cleared);
  return response;
}
