'use strict';

import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { HttpError, invalidField } from '../http.js';
import { guard, locked, write } from './unit-of-work.js';
import { publishedOrder } from '../database/site-order.js';
import { assignPositions, lastPosition } from './site-positions.js';
import { notFound } from './security.js';

function positiveInteger(raw, field) {
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw invalidField(field, 'INVALID_FORMAT', 'Enter a positive integer.');
  return Number(raw);
}

async function searchSites(ctx, needle) {
  const { orm, schema: { sites }, dialect } = ctx;
  if (needle.includes('\0')) return sql`false`;
  const { id, siteName, siteDescription, siteUrl } = sites;
  // Literal terms without case distinctions can be matched entirely in SQL.
  // Use binary comparisons so database collations cannot change the results.
  if (!/\p{Cased}/u.test(needle)) {
    const contains = column => {
      if (dialect === 'postgres') return sql`position(${needle} IN ${column}) > 0`;
      if (dialect === 'mysql') return sql`instr(CAST(${column} AS BINARY), ${needle}) > 0`;
      return sql`instr(${column}, ${needle}) > 0`;
    };
    return or(contains(siteName), contains(siteDescription), contains(siteUrl));
  }
  // D1 lower() is ASCII-only. Use the same Unicode fold across all engines.
  const candidates = await orm.select({ id, siteName, siteDescription, siteUrl }).from(sites);
  const pattern = new RegExp(RegExp.escape(needle), 'iu');
  const ids = candidates.filter(row => [row.siteName, row.siteDescription, row.siteUrl].some(value => pattern.test(value)))
    .map(row => row.id);
  if (dialect === 'postgres') return sql`${id} = ANY(${sql.param(ids)}::integer[])`;
  return idList(ctx, id, ids);
}

export async function listSites(ctx) {
  const { orm, schema: { sites, settings }, request } = ctx;
  const params = new URL(request.url).searchParams;
  const status = params.get('status') ?? 'all';
  const page = positiveInteger(params.get('page') ?? '1', 'page');
  const rawLimit = params.get('limit') ?? '10';
  if (!/^(?:0|-?[1-9]\d*)$/.test(rawLimit)) throw invalidField('limit', 'INVALID_FORMAT', 'Enter an integer.');
  const limit = Number(rawLimit);
  if (limit < 1 || limit > 100) throw invalidField('limit', 'OUT_OF_RANGE', 'Choose a page size from 1 to 100.', { min: 1, max: 100 });
  if (!['all', 'pending', 'approved', 'deleted'].includes(status)) throw invalidField('status', 'INVALID_FORMAT', 'Choose a valid site status.');
  const needle = (params.get('q') ?? '').trim();
  const matches = needle ? await searchSites(ctx, needle) : undefined;
  const offset = Math.min(2147483647, (page - 1) * limit);
  const active = isNull(sites.deletedAt);
  const categories = {
    all: active,
    pending: and(active, eq(sites.isApproved, false)),
    approved: and(active, eq(sites.isApproved, true)),
    deleted: isNotNull(sites.deletedAt),
  };
  const fields = Object.fromEntries(Object.entries(categories).map(([key, condition]) =>
    [key, sql`COUNT(CASE WHEN ${condition} THEN 1 END)`.mapWith(Number).as(key + '_count')],
  ));
  // Keep the order token and the paginated rows in one statement snapshot.
  if (status === 'approved') fields.sitesRevision = sql`(SELECT sites_revision FROM ${settings} WHERE id = 1)`.mapWith(Number).as('revision');
  const totals = orm.select(fields).from(sites).where(matches).as('totals');
  const order = table => status === 'approved' ? publishedOrder(table) : [desc(table.id)];
  const pageRows = orm.select().from(sites).where(and(matches, categories[status])).orderBy(...order(sites))
    .limit(limit).offset(offset).as('site');
  const results = await orm.select().from(totals).leftJoin(pageRows, sql`true`).orderBy(...order(pageRows));
  const { sitesRevision, ...counts } = results[0].totals;
  const rows = results.map(result => result.site).filter(Boolean);
  const items = rows.map(row => {
    const isApproved = Boolean(row.isApproved);
    return {
      id: row.id, siteName: row.siteName, siteDescription: row.siteDescription,
      siteUrl: row.siteUrl.toString(), faviconUrl: row.faviconUrl.toString(), isApproved,
      createdAt: row.createdAt.toISOString(), deletedAt: row.deletedAt?.toISOString() ?? null, status: row.deletedAt ? 'deleted' : isApproved ? 'approved' : 'pending',
    };
  });
  return Response.json({ items, page, limit, counts, sitesRevision, total: counts[status] });
}

export function moderationTargets(action, rawId, request, body) {
  let ids;
  if (rawId !== undefined) ids = [positiveInteger(rawId, 'id')];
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
  if (action === 'approve') {
    const last = await lastPosition(ctx);
    await assignPositions(ctx, changedIds, changedIds.map((_, i) => last + i + 1), true);
  } else {
    const deletedAt = action === 'delete' ? new Date(now) : null;
    await write(ctx, orm.update(sites).set({ deletedAt }).where(idList(ctx, sites.id, changedIds)));
  }
  const approvedListChanged = action === 'approve' || changed.some(row => row.isApproved);
  if (approvedListChanged) {
    await write(ctx, orm.update(settings).set({ sitesRevision: sql`${settings.sitesRevision} + 1` }).where(eq(settings.id, 1)));
  }
  return { changedCount, approvedListChanged };
}
