'use strict';

import { and, eq, sql } from 'drizzle-orm';
import { invalidField } from '../http.js';
import { channels, fieldError } from './channels.js';
import { supportsLocale } from './messages.js';

function knownChannel(channel) {
  return typeof channel === 'string' && Object.hasOwn(channels, channel);
}

export function validateSettings({ channel, params, locale }) {
  if (!knownChannel(channel)) throw invalidField('channel', 'INVALID_FORMAT', 'Select a notification channel.');
  if (!supportsLocale(locale)) throw invalidField('locale', 'INVALID_FORMAT', 'Select a supported language.');
  const values = {};
  for (const field of channels[channel].fields) {
    const value = params?.[field];
    const error = fieldError(field, value);
    if (error) throw invalidField(field, error, 'Check the notification settings.');
    if (value?.trim()) values[field] = value.trim();
  }
  return { channel, params: values, locale };
}

export function encodeParams({ channel, params }) {
  return JSON.stringify({ version: channels[channel].version, ...params });
}

export function sameDestination(current, next) {
  return !current.issue && current.channel === next.channel && encodeParams(current) === encodeParams(next);
}

// A future format must survive reads by older instances during a rollout.
// Convert known older versions here, in memory only, before validating.
export function decodeSettings(row) {
  const { enabled, channel, locale, lastErrorCode, lastErrorAt } = row;
  const settings = { enabled, channel, params: {}, locale, lastErrorCode, lastErrorAt, issue: null };
  if (!enabled && channel === null && row.params === null) return settings;
  if (!knownChannel(channel)) return { ...settings, channel: null, issue: channel ? 'NOTIFICATION_UPGRADE' : 'NOTIFICATION_INVALID' };
  try {
    const params = JSON.parse(row.params);
    if (Number.isInteger(params?.version) && params.version > channels[channel].version) {
      return { ...settings, issue: 'NOTIFICATION_UPGRADE' };
    }
    if (params?.version === channels[channel].version) {
      return { ...settings, ...validateSettings({ channel, params, locale }) };
    }
  } catch {
    // Keep unreadable data in storage until the administrator replaces it.
  }
  return { ...settings, issue: 'NOTIFICATION_INVALID' };
}

export async function readSettings({ orm, schema: { notificationSettings: table } }) {
  const [row] = await orm.select().from(table).where(eq(table.id, 1));
  return row;
}

// Reserve the outcome for the newest submission without holding a connection
// while contacting a provider. MySQL has no UPDATE ... RETURNING.
export function beginDelivery(database) {
  const reserve = async ctx => {
    const { orm, schema: { notificationSettings: table } } = ctx;
    const claim = orm.update(table).set({ revision: sql`${table.revision} + 1` })
      .where(and(eq(table.id, 1), eq(table.enabled, true)));
    if (ctx.dialect !== 'mysql') return (await claim.returning())[0];
    const [result] = await claim;
    if (result.affectedRows) return readSettings(ctx);
  };
  return database.dialect === 'mysql' ? database.transaction(reserve) : database.withConnection(reserve);
}

export function recordDelivery(database, revision, code, previousErrorAt) {
  return database.withConnection(({ orm, schema: { notificationSettings: table } }) => orm.update(table)
    .set({
      lastErrorCode: code, lastErrorAt: code ? new Date() : null,
      // A matching test that clears a warning supersedes older submissions still in flight.
      revision: previousErrorAt ? sql`${table.revision} + 1` : undefined,
    })
    .where(and(eq(table.id, 1), eq(table.revision, revision), eq(table.enabled, true),
      previousErrorAt ? eq(table.lastErrorAt, previousErrorAt) : undefined)));
}
