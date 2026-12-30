'use strict';

import { drizzle } from 'drizzle-orm/d1';
import { readinessQueries, checkD1Installation } from './d1-readiness.js';
import * as schema from './d1-schema.js';

export function openD1Database(binding) {
  // D1 directs calls made on the original binding to the primary, including
  // when read replication is enabled. Revoked sessions and keys need fresh reads.
  const orm = drizzle(binding);
  async function query(statement, params = []) {
    const { results } = await binding.prepare(statement).bind(...params).all();
    return results;
  }
  const db = { dialect: 'd1', binding, orm, schema, query };
  return {
    dialect: db.dialect,
    binding,
    withConnection: work => work(db),
    query,
    close: async () => {},
  };
}

export async function assertD1Ready(database) {
  const results = await database.binding.batch(readinessQueries.map(query => database.binding.prepare(query)));
  checkD1Installation(results.map(result => result.results));
}
