'use strict';

import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { HttpError, invalidField } from '../http.js';
import { guard, locked, write } from './unit-of-work.js';
import { notFound } from './security.js';

function positiveInteger(raw, field) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw invalidField(field, 'INVALID_FORMAT', 'Enter a positive integer.');
  return Number(raw);
}

export async function listSites({ orm, schema: { sites }, request }) {
  const params = new URL(request.url).searchParams;
  const status = params.get('status') ?? 'all';
  const page = positiveInteger(params.get('page') ?? '1', 'page');
  const rawLimit = params.get('limit') ?? '10';
  if (!/^(?:0|-?[1-9]\d*)$/.test(rawLimit)) throw invalidField('limit', 'INVALID_FORMAT', 'Enter an integer.');
  const limit = Number(rawLimit);
  if (limit < 1 || limit > 100) throw invalidField('limit', 'OUT_OF_RANGE', 'Choose a page size from 1 to 100.', { min: 1, max: 100 });
  if (!['all', 'pending', 'approved', 'deleted'].includes(status)) throw invalidField('status', 'INVALID_FORMAT', 'Choose a valid site status.');
  const needle = (params.get('q') ?? '').trim();
  const pattern = needle ? new RegExp(RegExp.escape(needle), 'iu') : null;
  const offset = Math.min(2147483647, (page - 1) * limit);
  const counts = { all: 0, pending: 0, approved: 0, deleted: 0 };
  const rows = [];
  if (pattern) {
    // Apply identical Unicode case folding across all database engines.
    for (const row of await orm.select().from(sites).orderBy(desc(sites.id))) {
      if (![row.siteName, row.siteDescription, row.siteUrl].some(value => pattern.test(value))) continue;
      const category = row.deletedAt ? 'deleted' : row.isApproved ? 'approved' : 'pending';
      counts[category]++;
      if (!row.deletedAt) counts.all++;
      if (category !== status && !(status === 'all' && !row.deletedAt)) continue;
      if (counts[status] > offset && rows.length < limit) rows.push(row);
    }
  } else {
    // Fetch only one page while keeping every category count in the same snapshot.
    const active = isNull(sites.deletedAt);
    const categories = {
      all: active,
      pending: and(active, eq(sites.isApproved, false)),
      approved: and(active, eq(sites.isApproved, true)),
      deleted: isNotNull(sites.deletedAt),
    };
    const totals = orm.select(Object.fromEntries(Object.entries(categories).map(([key, condition]) =>
      [key, sql`COUNT(CASE WHEN ${condition} THEN 1 END)`.mapWith(Number).as(key + '_count')],
    ))).from(sites).as('totals');
    const pageRows = orm.select().from(sites).where(categories[status]).orderBy(desc(sites.id))
      .limit(limit).offset(offset).as('site');
    const results = await orm.select().from(totals).leftJoin(pageRows, sql`true`).orderBy(desc(pageRows.id));
    Object.assign(counts, results[0].totals);
    for (const result of results) if (result.site) rows.push(result.site);
  }
  const items = rows.map(row => {
    const isApproved = Boolean(row.isApproved);
    return {
      id: row.id, siteName: row.siteName, siteDescription: row.siteDescription,
      siteUrl: row.siteUrl.toString(), faviconUrl: row.faviconUrl.toString(), isApproved,
      createdAt: row.createdAt.toISOString(), deletedAt: row.deletedAt?.toISOString() ?? null, status: row.deletedAt ? 'deleted' : isApproved ? 'approved' : 'pending',
    };
  });
  return Response.json({ items, page, limit, counts, total: counts[status] });
}

export function moderationTargets(method, path, request, body) {
  const match = /^\/site(?:\/(approve|restore|purge))?(?:\/([^/]+))?$/.exec(path);
  if (!match) throw notFound();
  const [, action = 'delete', rawId] = match;
  const single = rawId !== undefined;
  if (action === 'purge' && single) throw notFound();
  const expected = action === 'purge' ? 'POST' : action === 'approve' ? (single ? 'PATCH' : 'POST') : action === 'restore' ? 'PATCH' : 'DELETE';
  if (method !== expected) throw notFound();
  let ids;
  if (single) ids = [positiveInteger(rawId, 'id')];
  else if (action === 'delete') ids = new URL(request.url).searchParams.getAll('ids').map(raw => positiveInteger(raw, 'ids'));
  else ids = body?.ids;
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => Number.isSafeInteger(id) && id > 0)
    || new Set(ids).size !== ids.length) throw invalidField('ids', 'INVALID_FORMAT', 'Provide a nonempty list of distinct positive IDs.');
  if (ids.some(id => id > 2147483647)) throw notFound();
  return { action, ids: ids.toSorted((a, b) => a - b) };
}

function idList(ctx, column, ids) {
  // D1 limits the number of parameters per statement. Bind the entire validated array once.
  return ctx.dialect === 'd1' ? sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))` : inArray(column, ids);
}

export async function moderateSites(ctx, { action, ids }) {
  const { orm, schema: { sites, settings }, now } = ctx;
  const eligible = idList(ctx, sites.id, ids);
  const rows = await locked(ctx, orm.select({ id: sites.id, isApproved: sites.isApproved, deletedAt: sites.deletedAt }).from(sites)
    .where(eligible).orderBy(sites.id));
  if (rows.length !== ids.length) throw notFound();
  if (action === 'purge') {
    if (rows.some(row => !row.deletedAt)) throw new HttpError(409, 'SITE_NOT_DELETED', 'Move every selected site to the trash first.');
    const deleted = and(eligible, isNotNull(sites.deletedAt));
    guard(ctx, sql`(SELECT count(*) FROM ${sites} WHERE ${deleted}) = ${ids.length}`);
    await write(ctx, orm.delete(sites).where(deleted));
    return { changedCount: rows.length, approvedListChanged: false };
  }
  if (action === 'approve' && rows.some(row => row.deletedAt)) throw new HttpError(409, 'SITE_DELETED', 'Restore the site before approving it.');
  guard(ctx, sql`(SELECT count(*) FROM ${sites} WHERE ${eligible}) = ${ids.length}`);
  const changed = rows.filter(row => {
    if (action === 'approve') return !row.isApproved;
    return action === 'restore' ? row.deletedAt !== null : row.deletedAt === null;
  });
  const changedCount = changed.length;
  if (!changedCount) return { changedCount, approvedListChanged: false };
  const changedIds = changed.map(row => row.id);
  const changes = action === 'approve' ? { isApproved: true } : { deletedAt: action === 'delete' ? new Date(now) : null };
  await write(ctx, orm.update(sites).set(changes).where(idList(ctx, sites.id, changedIds)));
  const approvedListChanged = action === 'approve' || changed.some(row => row.isApproved);
  if (approvedListChanged) {
    await write(ctx, orm.update(settings).set({ sitesRevision: sql`${settings.sitesRevision} + 1` }).where(eq(settings.id, 1)));
  }
  return { changedCount, approvedListChanged };
}
