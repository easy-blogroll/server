# Easy Blogroll

Easy Blogroll is a self-hosted blogroll management system that automates link submissions, moderation, and publishing through integrations with blogging platforms.

Use the [Hexo NexT plugin](https://github.com/easy-blogroll/hexo-next-easy-blogroll) to connect your blog. See the [English and Chinese guides](https://github.com/easy-blogroll/site) for installation and operation.

## Set up the server

Use a MySQL or D1 database or a PostgreSQL schema without Easy Blogroll tables or migration history. Unrelated tables can stay. Reserve the migration ledger for this application. Use a separate target for the registration-based portal and for development installations predating the consolidated MySQL and D1 baselines. For Cloudflare, follow the [D1 setup](#cloudflare-workers).

For Docker, local Node and Vercel, use one account for migrations and runtime.

- **MySQL**. Grant access to create and update tables and read and write rows. Grant `REFERENCES` for foreign keys.
- **PostgreSQL**. For an existing empty schema, grant the account `ALL PRIVILEGES` on that schema, for example `GRANT ALL PRIVILEGES ON SCHEMA blogroll TO blogroll_app`. Only grant database-level `CREATE` if migrations need to create a missing schema. Application tables and the migration ledger share the selected schema. Custom schemas never fall back to `public`. Changing the schema selects a different installation and leaves existing data in place. See [PostgreSQL installation and isolation](DATABASE_SCHEMA.md#postgresql-installation-and-isolation).

| Environment variable | Value |
| --- | --- |
| `DATABASE_URL` | `postgresql://user:password@host/database` or `mysql://user:password@host/database`. Add `?sslmode=verify-full` when the connection requires certificate-verified TLS. |
| `PG_SCHEMA` | Optional PostgreSQL schema, default `public`. You can also set it in `DATABASE_URL`, for example `postgresql://user:password@host/database?schema=blogroll&sslmode=verify-full`. |
| `PG_HOST`, `PG_USER`, `PG_DATABASE` | PostgreSQL host, login and database name. `PG_PORT` and `PG_PASSWORD` are optional. |
| `MYSQL_HOST`, `MYSQL_USER`, `MYSQL_DATABASE` | MySQL host, login and database name. `MYSQL_PORT` and `MYSQL_PASSWORD` are optional. |
| `BLOGROLL_ADMIN_PASSWORD` | A strong, unique owner password supplied at runtime. Keep it out of the Hexo build and client bundle. |
| `TURNSTILE_SECRET_KEY` | Secret key for the Cloudflare Turnstile widget used by NexT. |

Use a direct `DATABASE_URL` or the individual connection variables for one engine. Vercel production builds require `DATABASE_URL`. If you supply the same setting twice, both values must agree. The server ignores the old `MYSQL_DB_*`, `PG_DB_*` and `MYSQL_SCHEMA` aliases. Use `MYSQL_DATABASE` or `PG_DATABASE` for the database name. `PG_SCHEMA` selects a schema within the PostgreSQL database.

PostgreSQL schema names must match `^[a-z_][a-z0-9_-]{0,62}$`. Names starting with `pg_` and the name `information_schema` are reserved.

For Neon, use a direct URL such as `postgresql://user:password@host/database?schema=blogroll-test&sslmode=verify-full&channel_binding=require`. Easy Blogroll handles `schema` separately and passes `channel_binding` unchanged to `pg`. The current driver does not enforce channel binding through this parameter.

The server warns and skips unknown ordinary URL options. Warnings identify the option without logging its value. Invalid settings and unsupported security options stop startup.

Outside production (`NODE_ENV` unset or different from `production`), MySQL connections to `localhost`, `127.0.0.1` or `::1` without TLS may request the server’s RSA key during authentication. Use verified TLS for remote databases and forwarded ports.

For a local server, export the settings and run the following from the repository root with Node 24.22.1 or later in the 24.x series and pnpm 12.21.0.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open `http://localhost:3000` and sign in with the configured password. A missing password returns HTTP 503 on the admin portal. Use a separate secret for preview deployments.

To rotate the password, update the runtime secret on all instances, redeploy and block access to older deployments. New credentials revoke existing sessions and pending sign-in flows. Keep your authenticator and passkeys.

Local startup applies pending migrations. Only the first installation generates keys. If startup detects missing tables, inconsistent structure or missing installation records, stop and check the database and schema selection. Restore a consistent backup or explicitly initialize a new target. The service never clears a damaged installation or regenerates its missing keys. Keep database backups private because they contain the automatically managed keys.

### Docker

For a published release, skip the build and replace the local image name `easy-blogroll` in the commands below with `ghcr.io/easy-blogroll/server:1.0.0` or `docker.io/boris1993/easy-blogroll-server:1.0.0`. Both registries receive the same tags for Linux amd64 and arm64. See [Releases](#releases) for registry configuration.

To build from source, run the following from the repository root. Put the server settings in an environment file and use a database address the container can reach.

```sh
docker build -f docker/Dockerfile -t easy-blogroll .
docker run --rm --env-file .env -e NODE_ENV=development -p 127.0.0.1:3000:3000 easy-blogroll
```

For a mounted Docker secret, set `BLOGROLL_ADMIN_PASSWORD_FILE` to its path inside the container. This takes precedence over the password environment variable.

The container runs migrations before opening port 3000. If startup fails, check the output in the terminal where you ran `docker run`. To run only migrations, use the same image and keep the same database settings in `.env`.

```sh
docker run --rm --env-file .env easy-blogroll node scripts/db-migrate.js
```

After migrating separately, set `BLOGROLL_AUTO_MIGRATE=false` when starting the container. The server will still check that the database is ready.

If your Docker engine forwards the published port through its bridge gateway and the app returns `403`, add that gateway's IP to `TRUSTED_PROXY_IPS` for the local container. For native local development, run the server directly as shown above.

For production, keep the application port private and have your HTTPS proxy connect from a fixed address. Set `TRUSTED_PROXY_IPS` to the proxy address as seen by the application, for example `172.28.0.2` for a proxy at that address on the same private Docker network. For a dual-stack connection, list the proxy's exact IPv4 and IPv6 addresses separated by a comma. Configure the proxy to accept requests for your admin hostname and reject unmatched hostnames. The HTTPS server block in Nginx can use the following location, where `blogroll` is the application container name. The service runs expired session and authentication flow cleanup at startup and hourly.

```nginx
location / {
    proxy_pass http://blogroll:3000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

### Vercel

Under **Settings → Build and Deployment**, set **Root Directory** to `vercel`, enable **Include source files outside of the Root Directory in the Build Step**, and choose Node 24.x. Clear any previous Build Command or Output Directory override. The wrapper uses `@vercel/node` to build `index.mjs` and runs its `vercel-build` script before packaging the function. Under **Settings → Environment Variables**, enable **Automatically expose System Environment Variables** and add `BLOGROLL_ADMIN_PASSWORD`, `ENABLE_EXPERIMENTAL_COREPACK=1`, `TURNSTILE_SECRET_KEY`, and a random `CRON_SECRET`. The server uses `CRON_SECRET` to authorize daily cleanup. [Vercel configuration](vercel/vercel.json) · [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq#can-i-share-source-files-between-projects-are-shared-packages-supported) · [Vercel build settings](https://vercel.com/docs/builds/configure-a-build#corepack)

In **Environment Variables**, add the direct database connection as `DATABASE_URL` for **Production**. The production build uses it to migrate the database on each release, and the deployed function uses the same account to serve requests. For **Preview**, set `DATABASE_URL` to a separate database and initialize it before deploying using `pnpm db:migrate` from the repository root with the preview database connection. If you use `PG_SCHEMA`, set it consistently for migration and runtime in each environment. [Vercel environment variables](https://vercel.com/docs/environment-variables)

Check the deployment's **Build Logs** if the production migration fails. The Vercel function checks that the database is ready and returns `503` when initialization is incomplete.

### Cloudflare Workers

Choose the deployment path that matches your setup. Both paths use the same Worker, apply pending D1 migrations and check database readiness before upload. Use `pnpm run deploy --dry-run --outdir dist` for a build check without running remote migrations.

- **New Worker**. Use [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Feasy-blogroll%2Fserver) with the repository root as **Root directory**. Cloudflare provisions D1 and writes the database ID to the [root Wrangler configuration](wrangler.json). The release script reads the `DB` binding unless you override it with `D1_DATABASE_ID`. See [automatic resource provisioning](https://developers.cloudflare.com/workers/platform/deploy-buttons/#automatic-resource-provisioning).
- **Connect an existing Worker manually**. In the same account, open **Storage & databases → D1**, [create an empty database](https://developers.cloudflare.com/d1/get-started/) named `easy-blogroll`, and copy its ID. Connect the Git repository, set **Root directory** to `cloudflare` and paste the ID as `D1_DATABASE_ID` under **Settings → Build → Build variables and secrets**. Leave the placeholder in the [wrapper configuration](cloudflare/wrangler.json).

In the Worker, set `BLOGROLL_ADMIN_PASSWORD` and `TURNSTILE_SECRET_KEY` under **Settings → Variables & Secrets**. The Worker runs cleanup hourly.

The Wrangler configuration uses the account's default CPU limit. Workers Free includes D1, static assets and hourly triggers within plan quotas. Check CPU usage during cold starts and sign-in. Use Workers Paid if authentication exceeds that limit. [Workers CPU limits](https://developers.cloudflare.com/workers/platform/limits/#cpu-time) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)

When using the button, confirm the build and deploy commands on the deployment form before starting. For either path, check these production branch settings under **Settings → Build**.

| Setting | Value |
| --- | --- |
| Build command | `pnpm run build` |
| Deploy command | `pnpm run deploy` |
| Build variable | `NODE_VERSION=24.22.1` |

Under **Build → API token**, select a Workers Builds API token with **Account → D1 → Edit** permission for this account. If the first deployment fails, open **Build logs**, correct the token permissions or database binding indicated by the error, then retry the deployment. [Cloudflare wrapper scripts](cloudflare/package.json) · [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#build-variables-and-secrets) · [Build API token](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token)

After the first D1 deployment, open the Worker URL and sign in using the configured password. In **Settings → Build secret**, copy the new build secret into `BLOGROLL_BUILD_SECRET` in your Hexo build environment. Switching an existing Worker starts a fresh installation and leaves the old database and Hyperdrive resources in place. You can remove the old Cloudflare build variables `HYPERDRIVE_ID`, `HYPERDRIVE_PREVIEW_ID`, and `DATABASE_URL` once the D1 deployment is live.

For optional previews, create a separate D1 database named `easy-blogroll-preview`, add its ID as the preview build secret `D1_PREVIEW_DATABASE_ID`, and set **Preview command** to `pnpm run preview`. The script migrates and binds the database you select. Copy the ID from the separate preview database. When both database IDs are available to the preview build, the script also checks that they differ. With the preview ID left blank, the command logs a skip and exits successfully. [Preview database migrations](https://developers.cloudflare.com/workers/previews/resources/#d1-migrations)

If the dashboard shows **Set up Worker Previews** under **Settings → Builds**, follow that setup before enabling the preview command. For link submissions in previews, add a Turnstile secret separately under **Settings → Variables & Secrets → Previews Base** as `TURNSTILE_SECRET_KEY`. [Switch existing preview builds](https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/#existing-workers-connected-to-builds) · [Preview secrets](https://developers.cloudflare.com/workers/previews/configuration/#secrets)

From the repository root, use `pnpm --dir cloudflare run db:migrate` to apply migrations to the local D1, then use `pnpm --dir cloudflare run build` and `pnpm --dir cloudflare exec wrangler dev --local` to run the Worker. Run one migration command at a time for the same local database. If Wrangler reports a locked database, wait for the other process to finish and rerun the command.

## Connect a NexT site

Follow the [plugin installation instructions](https://github.com/easy-blogroll/hexo-next-easy-blogroll#connect-a-next-site). Configure the service origin and public Turnstile site key in the NexT theme.

In the admin portal, open **Settings → Build secret**, then click **Show** and **Copy**. Paste the value into a secret named `BLOGROLL_BUILD_SECRET` in your Hexo build environment. On GitHub Actions, add it under **Settings → Secrets and variables → Actions** and pass it to the build step as `BLOGROLL_BUILD_SECRET`. Run `pnpm exec hexo generate --bail` with that environment variable available to Hexo. Keep the key out of the theme configuration and published files. If you reset the key, copy the new value before building again.

## Submission notifications

Open **Settings → Blogroll request notifications** to configure one Bark, DingTalk or Telegram destination. The server sends the site name, URL and description to that destination after accepting a public submission. A test uses the current form without saving. Click **Save changes** to apply the settings. Delivery runs in the background without retries. Check the admin portal for delivery warnings.

Only grant administrator access to someone trusted to choose outbound network destinations. Bark and DingTalk allow private addresses and custom ports. Use HTTPS or a trusted local network. Database backups and the authenticated settings response contain plaintext credentials. Protect them accordingly. See the [notification API](APIS.md#submission-notifications).

## Run tests

From the repository root, run `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm build` and `pnpm test:coverage`.
Use `pnpm format` to fix layout issues and `pnpm test` to run tests without coverage.
CI requires 80% aggregate branch coverage across application modules loaded by the tests, including transformed admin JSX. Node.js 24 omits files that never load.

To include the real database integration tests, set `TEST_MYSQL_URL` and `TEST_PG_URL` for disposable database instances. The test users need permission to create and drop isolated test databases. The PostgreSQL test user must also be able to create and drop temporary login roles.

To also exercise the Cloudflare runtime with local D1, build the admin UI and set `TEST_WRANGLER` to the absolute path to `cloudflare/node_modules/.bin/wrangler` before running the suite.

## Releases

The upstream repository releases the root package only. Keep it private on npm. Allow the workflow to publish packages to the organization. Before pushing to `master`, configure these repository settings under **Settings → Secrets and variables → Actions**.

| Setting | Kind | Value |
| --- | --- | --- |
| `RELEASE_PLEASE_TOKEN` | Secret | GitHub token with read and write access to Contents, Issues and Pull requests for this repository |
| `DOCKERHUB_USERNAME` | Variable | Docker Hub login with push access to the `boris1993` namespace |
| `DOCKERHUB_TOKEN` | Secret | Docker Hub access token with read and write access |

GHCR uses the built-in GitHub token. Ensure this repository can publish to the `easy-blogroll` organization. Verify public visibility on both registries after the first push if anonymous pulls are intended.

Push Conventional Commits to `master`. After CI passes, Release Please maintains a release PR with the changelog, package version and release manifest. The empty initial manifest starts at `1.0.0`. Review migration compatibility and upgrade notes before merging. Merging the PR creates the Git tag and GitHub Release after checks pass. The workflow then checks the tagged package version, tests the amd64 container against disposable PostgreSQL and publishes both architectures. For example, `v1.2.3` publishes `1.2.3`, `1.2`, `1` and `latest` to both registries.

A GitHub Release can exist before both image pushes finish. If publication fails, correct the cause and re-run failed jobs or use **Actions → Release server → Run workflow** on `master` to rebuild the latest stable release. This can replace a partially published image. Older releases cannot move the floating tags back.
