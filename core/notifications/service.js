'use strict';

import { deliverNotification } from './delivery.js';
import { beginDelivery, decodeSettings, recordDelivery } from './settings.js';

export async function notifySubmission(database, site, fetch) {
  try {
    const row = await beginDelivery(database);
    if (!row) return;
    const settings = decodeSettings(row);
    if (settings.issue) {
      console.error('Blogroll notification skipped:', settings.issue);
      return;
    }
    const failure = await deliverNotification(settings, site, fetch);
    if (failure) console.error('Blogroll notification failed:', failure);
    await recordDelivery(database, row.revision, failure);
  } catch {
    // Neither database exceptions nor network errors are safe to log verbatim.
    console.error('Could not process the blogroll notification.');
  }
}
