# Meta Ads country filter regression

The filter uses the explicit inventory association (`aliasCountry`, ISO code), not campaign names, currency or inferred Meta targeting. Colombia is `CO`; unlinked rows belong to **Sin país**. Campaigns, ad sets and ads each retain their own stored association. The country overview counters remain an overview of the selected accounts, as their label states.

Changing the report scope now clears the previous rows, pending inventory tasks, total and open details before loading the new scope. A failed query shows a retry action instead of leaving results from another country or claiming that a successful query returned no rows. Background refreshes and ordering within the same scope retain matching rows. Persisted bulk selections are preserved. The existing abort/serial fence rejects late responses.

Validation uses synthetic data only:

- `npm test`, `npm run typecheck`, `npm run build`.
- `DATABASE_URL=postgresql://agent@127.0.0.1:55440/meta_catalogue_qa npx tsx --test tests/meta-country-filter.integration.test.ts` against a disposable migrated database. Tests cover CO/PE/null, all three object levels, active status, search, pagination, totals, summaries, selection intersections and invalid country codes. The account uses PEN and foreign rows contain “Colombia” to check that names/currency cannot override the explicit association.
- `node tests/browser/meta-country-filter.mjs` with Playwright and esbuild available; optional `PLAYWRIGHT_MODULE_PATH`, `ESBUILD_MODULE_PATH`, `CHROMIUM_PATH`. Bundles the actual MetaAds component and uses a loopback-only mock API. Covers the real CO selector, clearing rows on change, failed request and retry, preservation on same-scope failure, and delayed CO responses after switching back to PE.

No live Meta configuration, financial association or ad status is changed. Local and CI validation do not establish that the production VPS has deployed the new code or that the reported account's inventory associations are correct.
