'use strict';

import { getNotifications, notificationStatus, prepareNotificationTest, saveNotifications } from './notifications.js';
import { noContent } from '../http.js';
import { createWebhook, deleteWebhook, deploymentTargets, listWebhooks, updateWebhook } from './webhooks.js';
import { listSites, moderationTargets, moderateSites } from './moderation.js';
import { reorderSites } from './site-order.js';
import { importSites } from './site-import.js';
import { getBuildSecret, resetBuildSecret } from './account.js';
import { deletePasskey, listPasskeys, passkeyOptions, registerPasskey, renamePasskey } from './passkeys.js';
import { confirmTotp, disableTotp, getRecoveryCode, resetRecoveryCode, setupTotp, totpStatus } from './totp.js';
import { notFound } from './security.js';

function moderate(action) {
  return async (ctx, body, rawId) => {
    const outcome = await moderateSites(ctx, moderationTargets(action, rawId, ctx.request, body));
    return { publishedChanged: outcome.approvedListChanged, response: Response.json(outcome) };
  };
}

async function importLinks(ctx, body) {
  const outcome = await importSites(ctx, body);
  const publishedChanged = outcome.approvedListChanged;
  return { publishedChanged, response: Response.json(outcome, { status: publishedChanged ? 201 : 200 }) };
}

const endpoints = {
  '/session': { GET: noContent },
  '/sites': { GET: listSites },
  '/sites/order': { PATCH: reorderSites },
  '/sites/import': { POST: importLinks },
  '/site': { DELETE: moderate('delete') },
  '/site/approve': { POST: moderate('approve') },
  '/site/restore': { PATCH: moderate('restore') },
  '/site/purge': { POST: moderate('purge') },
  '/webhooks': { GET: listWebhooks, POST: createWebhook },
  '/webhooks/deploy': { POST: async (ctx, body) => ({ deployment: await deploymentTargets(ctx, body) }) },
  '/passkeys': { GET: listPasskeys, POST: registerPasskey },
  '/passkeys/options': { POST: ctx => passkeyOptions(ctx, true) },
  '/totp': { GET: totpStatus },
  '/totp/setup': { POST: setupTotp },
  '/totp/confirm': { POST: confirmTotp },
  '/totp/disable': { POST: disableTotp },
  '/totp/recovery-code': { GET: getRecoveryCode, POST: resetRecoveryCode },
  '/settings/notifications': { GET: getNotifications, PATCH: saveNotifications },
  '/settings/notifications/status': { GET: notificationStatus },
  '/settings/notifications/test': { POST: prepareNotificationTest },
  '/settings/build-secret': { GET: getBuildSecret },
  '/settings/build-secret/reset': { POST: resetBuildSecret },
};

const byId = [
  { pattern: new URLPattern({ pathname: '/site/:id' }), DELETE: moderate('delete') },
  { pattern: new URLPattern({ pathname: '/site/approve/:id' }), PATCH: moderate('approve'), bodyless: true },
  { pattern: new URLPattern({ pathname: '/site/restore/:id' }), PATCH: moderate('restore'), bodyless: true },
  { pattern: new URLPattern({ pathname: '/webhooks/:id' }), PATCH: updateWebhook, DELETE: deleteWebhook, numeric: true },
  { pattern: new URLPattern({ pathname: '/passkeys/:id' }), PATCH: renamePasskey, DELETE: deletePasskey, numeric: true },
];

function unknownAction() {
  throw notFound();
}

export function resolveAction(method, pathname) {
  // Exact paths reserve action names such as "approve" even for unsupported methods.
  let routes = endpoints[pathname];
  let id;
  if (!routes) {
    for (const candidate of byId) {
      const match = candidate.pattern.exec({ pathname });
      if (!match) continue;
      id = match.pathname.groups.id;
      if (candidate.numeric) {
        if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) break;
        id = Number(id);
      }
      routes = candidate;
      break;
    }
  }
  // Even unknown POST/PATCH requests report malformed JSON after session validation.
  const json = method === 'POST' || (method === 'PATCH' && !routes?.bodyless);
  const handler = routes && Object.hasOwn(routes, method) ? routes[method] : undefined;
  return { json, id, handler: typeof handler === 'function' ? handler : unknownAction };
}
