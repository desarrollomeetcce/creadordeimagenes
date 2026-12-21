# Interrupted Meta campaign confirmations

The interrupted-confirmation message describes an expired RUNNING launch step,
not evidence of expired Facebook authorization. Connection management remains in
Meta Ads → Connections; Studio uses the selected account's saved connection.

Confirmation previously used Prisma's default five-second transaction while
persisting multiple campaign/adset/ad objects and inventory state. The transaction
now has an explicit 45-second budget and ten-second acquisition deadline. The
inventory authorization also uses that same transaction client throughout its
permission/document checks instead of requesting another pool connection while
holding the advertising lock. Permission rules and revision checks are unchanged.

History exposes the pending step and confirmed campaign receipts through the
existing safe campaign audit mapping. Its scoped Meta links include only IDs and
the ad account. It never fabricates an ID for an uncertain creation or claims a
missing receipt means Meta created nothing. Reviewing an attempt reads the same
saved launch and keeps its poller halted. It neither creates a new campaign nor
automatically continues publication. Country/product scope checks still apply.

Existing explicit recovery can recheck interrupted GET verifications using saved
creation receipts. An uncertain creation/activation POST remains blocked and is
never automatically repeated. A rotated connection still requires the original
revision checks; viewing history does not bypass them.

Validation: real tickLaunch/resume/history services with synthetic database/Meta
dependencies, transaction-bound owner/shared-edit/revoked permissions, and a
Chromium test of the real StudioCampaign UI. The browser test verifies history
IDs/links and zero mutation/tick calls when inspecting an in-flight attempt.
No live campaigns were created or activated. The user's screenshot alone does
not identify its failed step or prove the exact production cause; Hostinger
runtime access remains unavailable in this environment.
