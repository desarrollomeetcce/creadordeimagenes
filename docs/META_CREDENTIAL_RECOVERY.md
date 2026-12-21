# Meta credential recovery review

The reported current account and exact provider error have not been identified from the low-resolution composite screenshot. No production credentials are available in this workspace. The following are reproducible code defects, not proof that Facebook has accepted the user's current credential.

## Findings

- The December 16 catalogue changes (#18/#19) added bounded discovery of active and paused objects. Their reads retain the shared quota hooks. The permanent same-revision authorization holds were already present in the earlier tree; the history inspected does not establish their original introduction.
- Rendimiento's browser auth memo and persisted realtime state did not recognize a later successful verification of the same connection unless the credential revision changed.
- Full synchronization, its scheduler and progress presentation had the same problem: an old credential rejection could keep the import blocked after a new verification.
- Studio's local expiration exception escaped the page-directory error handling as an ordinary 409, losing recovery context.
- Page discovery fenced successful results after a connection change, but did not fence late failures; an obsolete request could report a rejection for the previous credential.
- Failed or partial page reads could clear/replace the selected page. Generic transport failures also erased the current list and its connection context.

## Resulting behavior

Realtime failures record their rejection time. A later successful credential check permits a new provider read, with current account permissions, connection revision, active leases and shared quota/pacing still enforced. The browser sees the public verification timestamp through the normal progress response; its authorization memo includes that timestamp, while quota waits retain their independent scope.

Full imports follow the same verification boundary. Original error details, saved cursors, financial data and account enablement are retained. A newly verified credential permits another attempt; an exact rejection timestamp is recorded if Meta refuses it again. Legacy imports use their recorded attempt time; holds without a usable timestamp remain blocked. Legacy realtime holds use their later retry timestamp conservatively. The scheduler restores a missing due time only for an already-enabled account whose previous authorization rejection is eligible for rechecking. Verification does not establish that every endpoint works or that data is current.

Studio now distinguishes expired local metadata, Facebook's 190/452 review requirement, ordinary authorization rejection, permission denial, quota and unavailability. It returns only public connection metadata and bounded Graph diagnostic fields, without token values or response envelopes. Account access and credential identity are rechecked after the directory read, including failures. An old credential's late rejection cannot invalidate or describe a newer directory.

Incomplete/error responses preserve the selected page as a local draft and never choose a different page automatically. Transient failures retain the same account's displayed list with an unavailable warning. AUTH/PERMISSION do not reuse cached pages as authorized choices; preparing a campaign stays blocked until those page reads recover. Publication still requires fresh server-side page validation. Connection/Facebook review links open separately so the editor stays open.

No new credentials, duplicate connections, alternative identities, provider fallback on AUTH, schema migrations or advertising mutations are introduced.

## Validation and limits

The automated suite includes active/paused catalogue discovery, realtime coverage, targeting pagination, page sources, quotas and the new credential recovery cases. Loopback browser coverage mounts the real Rendimiento refresh and Studio campaign components, verifies same-revision recovery, ensures verification does not clear a provider pause, preserves page/text selections through error and partial responses, and checks the public diagnostic/recovery controls.

The database-backed realtime integration scenario is extended to cover a new successful verification without a credential revision change. It requires its existing isolated database fixture and is not claimed as executed when that database is unavailable. Synthetic tests do not confirm production Meta authentication, page access, campaign freshness or deployment. A genuine current 190/452 still requires the authorizing Facebook account to complete Facebook's instructions.
