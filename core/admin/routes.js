'use strict';

import { noContent, HttpError, readJson } from '../http.js';
import { adminUnit, withAction } from './unit-of-work.js';
import { testNotification } from './notifications.js';
import { dispatch } from './webhooks.js';
import { resolveAction } from './actions.js';
import { authenticateSession, currentCredential, login, loginOptions, logout, sessionContext, sessionToken } from './sessions.js';
import { notFound } from './security.js';

const pages = ['/admin', '/admin/login', '/admin/settings'];
const signInRoutes = {
  '/api/v1/login': { handler: login, json: true, limited: true },
  '/api/v1/login/passkey/options': { handler: loginOptions, json: true, limited: true },
  '/api/v1/logout': { handler: logout, json: false },
};
const adminPrefix = '/api/admin/v1';
const redirect = location => new Response(null, { status: 302, headers: { location } });

async function servePage(path, db, request, clock, readAsset, marker) {
  const session = sessionToken(request);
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

async function runAction(ctx, route, body) {
  if (route.handler === noContent) return noContent();
  try {
    return await withAction(ctx, action => route.handler(action, body, route.id));
  } catch (error) {
    // Commit session renewal even when the action rolls back.
    if (!(error instanceof HttpError)) throw error;
    return error;
  }
}

export function adminRoutes(database, { prepare, adminPassword, now: clock = Date.now, readAsset = async () => null, invalidateSites, fetch = globalThis.fetch } = {}) {
  let attempts = 0;
  let reset = 0;

  return async function adminRequest(request, path) {
    const method = request.method;
    if (method === 'GET' && path === '/') return redirect('/admin');
    const signIn = signInRoutes[path];
    const protectedApi = path.startsWith(adminPrefix + '/');
    if ((pages.includes(path) || protectedApi || signIn) && !adminPassword) {
      throw new HttpError(503, 'ADMIN_PASSWORD_NOT_CONFIGURED', 'Configure BLOGROLL_ADMIN_PASSWORD on the deployment platform.');
    }
    if (method === 'GET' && pages.includes(path)) return servePage(path, database, request, clock, readAsset, await prepare());
    if (method === 'GET' && /^\/admin\/assets\/[a-zA-Z0-9_.-]+$/.test(path)) {
      const asset = await readAsset(path.slice('/admin/'.length));
      if (asset) return asset;
      throw notFound();
    }
    if (!protectedApi && (method !== 'POST' || !signIn)) throw notFound();
    const origin = new URL(request.url).origin;
    if (method !== 'GET' && request.headers.get('origin') !== origin) {
      throw new HttpError(403, 'ORIGIN_DENIED', 'This request must originate from the admin portal.');
    }
    if (signIn?.limited) {
      const time = clock();
      if (time >= reset) {
        attempts = 0;
        reset = time + 60000;
      }
      if (++attempts > 30) throw new HttpError(429, 'RATE_LIMITED', 'Try again later.');
    }
    const route = signIn ?? resolveAction(method, path.slice(adminPrefix.length));
    // Read network input before acquiring locks, then authenticate before returning validation errors.
    let body;
    let inputError;
    if (route.json) {
      try {
        body = await readJson(request);
      } catch (error) {
        inputError = error;
      }
    }
    const marker = await prepare();
    const result = await adminUnit(database, async tx => {
      const ctx = await sessionContext(tx, { request, origin, marker, clock, adminPassword, protectedApi });
      if (signIn) {
        if (inputError) throw inputError;
        return signIn.handler(ctx, body);
      }
      if (inputError) return inputError;
      return runAction(ctx, route, body);
    });
    if (result instanceof HttpError) throw result;
    if (result.publishedChanged) invalidateSites();
    if (result.notificationTest) return testNotification(database, result.notificationTest, fetch);
    if (result.deployment) return dispatch(result.deployment, fetch);
    return result.response ?? result;
  };
}
