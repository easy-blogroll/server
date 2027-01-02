'use strict';

import { eq, sql } from 'drizzle-orm';
import { HttpError, invalidField, noContent } from '../http.js';
import { decodeSettings, encodeParams, readSettings, recordDelivery, sameDestination, validateSettings } from '../notifications/settings.js';
import { deliverNotification } from '../notifications/delivery.js';
import { write } from './unit-of-work.js';

export async function getNotifications(ctx) {
  return Response.json(decodeSettings(await readSettings(ctx)));
}

export async function notificationStatus(ctx) {
  const row = await readSettings(ctx);
  if (!row.enabled) return Response.json({ enabled: false });
  const { issue, lastErrorCode, lastErrorAt } = decodeSettings(row);
  return Response.json({ enabled: true, issue, lastErrorCode, lastErrorAt });
}

export async function saveNotifications(ctx, body) {
  if (typeof body.enabled !== 'boolean') throw invalidField('enabled', 'INVALID_TYPE', 'Supply a boolean.');
  const { orm, schema: { notificationSettings: table } } = ctx;
  const row = await readSettings(ctx);
  const changes = { enabled: body.enabled, revision: sql`${table.revision} + 1` };
  if (body.enabled) {
    const current = decodeSettings(row);
    if (current.issue === 'NOTIFICATION_UPGRADE') {
      throw new HttpError(409, current.issue, 'Upgrade the server before changing this configuration.');
    }
    const next = validateSettings(body);
    Object.assign(changes, next, { params: encodeParams(next) });
    if (!sameDestination(current, next)) Object.assign(changes, { lastErrorCode: null, lastErrorAt: null });
  }
  await write(ctx, orm.update(table).set(changes).where(eq(table.id, 1)));
  return noContent();
}

export async function prepareNotificationTest(ctx, body) {
  const draft = validateSettings(body);
  const row = await readSettings(ctx);
  const current = decodeSettings(row);
  const matches = current.enabled && current.locale === draft.locale && sameDestination(current, draft);
  return { notificationTest: { draft, revision: row.revision, clearErrorAt: matches && current.lastErrorAt } };
}

// Dispatch once, after authentication commits, even when D1 retries a batch.
export async function testNotification(database, { draft, revision, clearErrorAt }, fetch) {
  const code = await deliverNotification(draft, null, fetch);
  if (code) throw new HttpError(502, code, 'The test notification could not be sent.');
  if (clearErrorAt) {
    try {
      await recordDelivery(database, revision, null, clearErrorAt);
    } catch {
      return Response.json({ warning: 'NOTIFICATION_CLEAR_FAILED' });
    }
  }
  return noContent();
}
