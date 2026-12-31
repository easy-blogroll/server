'use strict';

import { and, eq, isNull, sql } from 'drizzle-orm';
import { position, publishedOrder } from '../database/site-order.js';
import { HttpError, invalidField } from '../http.js';
import { assignPositions } from './site-positions.js';
import { guard, write } from './unit-of-work.js';

function conflict() {
  throw new HttpError(409, 'ORDER_CONFLICT', 'The approved list changed. Reload it and try again.');
}

async function savePage(ctx, rows, orderedIds) {
  const { orm, schema: { sites } } = ctx;
  const [legacy] = await orm.select({ id: sites.id }).from(sites)
    .where(and(eq(sites.isApproved, true), isNull(sites.sortOrder))).limit(1);
  if (!legacy) return assignPositions(ctx, orderedIds, rows.map(row => row.slot));

  // An older writer can leave a fallback ID tied with an assigned position.
  // Number the existing sequence once, retaining slots for trash and other pages.
  const all = await orm.select({ id: sites.id }).from(sites).where(eq(sites.isApproved, true)).orderBy(...publishedOrder(sites));
  const replacements = new Map(rows.map((row, i) => [row.id, orderedIds[i]]));
  await assignPositions(ctx, all.map(row => replacements.get(row.id) ?? row.id), all.map((_, i) => i + 1));
}

export async function reorderSites(ctx, body) {
  const { page, limit, sitesRevision, orderedIds } = body ?? {};
  if (!Number.isSafeInteger(page) || page < 1) throw invalidField('page', 'INVALID_FORMAT', 'Enter a positive page number.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw invalidField('limit', 'OUT_OF_RANGE', 'Choose a page size from 1 to 100.', { min: 1, max: 100 });
  }
  if (!Number.isSafeInteger(sitesRevision) || sitesRevision < 0) throw invalidField('sitesRevision', 'INVALID_FORMAT', 'Provide a list revision.');
  if (!Array.isArray(orderedIds) || !orderedIds.length || orderedIds.length > limit
    || orderedIds.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(orderedIds).size !== orderedIds.length) {
    throw invalidField('orderedIds', 'INVALID_FORMAT', 'Provide distinct site IDs for this page.');
  }

  const { orm, schema: { settings, sites } } = ctx;
  const [state] = await orm.select({ revision: settings.sitesRevision }).from(settings).where(eq(settings.id, 1));
  if (Number(state.revision) !== sitesRevision) conflict();
  guard(ctx, sql`EXISTS (SELECT 1 FROM settings WHERE id = 1 AND sites_revision = ${sitesRevision})`);
  const rows = await orm.select({ id: sites.id, slot: position(sites).mapWith(Number) }).from(sites)
    .where(and(eq(sites.isApproved, true), isNull(sites.deletedAt))).orderBy(...publishedOrder(sites))
    .limit(limit).offset(Math.min(2147483647, (page - 1) * limit));
  const members = new Set(rows.map(row => row.id));
  if (members.size !== orderedIds.length || orderedIds.some(id => !members.has(id))) conflict();

  const changedCount = rows.filter((row, i) => row.id !== orderedIds[i]).length;
  if (changedCount) {
    await savePage(ctx, rows, orderedIds);
    await write(ctx, orm.update(settings).set({ sitesRevision: sql`${settings.sitesRevision} + 1` }).where(eq(settings.id, 1)));
  }
  const publishedChanged = changedCount > 0;
  return {
    publishedChanged,
    response: Response.json({ changedCount, approvedListChanged: publishedChanged, sitesRevision: sitesRevision + Number(publishedChanged) }),
  };
}
