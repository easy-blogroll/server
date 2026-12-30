# Repository Guidelines

## Project overview

Easy Blogroll connects one blog to a self-hosted service managed by one administrator. The current plugin supports Hexo with NexT.
Visitors submit links, the owner moderates them, and the next blog build publishes approved links alongside manual entries.
Keep the design simple for this low-concurrency workload.

## Documentation and ownership

- [APIS.md](APIS.md) defines HTTP behavior. Update it with any change to a request, response or side effect.
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) defines storage, migrations and readiness checks. Keep it aligned with all three schemas.
- [README.md](README.md) and the [user guides](https://github.com/easy-blogroll/site/blob/master/zh/guide/getting-started.md) cover setup, deployment and operation.
- Review [TASKS.md](TASKS.md) and update open tasks when their status changes.

## Architecture and business rules

### Server

- Serve the admin portal and versioned APIs together on one origin. Derive it from trusted request information for write checks, cookies and Passkeys.
  Trust forwarded headers only from explicitly trusted peers that overwrite them. Allow HTTP only on development loopback addresses.
- Verify public submissions with Turnstile. Never fetch submitted site or favicon URLs.
- Keep owner imports separate from public submission rules. Parse NexT blocks without executing templates, preserve address spelling and optional fields, and skip exact duplicates including trashed addresses.
- Treat approval and deletion independently. Restore by clearing the deletion timestamp only. Keep deleted links indefinitely until the owner explicitly deletes them permanently from the admin portal.
- Make each moderation or import batch atomic. Independent maintenance operations may commit separately and must be safe to retry.
- Validate the current database-backed build secret before serving the approved list, including cache hits. Key changes and published-list changes must take effect across instances.
- When the approved list changes, commit first, invalidate the cache, then offer deployment. Webhook failure must leave committed changes intact. Retry all currently configured targets.
- Preserve the single-admin model, session revocation and one-time recovery behavior. Keep build and TOTP encryption keys independent and persistent across instances.
  Protect database backups because they include both the encryption key and encrypted TOTP seeds.

### Admin portal

- Keep link management and settings as the two authenticated pages. Manage Webhooks in Settings.
- Use focused React components and shared context where needed. Prefer RSuite controls and default themes. Keep custom CSS focused on layout.
- Preserve keyboard access, accessible names, password-manager autofill and browser preferences for language and theme.
- Use i18next and react-i18next with bundled catalogs. Update `en`, `zh-hans` and `zh-hant` together in the affected package.
- Search by case-insensitive substring. Respect input method composition, ignore superseded responses and keep filters usable while loading.
- Limit selection to the current page, clear it on filter or page changes and act only on eligible rows. Show the approval state of deleted links.
- Load and retry settings sections independently. Keep unrelated actions available.
- Report actual changed counts and localize structured errors near the affected controls. Keep short results separate from persistent deployment and retry prompts.
  Distinguish a successful Webhook request from a completed deployment.

### Storage and deployment

- Use Drizzle. For schema changes update MySQL, PostgreSQL and D1 together, generate and review migrations, and test all three engines.
- Guard D1 writes that depend on earlier reads with SQL preconditions in atomic batches. Read authentication state and build keys from the primary.
- Share application code, admin assets and migrations. Keep platform adapters under `{docker,vercel,cloudflare}/`.
- Preserve both Cloudflare entry points. The deployment button uses the repository root and its provisioned D1 binding.
  Manual Workers Builds use `cloudflare` with `D1_DATABASE_ID`. Keep both Wrangler configurations aligned.
- Skip preview publication without a preview ID. Never fall back to the production database for previews.
- Stop publication on migration failure and check readiness before serving requests. After the first release, keep migrations compatible with the previous running version.

## Subagents and handoff

- The main agent owns planning, shared files, delegation, integration and user communication. Work within the requested scope.
- Delegate independent server work and tests to `server_fullstack`.
  Ask `reviewer` to check each milestone's diff and verification evidence read-only. Report locations, triggers, impact and unverified checks.
- Specify editable files, dependencies, contracts and acceptance checks. Repeat this escalation rule in every assignment.
  Resolve routine choices locally. For blockers or decisions outside scope, pause affected work and send the main agent evidence, options and a recommendation.
  Continue independent work. Only the main agent asks the user about unresolved material requirements or authorization.
- The main agent resolves routine contract questions, verifies acceptance, updates task status and proceeds within scope.

## Development conventions

- Follow `.editorconfig`. Use strict JavaScript, single quotes, semicolons, multiline trailing commas and a final newline.
- Use kebab-case filenames, camelCase identifiers and SCREAMING_SNAKE_CASE constants. Prefer functional patterns and maintained libraries.
- Group admin code under `admin/src/` by responsibility in `pages/`, `components/`, `context/`, `hooks/`, `api/` and `i18n/`.

## Testing and verification

From the repository root, run `pnpm install --frozen-lockfile`, `pnpm build` and `pnpm test`.

- Use `node:test` and place focused regression cases in `test/<feature>/*.test.js`. Maintain at least 80% branch coverage.
- Use jsdom for browser behavior. For public API changes, validate compatibility with the [NexT plugin](https://github.com/easy-blogroll/hexo-next-easy-blogroll).
- For server changes, start the service with test configuration and exercise the affected behavior. Follow [Run tests](README.md#run-tests) for real database and Wrangler prerequisites. Report skipped checks.
- Verify migration, startup and release changes on the affected engines and deployment targets, including failure and retry paths.

## Commits and pull requests

- Each implementation subagent creates one focused local semantic commit per assignment after acceptance, tests and smoke checks pass with only the intended changes and committed dependencies.
  Include all required runtime files. If a dependency or check is pending, report the blocker and keep the task open until resolved.
- The main agent coordinates staging and commits one agent at a time. Preserve existing staged changes and other contributors' work.
  Check the staged diff before committing and report the commit SHA, changed files, verification results and remaining issues.
- Explain behavior changes, checks and related issues in pull requests. Include screenshots for visible admin changes.
