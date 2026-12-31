# Admin portal development

Keep link management and Settings as the two authenticated pages. Manage Webhooks in Settings.
Organize focused React components under `src/` by responsibility. Use shared context where needed.
Prefer RSuite controls and default themes. Limit custom CSS to layout where possible.

## Interaction checks

- Preserve keyboard access, accessible names, password-manager autofill and browser language and theme preferences.
- Use i18next and react-i18next with bundled catalogs. Update `en`, `zh-hans` and `zh-hant` together in the affected package.
- Match case-insensitive substrings. Respect input method composition, ignore superseded responses and keep filters usable while loading.
- Select only on the current page. Clear selection on page or filter changes and act only on eligible rows.
  Show approval state in the trash and distinguish restore from permanent removal.
- Load and retry settings sections independently so unrelated actions remain available.
- Report actual changed counts and show localized structured errors near the affected controls.
- Keep brief results separate from persistent deployment and retry prompts. A successful Webhook request confirms delivery only.
  Follow the [deployment contract](../APIS.md#deployment-webhooks) for retries.

Cover browser behavior with jsdom in [the portal tests](../test/admin-ui/portal.test.js)
and [the ordering tests](../test/admin/order-ui.test.js).
On an unfiltered Approved page, check the drag handle, its menu and the up and down arrow keys.
Moving a selected link moves the selection in page order. Moving another link leaves the selection intact.
