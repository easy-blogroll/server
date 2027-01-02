# HTTP API v1

The Hexo form, the generator and the admin portal use the contracts below.
Paths are relative to the origin serving the API.
See [AGENTS.md](AGENTS.md) for the project design and [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) for persistence and transactions.

## Wire conventions

| Caller            | Credentials                                | Scope                                          |
|-------------------|--------------------------------------------|------------------------------------------------|
| Visitor's browser | Turnstile token in the submit body         | Submit a site for review                       |
| Hexo build        | `Authorization: Bearer <shared secret>`    | Read the published list                        |
| Admin portal      | Same-origin session cookie issued at login | Manage sites, account settings and deployments |

Bodies and responses use UTF-8 JSON unless a route specifies an empty body.
Send `Content-Type: application/json` with JSON bodies.
A `204` has no body.
IDs in JSON are positive integers, except opaque authentication flow IDs and WebAuthn values.
Timestamps are UTC RFC 3339 strings. Request fields are required unless marked optional.

Request errors use a stable, specific `code` and a human-readable `message`. The optional `field` identifies the request field and `line` identifies a known, one-based import source line. Optional `params` carries numeric bounds. The admin portal and public form translate the code and interpolate these fields. They use a localized generic message for unknown errors.

```json
{
  "error": {
    "code": "TOO_LONG",
    "field": "siteDescription",
    "params": { "max": 100 },
    "message": "Use at most 100 characters."
  }
}
```

Field validation returns HTTP 400. `REQUIRED`, `INVALID_TYPE`, `INVALID_UNICODE`, `LINE_BREAK`, `INVALID_FORMAT`, `INVALID_HTTPS_URL` and `INVALID_WEBHOOK_URL` distinguish causes without requiring consumers to parse the message. `TOO_SHORT` sends `params.min`, and `TOO_LONG`, `TOO_MANY_BYTES` and `TOO_MANY_COLUMNS` send `params.max`. String length counts Unicode code points. `OUT_OF_RANGE` sends both `params.min` and `params.max`.

A request without valid authentication returns `401 UNAUTHENTICATED` where authentication is required.
A rejected admin origin returns `403 ORIGIN_DENIED`.
An unknown resource returns `404 NOT_FOUND`. Throttled requests return `429 RATE_LIMITED`.
Reject malformed JSON with `400 INVALID_JSON` and unsupported body types with `415 UNSUPPORTED_MEDIA_TYPE`.
JSON bodies over 32 KiB return `413 PAYLOAD_TOO_LARGE` with `params.max: 32768`.
Unexpected failures use `500 INTERNAL_ERROR`.
On Vercel and Cloudflare Workers, requests that need an unavailable or uninitialized database can return `503 DATABASE_UNAVAILABLE`.
Route-specific codes below use the same envelope.

Serve the admin portal and its API on the same origin.
Use an opaque, host-only `HttpOnly` session cookie with `Path=/`, `SameSite=Strict` and `Secure` in production.
Check the portal origin on browser requests that change admin state, including login.
Send `Cache-Control: no-store` on API responses.
The generator cache lives inside the service.

## Submission and generation

### `POST /api/v1/submit`

The NexT form can be hosted on a separate origin and sends JSON without browser credentials.
`OPTIONS /api/v1/submit` returns `204` and allows the `POST` method and the `Content-Type` header.
The preflight and every submit response include `Access-Control-Allow-Origin: *`.

```json
{
  "siteName": "Alice's blog",
  "siteDescription": "Notes on Hexo",
  "siteUrl": "https://EXAMPLE.com/zh",
  "faviconUrl": "https://example.com/favicon.ico",
  "turnstileToken": "<token from the widget>"
}
```

1. Require all five fields to be nonempty strings.
   Check the four raw site fields for line breaks before trimming or parsing, including CR, LF and Unicode line separators.
   Reject NUL and ill-formed Unicode. The Turnstile token accepts up to 2048 characters.
   Reject invalid input before contacting Cloudflare.
   Trim the site fields.
   After trimming, `siteName` accepts 1 to 20 Unicode code points and `siteDescription` accepts 1 to 100.
2. Require an absolute HTTPS URL with a `https://` prefix (scheme compared case-insensitively), a host and no credentials for each URL field.
   Validate locally with the WHATWG URL parser.
   Store `url.href`, including any path, query or fragment.
   Preserve path case.
   Never fetch either submitted URL. [Node.js URL API](https://nodejs.org/api/url.html#the-whatwg-url-api)
3. Call Siteverify with the server-side `TURNSTILE_SECRET_KEY` and the submitted token.
   Require a successful result with the widget action `blogroll_submit`.
   If Siteverify rejects the token or the action differs, return `400 INVALID_TURNSTILE`.
   Return `503 TURNSTILE_UNAVAILABLE` when a service, network or configuration failure prevents verification.
   Neither failure writes a row. [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
4. Insert a pending site and return `201 {"status":"pending"}` after commit.
   A conflict on the same normalized site URL returns `409 SITE_URL_EXISTS`, including while the existing row is in the trash.
   A favicon can be shared by multiple sites.
   If the database rejects an oversized URL, return `400 TOO_MANY_BYTES` with `params.max: 2048` for that field. [URL storage limits](DATABASE_SCHEMA.md#sites)

5. After a successful insert, dispatch one [notification](#submission-notifications) in the background if enabled. Send the normalized name, URL and description. Skip rejected requests, duplicate URLs, owner imports and moderation. Delivery errors never change the submission response or its committed state. There is no automatic retry.

Before sending, the form rejects the target linkgrid delimiter in any of the four site fields.
It uses the default pipe character when it cannot detect a delimiter.
After submission the form shows the outcome and resets the widget on every attempt.
It clears the four site fields only after `201`.

### `GET /api/v1/sites`

Check the build bearer secret on every request, including cache hits.
A missing or invalid secret returns `401 UNAUTHENTICATED` with `WWW-Authenticate: Bearer`.
The service limits each running instance to 60 authenticated requests per minute by default.
Set `BLOGROLL_SITES_LIMIT_PER_MINUTE` to change that limit.
The service generates and persists its build secret. Copy it from Settings into `BLOGROLL_BUILD_SECRET` in the Hexo build environment. The build reads it at generation time.
A reset makes the old secret invalid for subsequent requests, including requests to other instances with a warm published list.

Return `200` with a bare array of approved, non-deleted sites in the saved display order, with ascending ID as a tie-breaker.
An empty result is `[]`.
Each element contains exactly the four fields consumed by the plugin.

```json
[
  {
    "siteName": "Alice's blog",
    "siteUrl": "https://example.com/zh",
    "siteDescription": "Notes on Hexo",
    "faviconUrl": "https://example.com/favicon.ico"
  }
]
```

The generator makes one fetch per eligible build, including incremental builds.
A failed request, an unsuccessful HTTP status, invalid JSON or a JSON root other than an array fails the build.
Within a valid array, the generator logs a warning for each invalid or unrenderable row and skips it. Valid rows retain their order.
An empty array generates zero entries at the marker. Imported links can include HTTP or relative references. An empty description or favicon is emitted as an empty field so Hexo can apply the active NexT block defaults.

## Admin sign-in

`GET /` redirects to `/admin`. An unauthenticated visit to either protected page redirects to `/admin/login`. A signed-in visit to the login page redirects to `/admin`.
The service derives the public origin from the platform request URL or the Node connection and validated host, using forwarded protocol only from a trusted reverse proxy.
Use HTTPS in production. Local development may use an HTTP loopback origin. The service checks browser writes against the derived origin and uses it for session cookie security and the WebAuthn relying party ID.
Use `http://localhost` with the development port to test passkeys. Passkey options return `503 PASSKEY_UNAVAILABLE` when the origin uses a literal IP address.

| Method and path                      | Request                                            | Success                                                                                           |
|--------------------------------------|----------------------------------------------------|---------------------------------------------------------------------------------------------------|
| `POST /api/v1/login`                 | Password or passkey variant below                  | `200 {"recoveryCodeRotated":false}` and a fresh session cookie.                |
| `POST /api/v1/login/passkey/options` | `{}`                                               | `200` with `flowId` and WebAuthn `publicKey` request options.                                     |
| `GET /api/admin/v1/session`          | No body                                            | `204` for a valid session.                                                   |
| `POST /api/v1/logout`                | No body                                            | `204`. Destroy the current session and expire the cookie. Repeated logout also clears the cookie. |

The installer creates a single owner identity. Configure the runtime secret `BLOGROLL_ADMIN_PASSWORD` on each instance. Missing or empty credentials return `503 ADMIN_PASSWORD_NOT_CONFIGURED` on admin pages, login, passkey options and protected APIs. No registration or password-update API is available. Changing the platform password invalidates sessions and outstanding authentication flows when the new configuration initializes. Retire previous deployments before switching credentials.

- **Password.** Send `{"method":"password","password":"…"}`.
  If the password is correct and TOTP is enabled, a missing second factor returns `401 SECOND_FACTOR_REQUIRED`.
  Resubmit the credentials with exactly one of `totpCode` (six decimal digits as a string) or `recoveryCode` (string).
  Invalid credentials return `401 INVALID_CREDENTIALS`.
- **Recovery.** Successful use of a recovery code both replaces it and creates the session in one transaction.
  Set `recoveryCodeRotated` to `true` so the portal directs the admin to view the replacement in settings.
- **Passkey.** Request options, call `navigator.credentials.get`, then post `method` (the string `passkey`), the returned `flowId` and `credential` to `/api/v1/login`.
  `credential` is the standard WebAuthn authentication response in JSON form.
  Keep the browser flow cookie from the options response through login.
  A verified passkey with user verification completes login independently of password and TOTP.
  Invalid assertions return `401 INVALID_CREDENTIALS`.
- **Session lifetime.** After 30 minutes of inactivity a session expires.
  An authenticated admin API call renews an unexpired session for 30 minutes.
  Expired or revoked sessions cannot be extended.
  Throttle login attempts.

## Site management

Every route under `/api/admin/v1` requires a valid admin session.

### `GET /api/admin/v1/sites`

| Query parameter | Meaning                                                   |
|-----------------|-----------------------------------------------------------|
| `status`        | `all` (default), `pending`, `approved` or `deleted`.      |
| `q`             | Optional search term for site name, description or URL.   |
| `page`          | Positive integer, default `1`.                            |
| `limit`         | Integer from `1` to `100`, default `10`.                  |

Omitting `status` or passing `status=all` returns pending and approved sites whose `deletedAt` is null.
The `pending` and `approved` filters each return only non-deleted sites in the selected state.
Only `status=deleted` returns sites in the trash, regardless of their previous approval state.
Trashed sites remain until the owner explicitly purges them.

Trim `q` and match it as a literal substring of the site name, description or site URL.
Ignore case for text search.
`%` and `_` are literal characters.
Apply `q` first and report matching counts for all four categories in `counts`. The `all` count excludes deleted sites. Set `total` to the count for the selected status before paginating. Imported sites use their insertion time for `createdAt`.
For `approved`, apply the public display order before pagination. Other categories retain descending ID order.
An out-of-range page returns an empty `items` array and the filtered `total`.
Each item includes the four public site fields plus `id`, effective `status`, boolean `isApproved`, UTC creation timestamp `createdAt` and nullable `deletedAt`.
For a deleted item, `status` is `deleted` and `deletedAt` gives the deletion time.
Its retained `isApproved` value shows whether restoring it will publish it or return it to review.

In this example, one pending site and one site in the trash match `q=Hexo`.
The default request `GET /api/admin/v1/sites?q=Hexo` returns only the pending site.

```json
{
  "items": [
    {
      "id": 12,
      "siteName": "Alice's blog",
      "siteDescription": "Notes on Hexo",
      "siteUrl": "https://example.com/zh",
      "faviconUrl": "https://example.com/favicon.ico",
      "status": "pending",
      "isApproved": false,
      "createdAt": "2026-12-15T10:28:00.000Z",
      "deletedAt": null
    }
  ],
  "counts": {"all":1,"pending":1,"approved":0,"deleted":1},
  "page": 1,
  "limit": 10,
  "total": 1
}
```

### Reorder approved sites

`GET /api/admin/v1/sites?status=approved` also returns numeric `sitesRevision` from the same snapshot as the rows.
Enable reordering only on an unfiltered approved page. Send one authenticated same-origin `PATCH /api/admin/v1/sites/order` per changed drop.

```json
{"page":1,"limit":8,"sitesRevision":12,"orderedIds":[1,4,7,8,2,3,5,6]}
```

Use the current page number and size (1 to 100 rows). Include every ID on that page exactly once, in display order.
The server validates the revision and membership and assigns the page's existing positions atomically.
Malformed fields return `400`. A stale revision or a changed ID set returns `409 ORDER_CONFLICT`. Reload the page before retrying.
A successful example returns `200` with `{"changedCount":7,"approvedListChanged":true,"sitesRevision":13}`.
The count includes all links whose positions changed. Unchanged order returns zero, false and the same revision.
Only a committed change invalidates the published cache and prompts for deployment. No Webhook is sent automatically.

### Import NexT links

`POST /api/admin/v1/sites/import` accepts JSON with `source` containing one or more complete `linkgrid` or `lg` blocks. It reads the delimiter and comment marker from each block and skips `{% generate_linkgrid %}`. Each row supplies a name and site address, followed by an optional description and favicon. Import keeps field values as entered, with surrounding whitespace trimmed. Omitted fields stay empty, and addresses keep their original spelling and relative paths. The existing 32 KiB JSON request limit applies.

The route requires an admin session and the same origin. It validates the complete batch, then inserts new addresses as approved in one transaction. An exact, case-sensitive address match skips that pasted row, whether it occurs earlier in the same input or already exists in the database. Existing records keep their data and state, including pending and deleted records. Malformed input and other write failures abort the batch.

The response contains `changedCount`, `approvedListChanged` and a `skipped` array. Each skipped row contains the pasted `siteName` and `siteUrl`, in input order. The response is `201` when new rows were saved and `200` when every row was skipped. Only a committed addition increments the published revision and invalidates its cache.

```json
{
  "changedCount": 1,
  "approvedListChanged": true,
  "skipped": [{ "siteName": "Existing blog", "siteUrl": "https://example.com/" }]
}
```

`400 INVALID_LINKGRID` identifies malformed blocks or input with no importable rows. A missing name or address returns `400 REQUIRED`, a row with too many fields returns `400 TOO_MANY_COLUMNS`, and an oversized address returns `400 TOO_MANY_BYTES`. Row-level errors include a one-based `line` and the affected `field` when known. The portal shows skipped rows in a two-column table and waits for dismissal before offering deployment.

### Approve, delete and restore

| Operation   | One site (no body)                      | Several sites                                                                  |
|-------------|-----------------------------------------|--------------------------------------------------------------------------------|
| Approve     | `PATCH /api/admin/v1/site/approve/{ID}` | `POST /api/admin/v1/site/approve` with `{"ids":[12,15]}`                       |
| Soft-delete | `DELETE /api/admin/v1/site/{ID}`        | `DELETE /api/admin/v1/site?ids=12&ids=15` with repeated query keys and no body |
| Restore     | `PATCH /api/admin/v1/site/restore/{ID}` | `PATCH /api/admin/v1/site/restore` with `{"ids":[12,15]}`                      |

Require a nonempty set of distinct positive IDs for bulk requests.
Validate all targets and perform the operation in one transaction.
A missing target returns `404 NOT_FOUND`.
Approving a deleted site returns `409 SITE_DELETED`.
Either error rolls back the entire batch.
Single and bulk approval are idempotent.
A batch of live pending and approved sites approves only the pending rows.
Deleting an already deleted site or restoring a live site also succeeds with no change.
Repeated deletion preserves the original deletion time.
New approvals append in ascending ID order. Imports append in source order. Repeated approvals retain their positions. Restoration clears only `deleted_at`, preserving the original display position.

`POST /api/admin/v1/site/purge` takes `{"ids":[12,15]}` for one or more distinct positive IDs. All rows must be in the trash. A missing row returns `404 NOT_FOUND` and an active row returns `409 SITE_NOT_DELETED`. Failure leaves all rows intact. Success permanently removes the rows, frees their URLs and returns `200 {"changedCount":2,"approvedListChanged":false}` for this example. It leaves the public revision and pending deployment prompt unchanged.

Single and bulk operations return `200` with `changedCount` and `approvedListChanged`.
For example, approving two pending sites returns `{"changedCount":2,"approvedListChanged":true}`.
Count only rows that actually changed.
Set the flag if any site entered or left the published list.
When all selected live sites are already approved, approval returns `changedCount: 0` and `approvedListChanged: false`.
After a change to the published list commits, invalidate its cache before the portal can offer deployment.
Offer deployment only when the flag is true and at least one target is configured.
Keep the confirmation toast open until the admin confirms or dismisses it.
Confirmation calls the deploy endpoint.
Dismissal preserves the changes without dispatching.
The manual deploy button uses the same endpoint.

## Account settings

All routes in this section are relative to `/api/admin/v1`.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /settings/build-secret` | No body | `200 {"secret":"…"}`. Reveals the current build secret to the authenticated admin. |
| `POST /settings/build-secret/reset` | `{}` | `200 {"secret":"…"}`. Atomically replaces the current build secret. |

## TOTP management

All routes in this section are relative to `/api/admin/v1`. The service initializes the TOTP encryption key automatically and shares it between instances through the database.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /totp` | No body | `200 {"totpEnabled":false}`. Returns the current enrollment status. |
| `POST /totp/setup` | `{}` | `200` with `flowId` and `otpauthUri` for a QR code or manual entry. Enrollment is pending. |
| `POST /totp/confirm` | `flowId`, `totpCode` | `200 {"recoveryCode":"…"}`. Verify the code, activate TOTP and issue one recovery code atomically. |
| `POST /totp/disable` | `{"currentPassword":"…"}` | `204`. Verify the owner password and remove the enrollment and recovery code atomically. |
| `GET /totp/recovery-code` | No body | `200 {"recoveryCode":"…"}` |
| `POST /totp/recovery-code` | `{"currentPassword":"…"}` | `200 {"recoveryCode":"…"}`. Replace the previous code. |

The setup URI uses `Easy Blogroll` as its issuer.
Use six-digit TOTP with a 30-second time step and HMAC-SHA-1 for authenticator app compatibility.
Accept at most one step of clock drift in either direction and consume each accepted step once.
A setup cannot replace an active enrollment (`409 TOTP_ALREADY_ENABLED`).
Disabling TOTP and recovery-code operations require active TOTP (`409 TOTP_DISABLED`).
Disabling TOTP and replacing the recovery code both require the current platform password. Missing or incorrect passwords return `401 INVALID_CREDENTIALS` with `field` set to `currentPassword`. An expired session returns `401 UNAUTHENTICATED`.
On failure, keep the enrollment and recovery code.
Successful disablement also clears any pending TOTP setup for the admin.
An invalid or expired enrollment flow returns `400 INVALID_FLOW`.
An invalid confirmation code returns `400 INVALID_TOTP`.
[TOTP specification](https://www.rfc-editor.org/rfc/rfc6238.html)

## Passkey management

All routes in this section are relative to `/api/admin/v1`.
Successful WebAuthn options responses have the shape `{"flowId":"…","publicKey":{…}}`.
For registration, `publicKey.rp.name` is `Easy Blogroll` and `publicKey.rp.id` is the service hostname.
Use the WebAuthn JSON structures with unpadded base64url for binary fields.
Flows expire after five minutes, are single-use, and bind to their purpose and initiating session (or browser for login).
Verify the challenge, expected origin, RP ID, user verification and credential ownership.
[WebAuthn registration and authentication](https://www.w3.org/TR/webauthn-3/#sctn-rp-operations)

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /passkeys` | No body | `200` with an array of `{"id":3,"name":"Laptop","registeredAt":"2026-12-15T10:28:00.000Z"}` objects. |
| `POST /passkeys/options` | `{}` | `200` with `flowId` and WebAuthn `publicKey` creation options. |
| `POST /passkeys` | `flowId`, `credential` from `navigator.credentials.create` in registration JSON form, optional `name` and `locale` | `201 {"id":3,"name":"1Password","registeredAt":"2026-12-15T10:28:00.000Z"}` |
| `PATCH /passkeys/{ID}` | `{"name":"Laptop"}` | `200 {"id":3,"name":"Laptop","registeredAt":"2026-12-15T10:28:00.000Z"}` |
| `DELETE /passkeys/{ID}` | No body | `204` |

A duplicate passkey returns `409 PASSKEY_EXISTS`.
A rename of a missing passkey returns `404`.
A supplied name is trimmed and must contain 1 to 32768 Unicode code points.
When registration omits the name, use the most specific model, provider or device series identified by the bundled AAGUID catalog.
Otherwise use the browser name, then the operating system name. If both are unknown, use the smallest unused positive number for the localized label (for example, `Passkey 1`).
Deleting or renaming a passkey frees its number without changing existing names.
The optional locale controls generated names and accepts `en`, `zh-hans`, or `zh-hant`. The default is `en`.
The AAGUID, browser and platform information serve only to generate the display name.
The [bundled catalog](core/admin/passkey-provider-names.json) uses selected names from [FIDO display metadata](https://fidoalliance.org/metadata/) and the [community AAGUID snapshot](https://github.com/passkeydeveloper/passkey-authenticator-aaguids/blob/40e05b79b656d89798e41a0b6ed74eb37f2542f5/combined_aaguid.json). Registration resolves names locally.

## Submission notifications

The following paths are relative to `/api/admin/v1/settings/notifications`. Require a valid administrator session and the usual same-origin checks for writes. Responses are private and marked `no-store`.

| Request | Result |
| --- | --- |
| `GET` | `200` with `enabled`, `channel`, `params`, `locale`, `issue`, `lastErrorCode` and `lastErrorAt`. Returns saved credentials in plain text even when disabled. An unconfigured installation returns false, null channel and locale, and empty parameters. |
| `GET /status` | `200` with only `{"enabled":false}` when off. When enabled, includes `issue`, `lastErrorCode` and `lastErrorAt`. Local validation only, without credentials or network requests. |
| `PATCH` | Send `{"enabled":false}` to retain the saved destination, language and errors, or `enabled: true` with all configuration fields to replace the destination atomically. Returns `204`. |
| `POST /test` | Send the configuration fields from the form, even before enabling or saving. Delivers one test using that draft. Returns `204` on acceptance, or `200 {"warning":"NOTIFICATION_CLEAR_FAILED"}` if delivery succeeded but clearing the previous warning failed. Never saves a draft. |

Configuration fields are `channel`, `locale` (the current portal language, `en`, `zh-hans` or `zh-hant`) and `params` (an object). The service trims values and stores only the selected channel's fields with an internal version.

| Channel | Parameters |
| --- | --- |
| `bark` | `url` including the device key |
| `dingtalk_bot` | `webhookUrl` including the access token and optional `secret` for signing |
| `telegram_bot` | `botToken` and `chatId` as strings. Use a numeric chat ID or a public channel or supergroup username beginning with `@`. |

Bark and DingTalk accept absolute HTTP and HTTPS destinations without userinfo or fragments, including internal services. Telegram uses its official API. Each POST has a 10-second timeout, does not forward cookies or follow redirects and requires a positive provider acknowledgement. The test endpoint returns `400` on invalid fields and `502` with a safe error code for a failed delivery. Failed tests never prevent saving a structurally valid configuration.

An unreadable configuration yields empty parameters and `issue: NOTIFICATION_INVALID`. Reconfigure or disable it. An unknown channel or newer format yields `NOTIFICATION_UPGRADE` and blocks replacement with `409` until the server supports it. Disabling remains available. An absent issue is null.

A failed automatic notification sets a safe error code and ISO timestamp. Clear both on successful delivery, a change of channel or connection details, or a successful test matching the saved enabled configuration and locale. Preserve them on language-only edits. Ignore late results from superseded requests. Neither the last error nor logs include raw provider responses.

## Deployment webhooks

All routes below are relative to `/api/admin/v1`.
Every configured target participates in deployment. With no targets the portal directs the owner to Settings.
A webhook has a nonempty display `name` and an absolute HTTPS `url` without userinfo or fragment.
Preserve the path and query because they may carry a provider token.
Webhook management responses identify a target by `id`, `name` and `hostname`, keeping the full URL server-side.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /webhooks` | No body | `200` with an array of `{"id":4,"name":"Publish blog","hostname":"deploy.example.com"}` objects. |
| `POST /webhooks` | `name`, `url` | `201` with the created target summary. |
| `PATCH /webhooks/{ID}` | `name` and/or `url` | `200` with the updated summary. Omitted fields retain their values. |
| `DELETE /webhooks/{ID}` | No body | `204` |
| `POST /webhooks/deploy` | `{}` | `200` with delivery results after all configured calls settle. |

Each deployment request accepts an empty JSON object and calls every target configured at the start of dispatch.
With no configured targets return `409 NO_WEBHOOKS` before dispatch.

For each configured target, make an asynchronous HTTPS `POST` with an empty body and a 10-second timeout.
Keep the incoming request open until outcomes are available.
A target's `2xx` means it accepted the trigger.
Do not follow redirects or forward portal credentials.
Other HTTP statuses, timeouts and transport errors count as failed deliveries.
Each result identifies the target by `id` and `name`.
`httpStatus` is null when no response arrived.
Return all results, including on partial or total delivery failure.

```json
{
  "results": [
    {
      "id": 3,
      "name": "Publish blog",
      "ok": true,
      "httpStatus": 202
    },
    {
      "id": 4,
      "name": "Publish mirror",
      "ok": false,
      "httpStatus": null,
      "code": "TIMEOUT"
    }
  ]
}
```

Per-target failure codes are `HTTP_ERROR`, `TIMEOUT` and `NETWORK_ERROR`.
Report accepted and failed request counts. Acceptance confirms only the request, not completion of the build.
On partial or total failure, the toast names the failed targets and uses each result code to select a plain-language message in the admin's language. Include any available HTTP status as a supporting detail.
Keep the retry prompt open until the admin retries or dismisses it.
Retry by sending `{}` to `POST /webhooks/deploy` again.
Each retry calls all currently configured targets, including targets that previously succeeded.
A timeout can leave the remote outcome unknown.
Webhook outcomes never roll back committed site changes.
