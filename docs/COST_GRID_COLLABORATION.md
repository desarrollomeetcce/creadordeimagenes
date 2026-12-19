# Shared cost grid and hosting projects

Costos fijos retains its explicit VIEW/EDIT grants and current approved-account checks. Shared autosave is enabled by the server's `autoSave` response. Changes are sent after 900 ms idle and visible workbooks refresh every 2.5 seconds, with one read in flight and a 20-second timeout. This is polling of saved cell values, not a character-by-character cursor collaboration service.

Incomplete financial rows are stored in FixedCostDraft and shown as Borrador. They do not enter totals. An incomplete edit to an existing expense retains its last confirmed financial value until validation passes. Full values and explicit field baselines allow disjoint concurrent edits to merge; a same-field conflict preserves local text and pauses automatic retry. Confirmed rows use stable IDs and durable live identities prevent a retry from recreating a removed row. Existing grid/PATCH writes cannot bypass a pending draft.

The numeric amount and currency selector share a cell; Comisión/bono follows the same pattern. Country is independent of currency and supports typing or selection. Concepto and Descripción wrap, expand while editing, and retain adjustable column widths. Dropdown scrolling does not dismiss the chooser. Escape exits the editor; Shift plus arrow keys on a selected cell extends a rectangular selection.

Use Proyectos on a saved hosting expense or shared draft to expand ordinary-height child rows. Each project has its own name, domain, description, web/access URLs and username. These rows have no financial amount and never duplicate the parent's expense. They autosave, merge independent metadata edits, support resizing and Shift selection, and can be added/removed explicitly. Pending child edits block collapsing/changing sheets until saved or reconciled. Child deletion requires the current version. A parent with children cannot be removed.

Passwords use the existing authenticated server encryption and are never included in normal list responses or copying. Only the current OWNER can read/change a project password or remove a project holding a credential. Reveal is explicit. Credentials are excluded from clipboard range export and sheet duplication.

Each sheet's ⋯ menu offers opening, renaming, duplication and deletion. Duplication defaults to an empty sheet. Copying confirmed records in the selected date range is explicit, warns that copied expenses enter totals, and copies public child metadata with new identities, without passwords, shared drafts or hosting contracts. Durable receipts make duplication replay safe. Sheet deletion remains limited to empty sheets to preserve financial history.

Apply migrations 202612190003_cost_sheet_copy and 202612190004_shared_cost_drafts and regenerate Prisma before starting the updated application. No existing expense data is rewritten by these migrations. A valid AI_MASTER_KEY is required for password operations, as for existing protected credentials. Migration execution and authenticated multi-user behavior on the production installation require deployment verification.

## Meta country counters

Campañas activas retains the existing configured active-campaign definition. Campañas con entrega counts distinct linked campaigns with positive synchronized spend in the selected report period, regardless of their current active/paused status. Both use authorized accounts and the existing linked inventory/country scope; delivery uses the canonical impression reporting scope and account-local dates. These are imported Meta facts, so freshness depends on the existing Meta synchronization. No Graph write or advertising-state change is made by the counters.

## Verification

Unit coverage includes shared draft promotion, financial-value preservation, field merges/conflicts, deleted-row replay protection, credential access/redaction, project permissions, and replay-safe sheet copying without passwords. Loopback browser scripts mount the real components: cost-collaboration.mjs exercises two windows sharing the same fixture, incomplete drafts, amounts, country input, dropdown scrolling, child rows, Shift selection and sheet actions. cost-grid-editing.mjs, cost-hosting.mjs and meta-country-counters.mjs cover existing grid/catalog behavior and the separate delivery counters. These fixtures do not verify production Meta freshness or execute production migrations.
