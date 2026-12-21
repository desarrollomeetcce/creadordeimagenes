# Campaign status changes and active-first order

Pausing/activating a campaign remains an explicit, confirmed action. The server
rechecks the Facebook object/account, editor permission, connection revision and
inventory revision before sending a single POST. It does not retry a mutation
when the response is lost or local persistence fails.

The status writer previously called the shared quota hooks from inside the local
write transaction. Those hooks opened a second Prisma transaction/connection.
With the five-connection pool occupied by readers waiting for the advertising
lock, this could time out before the POST and become a generic server error.
The status path now reserves its pacing slot before acquiring the advertising
lock. Inside the write transaction it checks the live shared pause using that
same connection. Provider rate-limit responses are persisted after rollback so
the deadline survives and subsequent requests remain blocked. Other read/write
paths retain their existing quota behavior. No quotas or permissions are removed.

Unexpected failures identify the operation stage, an allowlisted database code
and a random reference. Logs contain only those fields, never driver messages,
SQL, credentials or Graph response envelopes. Known Meta/permission failures
retain their typed messages; ambiguous writes require checking current state.

The CAC/evaluation branch bypassed the existing active-first comparator. It now
applies the same activity priority before the requested metric comparator and
before pagination. Metric direction still applies within each activity group;
activation does not imply effective delivery or recorded spend.

`tests/meta-status-write.test.ts` exercises the real status service/provider with
synthetic DB/HTTP dependencies: pause/activation receipts, no second connection
under the write lock, quota persistence after rollback, a pause arriving after
reservation, permission revocation, lost receipt and failed local persistence.
It also checks CAC/state order in both directions and redacted diagnostics.
These tests do not establish the exact cause of an earlier production exception
or verify a deployment on the user's Hostinger server; that requires its runtime
response/logs. No live advertising state is changed by these tests.
