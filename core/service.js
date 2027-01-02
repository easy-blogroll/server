'use strict';

import { errorResponse, validateTransport } from './http.js';
import { notifySubmission } from './notifications/service.js';
import { submit } from './public-api/submit.js';
import { runMaintenance } from './maintenance.js';
import { prepareCredentials } from './admin/credential-state.js';
import { adminRoutes } from './admin/routes.js';
import { approvedSites } from './public-api/sites.js';

export function bindApplication(database, env, dependencies = {}) {
  const { fetch = globalThis.fetch } = dependencies;
  const list = approvedSites(database, env);
  const prepare = prepareCredentials(database, env.BLOGROLL_ADMIN_PASSWORD);
  const admin = adminRoutes(database, { ...dependencies, prepare, adminPassword: env.BLOGROLL_ADMIN_PASSWORD, invalidateSites: list.invalidate });
  return {
    database, prepare,
    async fetch(request, waitUntil = dependencies.waitUntil) {
      const url = new URL(request.url);
      const path = url.pathname;
      const submission = path === '/api/v1/submit';
      let response;
      try {
        validateTransport(url, env);
        if (submission && request.method === 'OPTIONS') {
          response = new Response(null, { status: 204, headers: {
            'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'Content-Type',
          } });
        } else if (submission && request.method === 'POST') {
          const site = await submit(request, database, env, fetch);
          response = Response.json({ status: 'pending' }, { status: 201 });
          const delivery = notifySubmission(database, site, fetch);
          try {
            waitUntil?.(delivery);
          } catch {
            console.error('Could not extend the request lifetime for notifications.');
          }
        } else if (path === '/api/v1/sites' && request.method === 'GET') {
          response = await list(request);
        } else {
          response = await admin(request, path);
        }
      } catch (error) {
        response = errorResponse(error);
      }
      if (submission) response.headers.set('access-control-allow-origin', '*');
      response.headers.set('cache-control', 'no-store');
      return response;
    },
    maintain: () => runMaintenance(database, dependencies.now?.() ?? Date.now()),
    close: database.close,
  };
}
