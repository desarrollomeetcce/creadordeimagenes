# Studio targeting search regression

The supplied recording shows an empty results list after searching «Construcción» in Proyectos → Crear campaña → Agregar segmentación. A mobile reproduction confirmed that the client cached empty searches for two minutes, then cleared the no-results message on a cache hit without issuing another request. Empty responses are no longer cached; retry reaches the server, and feedback appears beside the search. Account/country/project changes also clear the cancelled request key so returning to a scope can search again.

The provider asks Meta for Spanish search results. When the unified first page succeeds but has no usable supported options and no continuation, it performs one explicit `adinterest` lookup for the same text and account. That endpoint establishes the `interests` field. Names and identifiers still come from Meta. Each read uses the existing authorization and quota hooks. Permission/quota/provider errors are propagated; categories and valid unified results do not use the fallback. Fallback cursors carry their source so subsequent pages continue through the explicit interest endpoint rather than mixing incompatible cursors. No `paging.next` URL is followed.

Selection proofs, actor/account/revision/country checks, audience saving and campaign publication validation remain in place. This change only reads search options; it does not publish or edit ads.

Validation:

- `npm test`: includes `tests/studio-targeting-search.test.ts` (Spanish query, real response identity, pagination, quota accounting, supported demographics, empty bounds and permission failures).
- `npx tsx --test tests/studio-campaign-workbench.test.ts tests/studio-targeting-search.test.ts`.
- `npm run typecheck`.
- `node tests/browser/studio-targeting-search.mjs` with Playwright/esbuild available. Optional module paths: `PLAYWRIGHT_MODULE_PATH`, `ESBUILD_MODULE_PATH`, `CHROMIUM_PATH`. Bundles the real component against a loopback-only synthetic API at a mobile viewport. Verifies retry, visible feedback, canonical selection/proof, late responses and switching country away/back before debounce.

The tests use synthetic transports. They do not confirm what the production account's Meta catalogue returns or whether the VPS has deployed this version.
