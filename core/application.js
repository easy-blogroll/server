'use strict';

import { databaseConfig } from './database/config.js';
import { openDatabase } from './database/adapter.js';
import { assertDatabaseReady } from './database/readiness.js';
import { bindApplication } from './service.js';

export { bindApplication };

export async function createApplication(env, dependencies = {}) {
  const database = openDatabase(databaseConfig(env), { onPool: dependencies.onPool });
  try {
    await assertDatabaseReady(database);
    const app = bindApplication(database, env, dependencies);
    await app.prepare();
    return app;
  } catch (error) {
    await database.close();
    throw error;
  }
}
