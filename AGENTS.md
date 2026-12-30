# Easy Blogroll server

Design for one administrator and one low-traffic blog. Visitors submit links, the owner moderates them and the next blog build publishes approved links.

## Where to look

- Update [APIS.md](APIS.md) with changes to requests, responses or side effects.
- Keep [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) aligned with all schemas, migrations and readiness checks.
- For admin changes, follow the [portal guide](admin/README.md) for React, RSuite, accessibility and localization.
- For setup and deployment, check [README.md](README.md) and the [user guides](https://github.com/easy-blogroll/site/blob/master/zh/guide/getting-started.md).
- Review [open tasks](TASKS.md) and update them when their status changes.

## Security and consistency

- Serve the portal and versioned APIs on one trusted origin for writes, cookies and Passkeys. Allow HTTP only on development loopback.
  Trust forwarded headers only from explicitly trusted peers that overwrite them.
- Require Turnstile for public submissions. Never fetch submitted site or favicon URLs.
- Handle [owner imports](APIS.md#import-next-links) separately. Parse NexT blocks without executing templates.
- Keep approval independent of deletion. Retain trash indefinitely until the owner explicitly purges it in the portal.
- Make each moderation or import batch atomic. Independently committed maintenance operations must be retryable.
- Check the current database build secret even on cache hits. Propagate key and published-list changes across instances.
- Commit list changes before invalidating the cache, then offer deployment. Webhook failures must leave committed data intact.
- Preserve session revocation and one-time recovery. Keep build and TOTP encryption keys separate and persistent across instances.
  Protect backups containing both keys and encrypted TOTP seeds.

## Storage and releases

- Update Drizzle schemas together, generate and review migrations, and test MySQL, PostgreSQL and D1 on schema changes.
- On D1, read auth state and build keys from the primary. Guard read-dependent writes with SQL preconditions in atomic batches.
- Share application code, admin assets and migrations across adapters in `docker/`, `vercel/` and `cloudflare/`.
- Keep both [Cloudflare entry points](README.md#cloudflare-workers) and Wrangler configs aligned. Skip previews without a preview database ID. Never use production data for previews.
- Stop publication on migration failure. Check readiness before serving traffic. After first release, support the previous running version during migrations.

## Development and acceptance

- Prefer functional patterns. Reserve SCREAMING_SNAKE_CASE for named constants.
- Delegate independent implementation to `server_fullstack` and milestone reviews to read-only `reviewer`.
- Run `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm build` and `pnpm test:coverage`. See [test prerequisites](README.md#run-tests) for real databases and Wrangler.
- Add focused `node:test` regressions in `test/<feature>/*.test.js`.
- Exercise affected behavior on a test server. Check public API changes against the [NexT plugin](https://github.com/easy-blogroll/hexo-next-easy-blogroll).
- Test migration, startup and release changes on affected engines and targets, including failure and retry paths.
- Coordinate staging through the main agent. Make semantic commits only after checks pass and dependencies are committed.
  Include required runtime files. Report commit IDs and changed files. Keep blocked tasks open.
- In PRs describe behavior changes, checks and related issues. Include screenshots for visible portal changes.
