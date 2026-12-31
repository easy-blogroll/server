'use strict';

import { sql } from 'drizzle-orm';

// Older deployments may still approve a site without setting sort_order.
export const position = sites => sql`coalesce(${sites.sortOrder}, ${sites.id})`;
export const publishedOrder = sites => [position(sites), sites.id];
