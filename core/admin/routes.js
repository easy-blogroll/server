'use strict';

import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { noContent, HttpError, readJson, invalidField } from '../http.js';
import { adminUnit, guard, locked, withAction, write } from './unit-of-work.js';
import { webhookSettings, deploymentTargets, dispatch } from './webhooks.js';
import { listSites, moderationTargets, moderateSites } from './moderation.js';
import { importSites } from './site-import.js';
import { accountSettings, passwordLogin } from './account.js';
import { authenticatePasskey, passkeyOptions, passkeySettings } from './passkeys.js';
import { totpSettings } from './totp.js';
import { cookie, cookieToken, digest, invalidCredentials, notFound, opaque } from './security.js';

const ttl = 30 * 60 * 1000;
const sessionCookie = 'blogroll_session';
const pages = ['/admin', '/admin/login', '/admin/settings'];
const login = '/api/v1/login';
const options = '/api/v1/login/passkey/options';
const logout = '/api/v1/logout';
const adminPrefix = '/api/admin/v1';
const redirect = location => new Response(null, { status: 302, headers: { location } });

async function authenticateSession(ctx, token, now, renew) {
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

async function servePage(path, db, request, clock, readAsset, marker) {
  const session = cookieToken(request, sessionCookie);
  const destination = await adminUnit(db, async tx => {
    const valid = await currentCredential(tx, marker) && await authenticateSession(tx, session, clock(), false);
    if (path === '/admin/login') return valid ? '/admin' : null;
    return valid ? null : '/admin/login';
  });
  if (destination) return redirect(destination);
  const page = await readAsset('index.html');
  if (!page) throw notFound();
  return page;
}

async function currentCredential(ctx, marker) {
  const { orm, schema: { adminCredentialState } } = ctx;
  const [state] = await locked(ctx, orm.select().from(adminCredentialState).where(eq(adminCredentialState.adminId, 1)));
  return state?.marker.equals(marker);
}

export function adminRoutes(database, { prepare, adminPassword, now: clock = Date.now, readAsset = async () => null, invalidateSites, fetch = globalThis.fetch } = {}) {
  let attempts = 0;
  let reset = 0;

  return async function adminRequest(request, path) {
    const method = request.method;
    if (method === 'GET' && path === '/') return redirect('/admin');
    const origin = new URL(request.url).origin;
    if ((pages.includes(path) || path.startsWith(adminPrefix + '/') || [login, options, logout].includes(path)) && !adminPassword) {
      throw new HttpError(503, 'ADMIN_PASSWORD_NOT_CONFIGURED', 'Configure BLOGROLL_ADMIN_PASSWORD on the deployment platform.');
    }
    if (method === 'GET' && pages.includes(path)) return servePage(path, database, request, clock, readAsset, await prepare());
    if (method === 'GET' && /^\/admin\/assets\/[a-zA-Z0-9_.-]+$/.test(path)) {
      const asset = await readAsset(path.slice('/admin/'.length));
      if (asset) return asset;
      throw notFound();
    }
    const protectedApi = path.startsWith(adminPrefix + '/');
    if (!protectedApi && (method !== 'POST' || ![login, options, logout].includes(path))) throw notFound();
    if (method !== 'GET' && request.headers.get('origin') !== origin) {
      throw new HttpError(403, 'ORIGIN_DENIED', 'This request must originate from the admin portal.');
    }
    if (path === login || path === options) {
      const time = clock();
      if (time >= reset) {
        attempts = 0;
        reset = time + 60000;
      }
      if (++attempts > 30) throw new HttpError(429, 'RATE_LIMITED', 'Try again later.');
    }
    const session = cookieToken(request, sessionCookie);
    // Read network input before acquiring locks, then authenticate before returning validation errors.
    let body;
    let inputError;
    const endpoint = path.slice(adminPrefix.length);
    const singleSitePatch = protectedApi && method === 'PATCH' && /^\/site\/(approve|restore)\/[^/]+$/.test(endpoint);
    if (['POST', 'PATCH'].includes(method) && !singleSitePatch && path !== logout) {
      try {
        body = await readJson(request);
      } catch (error) {
        inputError = error;
      }
    }
    const isImport = protectedApi && method === 'POST' && endpoint === '/sites/import';
    const marker = await prepare();
    const result = await adminUnit(database, async tx => {
      const { orm, schema: { admins, adminSessions, settings } } = tx;
      // Authenticated writes take installation and account locks in the same order.
      if (!tx.batch && protectedApi && method !== 'GET') {
        await orm.select({ id: settings.id }).from(settings).where(eq(settings.id, 1)).for('update');
      }
      // The installation has one admin. Lock this row first for every account operation,
      // including session renewal, key enrollment and completion of one-time flows.
      const [admin] = await locked(tx, orm.select().from(admins).where(eq(admins.id, 1)));
      guard(tx, admin
        ? sql`EXISTS (SELECT 1 FROM admins WHERE id = 1 AND webauthn_user_handle = ${sql.param(admin.webauthnUserHandle, admins.webauthnUserHandle)})`
        : sql`NOT EXISTS (SELECT 1 FROM admins WHERE id = 1)`);
      if (!await currentCredential(tx, marker)) throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
      const now = clock();
      const ctx = { ...tx, adminPassword, admin, now, session, request, origin };
      if (path === logout) {
        if (session) await write(ctx, orm.delete(adminSessions).where(eq(adminSessions.tokenHash, session)));
        const response = noContent();
        response.headers.set('set-cookie', cookie(sessionCookie, '', origin, 0));
        return response;
      }
      if (path === login || path === options) {
        if (inputError) throw inputError;
        if (!admin) throw invalidCredentials();
        if (path === options) return passkeyOptions(ctx, false);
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
      if (!admin || !await authenticateSession(tx, session, now, true)) {
        throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
      }
      if (inputError) return inputError;
      if (method === 'GET' && path === adminPrefix + '/session') return noContent();
      try {
        return await withAction(ctx, async action => {
          if (endpoint === '/webhooks/deploy' && method === 'POST') {
            return { deployment: await deploymentTargets(action, body) };
          }
          if (endpoint === '/webhooks' || endpoint.startsWith('/webhooks/')) {
            return await webhookSettings(action, method, endpoint, body);
          }
          if (isImport) {
            const outcome = await importSites(action, body);
            return { publishedChanged: outcome.approvedListChanged, response: Response.json(outcome, { status: outcome.approvedListChanged ? 201 : 200 }) };
          }
          if (method === 'GET' && endpoint === '/sites') return await listSites(action);
          if (endpoint === '/site' || endpoint.startsWith('/site/')) {
            const outcome = await moderateSites(action, moderationTargets(method, endpoint, request, body));
            return { publishedChanged: outcome.approvedListChanged, response: Response.json(outcome) };
          }
          const route = method + ' ' + endpoint;
          if (endpoint === '/totp' || endpoint.startsWith('/totp/')) return totpSettings(action, route, body);
          if (endpoint === '/passkeys' || endpoint.startsWith('/passkeys/')) return passkeySettings(action, route, body);
          if (endpoint.startsWith('/settings/')) return accountSettings(action, route, body);
          throw notFound();
        });
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        return error;
      }
    });
    if (result instanceof HttpError) throw result;
    if (result.publishedChanged) invalidateSites();
    if (result.deployment) return dispatch(result.deployment, fetch);
    return result.response ?? result;
  };
}
