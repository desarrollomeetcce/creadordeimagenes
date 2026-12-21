import {syncAuthorizationNeedsReconnect} from "./credential-recovery";
import { creativeThumbnailURL } from "./thumbnail-source";
import { automaticSyncWhere, automaticSyncAllowed } from "./automatic-sync";
import {
  historicalReadDeferral,
  isHistoricalMetaRead,
} from "./realtime-policy";
import { isFinancialActor } from "./financial-access";
import {
  workspaceAccess,
  metaEditorOnly,
  metaEditorUserWhere,
  metaCanSync,
  metaActor,
} from "./workspace-access";
import { metaQuotaScope, quotaHooks, quotaUntil, MetaQuotaWait, carryMetaQuota, recoverMetaQuota } from "./quota";
import { focusedReportDay } from "./focused-labels";
import { focusedSyncStep, type FocusState } from "./focused-sync";
import { writeSyncPage } from "./bulk-sync";
import { syncProgress } from "./sync-progress";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { db } from "../db";
import { ownerOnly, rateLimit } from "../auth";
import { encryptKey, decryptKey, maskKey } from "../crypto";
import { demand, AppError } from "../errors";
import { recordActivity } from "../activity";
import { MetaReader, type Operation, type Query } from "./provider";
import {
  MetaGraphError,
  requiresMetaReconnect,
  internalErrorCode,
  type GraphDiagnostic,
} from "./graph-error";
import { localDay, shiftDay, metricFor } from "./analytics";
export type Actor = { id: string; role: string };
export const connectionSelect = {
  id: true,
  name: true,
  transport: true,
  apiVersion: true,
  appId: true,
  appSecretConfiguredAt: true,
  loginConfigId: true,
  authMethod: true,
  tokenExpiresAt: true,
  tokenMask: true,
  revision: true,
  verifiedAt: true,
  disconnectedAt: true,
  lastError: true,
  createdAt: true,
} as const;
/** Public connection state reads the same quota used by every provider request, in one batch. */
export async function connectionSummaries() {
  const connections = await db.metaConnection.findMany({
    select: { ...connectionSelect, metaUserId: true, encryptedToken: true },
    orderBy: { createdAt: "desc" },
  });
  const scopes = new Map<string, string>(), unknown = new Set<string>();
  for (const c of connections) {
    if (c.transport !== "API" || !c.encryptedToken || c.disconnectedAt) continue;
    try {
      scopes.set(c.id, metaQuotaScope(c, c.metaUserId ? "" : decryptKey(c.encryptedToken, `meta:${c.id}`)));
    } catch {
      // Reading saved reports must not require a decryptable historical/manual credential.
      unknown.add(c.id);
    }
  }
  const quotas = scopes.size ? await db.metaApiQuota.findMany({
    where: { scope: { in: [...new Set(scopes.values())] } },
    select: { scope: true, blockedUntil: true },
  }) : [];
  const now = Date.now(), byScope = new Map(quotas.map((q) => [q.scope, q.blockedUntil]));
  return connections.map(({ encryptedToken: _token, metaUserId: _user, ...publicConnection }) => {
    const until = byScope.get(scopes.get(publicConnection.id) ?? "");
    return { ...publicConnection, quotaBlockedUntil: unknown.has(publicConnection.id) ? undefined : until && until.valueOf() > now ? until.toISOString() : null };
  });
}
export const accountSelect = {
  id: true,
  connectionId: true,
  name: true,
  businessId: true,
  businessName: true,
  currency: true,
  timezone: true,
  enabled: true,
  metric: true,
  targetCost: true,
  minResults: true,
  intervalMinutes: true,
  selectionSince: true,
  historyFrom: true,
  syncedAt: true,
  nextSyncAt: true,
  syncError: true,
  syncState: true,
} as const;
export async function accountWhere(
  actor: Actor,
): Promise<Prisma.MetaAdAccountWhereInput> {
  if (isFinancialActor(actor)) return {};
  const a = await workspaceAccess(actor);
  if (a.canEdit) return {};
  return {
    connection: { disconnectedAt: null },
    ...(a.shared ? {} : { grants: { some: { userId: actor.id } } }),
  };
}
export async function access(actor: Actor, id: string, sync = false) {
  const a = await db.metaAdAccount.findFirst({
    where: { AND: [{ id }, await accountWhere(actor)] },
    include: { connection: true, grants: { where: { userId: actor.id } } },
  });
  demand(a, "Cuenta publicitaria no disponible para este usuario.", 404);
  if (sync)
    demand(
      await metaCanSync(actor, a.grants),
      "No tienes permiso para sincronizar esta cuenta.",
      403,
    );
  return a;
}
export async function reader(
  id: string,
  allowUnverified = false,
  paced = false,
) {
  const c = await db.metaConnection.findUniqueOrThrow({ where: { id } });
  const owner = await db.user.findFirst({
    where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
  });
  demand(
    owner && !c.disconnectedAt && c.encryptedToken,
    "La conexión está desconectada o su propietario ya no está autorizado.",
    409,
  );
  demand(
    allowUnverified || c.verifiedAt,
    "La conexión cambió o todavía no se verificó. Verifica antes de sincronizar.",
    409,
  );
  demand(
    !c.tokenExpiresAt || c.tokenExpiresAt > new Date(),
    "El token de Facebook caducó. Pulsa Conectar con Facebook para renovar la autorización.",
    409,
  );
  const token = decryptKey(c.encryptedToken, `meta:${c.id}`);
  const quotaScope = c.transport === "API" ? metaQuotaScope(c, token) : null;
  return {
    connection: c,
    quotaScope,
    reader: new MetaReader(
      token,
      c.transport,
      c.apiVersion,
      c.transport === "API" && c.authMethod === "OAUTH" && c.encryptedAppSecret
        ? decryptKey(c.encryptedAppSecret, `meta-app:${c.id}`)
        : undefined,
      c.transport === "API" ? quotaHooks(quotaScope!, paced) : undefined,
    ),
  };
}
const digits = (v: unknown) => {
  const s = String(v ?? "").replace(/^act_/, "");
  demand(/^\d{1,40}$/.test(s), "Meta devolvió un identificador inválido.", 502);
  return s;
};
const text = (v: unknown, max = 250) =>
  typeof v === "string" ? v.slice(0, max) : "";
const finite = (v: unknown) => {
  const n = Number(v ?? 0);
  demand(
    Number.isFinite(n) && n >= 0 && n <= 1e12,
    "Meta devolvió una métrica inválida.",
    502,
  );
  return n;
};
function date(v: unknown) {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isFinite(d.valueOf()) ? d : null;
}
// A lightweight check of the saved credential, separate from account discovery.
export async function refreshConnection(actor: Actor, id: string) {
  await metaEditorOnly(actor);
  await rateLimit("meta:refresh:" + actor.id, 15);
  const { connection: c, reader: r, quotaScope } = await reader(id, true);
  demand(
    c.transport === "API",
    "Esta comprobación requiere Marketing API.",
    409,
  );
  // This endpoint is an explicit check, never a background credential refresh.
  // Reuse the bounded recovery already used by the visible report. Rotating a
  // token must preserve cooldowns, but a saved local pause must remain checkable.
  const retryAt = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    await metaEditorOnly(actor, tx);
    demand(
      await tx.metaConnection.findFirst({
        where: {
          id,
          revision: c.revision,
          disconnectedAt: null,
        },
      }),
      "La conexión cambió. Vuelve a comprobarla.",
      409,
    );
    demand(
      await tx.user.findFirst({
        where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
      }),
      "El propietario de la conexión ya no está autorizado.",
      403,
    );
    return recoverMetaQuota(tx, quotaScope!);
  });
  if (retryAt) throw new MetaQuotaWait(retryAt);
  const page = await r.get("accounts", { accountView: "minimal" });
  const ids = page.data.map((row) => digits(row.id));
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    const [user, owner] = await Promise.all([
      tx.user.findFirst({
        where: metaEditorUserWhere(actor.id),
      }),
      tx.user.findFirst({
        where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
      }),
    ]);
    demand(
      user && owner,
      "Ya no tienes permiso para actualizar esta conexión.",
      403,
    );
    const result = await tx.metaConnection.updateMany({
      where: { id, revision: c.revision, disconnectedAt: null },
      data: { verifiedAt: new Date(), lastError: null },
    });
    demand(
      result.count === 1,
      "La conexión cambió. Vuelve a comprobarla.",
      409,
    );
    // Only the accounts actually returned were checked with this credential.
    await tx.metaAccountSource.updateMany({
      where: { connectionId: id, accountId: { in: ids } },
      data: { revision: c.revision, verifiedAt: new Date() },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action: "META_CONEXION_VERIFICADA",
        resourceId: id,
      },
    });
  });
  // Another request can hit the shared limit while this credential check succeeds.
  const currentPause = await quotaUntil(quotaScope!);
  return { ok: true, checkedAccounts: ids.length, moreAccounts: !!page.after, quotaBlockedUntil: currentPause?.toISOString() ?? null };
}
export async function discover(
  actor: Actor,
  id: string,
  expectedRevision?: number,
  sessionId?: string,
) {
  await metaEditorOnly(actor);
  await rateLimit("meta:discover:" + actor.id, 15);
  const { connection: c, reader: r } = await reader(id, true);
  demand(
    expectedRevision === undefined || c.revision === expectedRevision,
    "La conexión cambió durante la autorización. Inicia de nuevo.",
    409,
  );
  let phase = "descubrimiento de herramientas",
    minimalVerified = false;
  try {
    const tools = c.transport === "MCP" ? await r.tools() : [];
    let after: string | undefined;
    let count = 0;
    const warnings: GraphDiagnostic[] = [];
    const visited = new Set<string>();
    do {
      const result = await r.accounts(after, (next) => {
        phase = next;
        if (
          c.transport === "API" &&
          next === "lectura de moneda y zona horaria"
        )
          minimalVerified = true;
      });
      if (c.transport === "API") minimalVerified = true;
      warnings.push(...(result.warnings ?? []));
      phase = "validación de metadatos";
      const normalized = result.data.map((row) => {
        const aid = digits(row.id),
          currency = text(row.currency, 3),
          timezone = text(row.timezone_name, 100);
        demand(
          /^[A-Z]{3}$/.test(currency),
          "Meta no devolvió la moneda de la cuenta.",
          502,
        );
        try {
          localDay(timezone);
        } catch {
          throw new AppError("Meta no devolvió una zona horaria válida.", 502);
        }
        const business = row.business as
          { id?: unknown; name?: unknown } | undefined;
        return {
          aid,
          data: {
            name: text(row.name) || aid,
            currency,
            timezone,
            ...(Object.hasOwn(row, "business")
              ? {
                  businessId: business?.id ? digits(business.id) : null,
                  businessName: text(business?.name) || null,
                }
              : {}),
            ...(Object.hasOwn(row, "account_status")
              ? {
                  accountStatus:
                    typeof row.account_status === "number"
                      ? row.account_status
                      : null,
                }
              : {}),
          },
        };
      });
      phase = "guardado de cuentas";
      // Keep remote-database round trips out of one default five-second transaction.
      for (let offset = 0; offset < normalized.length; offset += 10) {
        const batch = normalized.slice(offset, offset + 10),
          ids = batch.map((row) => row.aid);
        await db.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
            await metaEditorOnly(actor, tx);
            if (sessionId)
              demand(
                await tx.session.findFirst({
                  where: {
                    id: sessionId,
                    userId: actor.id,
                    expiresAt: { gt: new Date() },
                    user: metaEditorUserWhere(),
                  },
                }),
                "La sesión original ya no está autorizada.",
                401,
              );
            demand(
              await tx.user.findFirst({
                where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
              }),
              "El propietario de la conexión ya no está autorizado.",
              403,
            );
            demand(
              await tx.metaConnection.findFirst({
                where: { id, revision: c.revision, disconnectedAt: null },
              }),
              "La conexión cambió. Vuelve a verificarla.",
              409,
            );
            const previous = await tx.metaAdAccount.findMany({
              where: { id: { in: ids } },
              select: { id: true, connectionId: true },
            });
            const existing = new Map(
              previous.map((a) => [a.id, a.connectionId]),
            );
            await tx.metaAdAccount.createMany({
              data: batch
                .filter((row) => !existing.has(row.aid))
                .map((row) => ({ id: row.aid, connectionId: id, ...row.data })),
              skipDuplicates: true,
            });
            for (const row of batch)
              if (existing.get(row.aid) === id)
                await tx.metaAdAccount.update({
                  where: { id: row.aid },
                  data: row.data,
                });
            await tx.metaAccountSource.createMany({
              data: ids.map((accountId) => ({
                accountId,
                connectionId: id,
                revision: c.revision,
              })),
              skipDuplicates: true,
            });
            await tx.metaAccountSource.updateMany({
              where: { accountId: { in: ids }, connectionId: id },
              data: { revision: c.revision, verifiedAt: new Date() },
            });
          },
          { timeout: 30000, maxWait: 10000 },
        );
        count += batch.length;
      }
      after = result.after;
      if (after) {
        demand(
          !visited.has(after),
          "Meta repitió un cursor. No se completó la importación.",
          502,
        );
        visited.add(after);
      }
      demand(
        visited.size <= 100,
        "La importación supera 10.000 cuentas; reduce el alcance de la autorización.",
        409,
      );
    } while (after);
    phase = "confirmación de la conexión";
    const verified = await db.$transaction(async (tx) => {
      if (sessionId)
        demand(
          await tx.session.findFirst({
            where: {
              id: sessionId,
              userId: actor.id,
              expiresAt: { gt: new Date() },
              user: metaEditorUserWhere(),
            },
          }),
          "La sesión original ya no está autorizada.",
          401,
        );
      demand(
        await tx.user.findFirst({
          where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
        }),
        "El propietario de la conexión ya no está autorizado.",
        403,
      );
      return tx.metaConnection.updateMany({
        where: {
          id,
          revision: c.revision,
          disconnectedAt: null,
        },
        data: {
          verifiedAt: new Date(),
          lastError: warnings.length
            ? `Cuentas verificadas; campos opcionales omitidos: ${warnings
                .slice(0, 3)
                .map(
                  (w) =>
                    `${w.fields}: código ${w.code ?? w.httpStatus}${w.subcode !== null ? `/${w.subcode}` : ""} · ${w.message}`,
                )
                .join("; ")}`.slice(0, 2200)
            : null,
          tools: tools as unknown as Prisma.InputJsonValue,
        },
      });
    });
    demand(
      verified.count,
      "La conexión cambió antes de completar la verificación.",
      409,
    );
    phase = "registro de verificación";
    await recordActivity(db, {
      data: {
        actorId: actor.id,
        action: "META_CONEXION_VERIFICADA",
        resourceId: id,
        detail: {
          transport: c.transport,
          accounts: count,
          apiVersion: c.apiVersion,
          ...(c.transport === "API" ? { minimalFields: "id,name" } : {}),
          warnings: warnings.slice(0, 5),
        },
      },
    });
    // Resume only accounts whose automatic synchronization was already enabled.
    await db.metaAdAccount.updateMany({
      where: { connectionId: id, enabled: true, nextSyncAt: null },
      data: { nextSyncAt: new Date() },
    });
    const resumes = await db.metaAdAccount.findMany({
      where: { connectionId: id, enabled: true },
      select: { id: true },
    });
    for (const account of resumes)
      await (
        await import("./schedule")
      )
        .startMetaSchedule(account.id)
        .catch(() => ({ scheduled: false }));
    return {
      accounts: count,
      tools: tools.map((t) => t.name),
      warnings: warnings.slice(0, 5),
      ...(c.transport === "API"
        ? { minimalVerified: true, apiVersion: c.apiVersion }
        : {}),
    };
  } catch (e) {
    if (!(await workspaceAccess(actor).catch(() => null))?.canEdit) throw e;
    const reference = randomUUID();
    const code = internalErrorCode(e);
    const message =
      e instanceof AppError
        ? e.message
        : `${minimalVerified ? "La consulta mínima id,name fue correcta. " : ""}Falló ${phase} en la plataforma${code ? ` (${code})` : ""}. Referencia: ${reference}. Se conservan la conexión y los datos previos.`;
    const diagnostic = {
      reference,
      phase,
      minimalVerified,
      apiVersion: c.apiVersion,
      ...(code ? { internalCode: code } : {}),
      ...(e instanceof MetaGraphError ? e.diagnostic : {}),
    };
    console.warn(
      JSON.stringify({
        event: "meta_verification_failed",
        connectionId: id,
        ...diagnostic,
      }),
    );
    try {
      await db.metaConnection.updateMany({
        where: { id, revision: c.revision },
        data: {
          lastError: message,
          ...(e instanceof MetaQuotaWait ||
          (e instanceof MetaGraphError && e.status === 429)
            ? {}
            : { verifiedAt: null }),
        },
      });
    } catch (persistenceError) {
      console.warn(
        JSON.stringify({
          event: "meta_verification_diagnostic_unavailable",
          reference,
          code: internalErrorCode(persistenceError),
        }),
      );
    }
    try {
      await recordActivity(db, {
        data: {
          actorId: actor.id,
          action: "META_CONEXION_ERROR",
          resourceId: id,
          detail: diagnostic,
        },
      });
    } catch (auditError) {
      console.warn(
        JSON.stringify({
          event: "meta_verification_audit_unavailable",
          reference,
          code: internalErrorCode(auditError),
        }),
      );
    }
    throw new AppError(message, e instanceof AppError ? e.status : 503);
  }
}
export async function saveToken(
  id: string,
  token: string,
  expectedRevision?: number,
  options?: {
    method: "OAUTH";
    expiresAt: Date | null;
    metaUserId: string;
    sessionId: string;
    actorId?: string;
  },
  actor?: Actor,
) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    if (actor) await metaEditorOnly(actor, tx);
    const c = await tx.metaConnection.findUniqueOrThrow({ where: { id } });
    if (options?.actorId)
      await metaEditorOnly(await metaActor(options.actorId), tx);
    demand(
      expectedRevision === undefined || c.revision === expectedRevision,
      "La conexión cambió durante la autorización. Inicia de nuevo.",
      409,
    );
    const owner = await tx.user.findFirst({
      where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
    });
    demand(owner, "El propietario de la conexión ya no está autorizado.", 403);
    if (options)
      demand(
        await tx.session.findFirst({
          where: {
            id: options.sessionId,
            userId: options.actorId ?? c.ownerId,
            expiresAt: { gt: new Date() },
            user: metaEditorUserWhere(),
          },
        }),
        "La sesión original ya no está autorizada.",
        401,
      );
    if(c.transport==="API"&&c.encryptedToken){
      const previous=metaQuotaScope(c,decryptKey(c.encryptedToken,`meta:${id}`));
      const next=metaQuotaScope({appId:c.appId,metaUserId:options?.metaUserId??null},token);
      await carryMetaQuota(tx,previous,next);
    }
    const changed = await tx.metaConnection.updateMany({
      where: { id, revision: c.revision },
      data: {
        encryptedToken: encryptKey(token, `meta:${id}`),
        tokenMask: maskKey(token),
        revision: { increment: 1 },
        verifiedAt: null,
        disconnectedAt: null,
        lastError: null,
        tools: [],
        authMethod:
          options?.method ?? (c.transport === "MCP" ? "MCP" : "MANUAL"),
        tokenExpiresAt: options?.expiresAt ?? null,
        metaUserId: options?.metaUserId ?? null,
      },
    });
    demand(changed.count, "La conexión cambió. Vuelve a intentarlo.", 409);
    // Stop old credential attempts without discarding imported data or page cursors.
    await tx.metaAdAccount.updateMany({
      where: { connectionId: id },
      data: {
        syncError: null,
        syncToken: null,
        syncLeaseAt: null,
        schedulerToken: null,
        schedulerRunId: null,
        nextSyncAt: null,
      },
    });
    return c.revision + 1;
  });
}

const phases = [
  "campaigns",
  "adsets",
  "ads",
  "insights:campaign",
  "insights:adset",
  "insights:ad",
];
type State = {
  refreshOnly?: boolean;
  plan?: "activity";
  recentDays?: number;
  inventory?: "all" | "recent";
  phase?: number;
  after?: string;
  since?: string;
  until?: string;
  mode?: string;
  pages?: number;
  processed?: number;
  updatedAt?: string;
  lastRun?: {
    pages: number;
    processed: number;
    finishedAt: string;
    plan?: "activity";
    recentDays?: number;
    since?: string;
    until?: string;
  };
  started?: string;
  lastAttempt?: { at: string; revision: number };
  authorizationRejectedAt?: string;
};
export async function queueSync(
  actor: Actor,
  id: string,
  full = false,
  recentDays?: number,
  focused = false,
  inventory: "all" | "recent" = "recent",
  fresh = false,
) {
  demand(
    !fresh || focused,
    "Actualizar requiere un análisis de Marketing API.",
  );
  const a = await access(actor, id, true);
  demand(
    (a.enabled || focused) && a.connection.verifiedAt,
    "Habilita la cuenta y verifica su conexión antes de sincronizar.",
    409,
  );
  demand(
    !recentDays ||
      (!full &&
        [7, 15, 30, 90, 180].includes(recentDays) &&
        a.connection.transport === "API"),
    "La importación rápida admite 30, 90 o 180 días con Marketing API.",
  );
  demand(
    !focused ||
      (!full &&
        a.connection.transport === "API" &&
        (!recentDays || [7, 15, 30, 90].includes(recentDays))),
    "La sincronización de análisis requiere Marketing API y un periodo válido.",
  );
  await rateLimit("meta:sync:" + actor.id, 30);
  const deferredUntil =
    a.connection.transport === "API" && a.connection.encryptedToken
      ? await quotaUntil(
          metaQuotaScope(
            a.connection,
            decryptKey(a.connection.encryptedToken, `meta:${a.connection.id}`),
          ),
        )
      : null;
  const expectedConnection = a.connection;
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
      const currentUser = await tx.user.findFirst({
        where: { id: actor.id, status: "APPROVED" },
      });
      const a = await tx.metaAdAccount.findUniqueOrThrow({
        where: { id },
        include: { connection: true, grants: { where: { userId: actor.id } } },
      });
      demand(
        currentUser && (await metaCanSync(actor, a.grants, tx)),
        "Ya no tienes permiso para sincronizar esta cuenta.",
        403,
      );
      demand(
        a.connection.id === expectedConnection.id &&
          a.connection.revision === expectedConnection.revision &&
          a.connection.verifiedAt &&
          !a.connection.disconnectedAt,
        "La conexión cambió. Verifica antes de sincronizar.",
        409,
      );
      const scopeChanged =
        fresh ||
        (focused && !!(a.syncState as State).refreshOnly) ||
        (focused &&
          (a.syncState as { plan?: string }).plan === "focus" &&
          ((a.syncState as State).inventory ?? "recent") !== inventory);
      const progress = syncProgress(a);
      demand(
        !progress.authorizationRequired,
        "La autorización de Meta venció o ya no es válida. Reconecta la cuenta desde Conexiones para continuar; tus datos y el avance se conservan.",
        409,
      );
      const focusResume =
        !fresh &&
        !(a.syncState as State).refreshOnly &&
        focused &&
        ((a.syncState as State).inventory ?? "recent") === inventory &&
        (a.syncState as { plan?: string }).plan === "focus" &&
        typeof (a.syncState as State).phase === "number" &&
        (!recentDays || recentDays === (a.syncState as State).recentDays);
      const focusStart = focused && !focusResume;
      const resumed =
        focusResume ||
        (!focused &&
          !full &&
          !recentDays &&
          typeof (a.syncState as State).phase === "number");
      // Retire a stopped executor, including runs pinned to a previous deployment.
      // The saved page cursor and imported records belong to the account, not the run.
      const recover =
        progress.status === "error" || progress.status === "stalled";
      if (
        !scopeChanged &&
        a.syncToken &&
        a.syncLeaseAt &&
        a.syncLeaseAt.valueOf() >= Date.now() - 120000
      )
        return {
          queued: true,
          resumed: true,
          waiting: !!deferredUntil,
          alreadyRunning: true,
        };
      const updated = await tx.metaAdAccount.updateMany({
        where: {
          id,
          ...(focused ? {} : { enabled: true }),
          connectionId: a.connectionId,
          connection: { revision: a.connection.revision, disconnectedAt: null },
          ...(!scopeChanged
            ? {
                OR: [
                  { syncToken: null },
                  { syncLeaseAt: { lt: new Date(Date.now() - 120000) } },
                ],
              }
            : {}),
        },
        data: {
          nextSyncAt: deferredUntil ?? new Date(),
          ...(scopeChanged ? { syncToken: null, syncLeaseAt: null } : {}),
          syncError: deferredUntil ? a.syncError : null,
          ...(recover || full || recentDays || focusStart
            ? { schedulerToken: null, schedulerRunId: null }
            : {}),
          ...(focused ? { enabled: true } : {}),
          ...(focused
            ? {
                syncState: focusResume
                  ? {
                      ...(a.syncState as Prisma.InputJsonObject),
                      stop: null,
                      quotaUntil: deferredUntil?.toISOString() ?? null,
                    }
                  : {
                      quotaUntil: deferredUntil?.toISOString() ?? null,
                      plan: "focus",
                      inventory,
                      recentDays: recentDays ?? 7,
                      phase: 0,
                      started: new Date().toISOString(),
                      until: localDay(a.timezone),
                      ...(focusedReportDay(a.syncState)
                        ? { lastReportUntil: focusedReportDay(a.syncState) }
                        : {}),
                      ...((a.syncState as State).lastRun
                        ? { lastRun: (a.syncState as State).lastRun }
                        : {}),
                    },
              }
            : full
              ? { syncState: { mode: "history" } }
              : recentDays
                ? {
                    syncState: {
                      plan: "activity",
                      recentDays,
                      phase: 0,
                      mode: "recent",
                      since: shiftDay(localDay(a.timezone), 1 - recentDays),
                      until: localDay(a.timezone),
                      ...((a.syncState as State).lastRun
                        ? { lastRun: (a.syncState as State).lastRun }
                        : {}),
                    },
                  }
                : {}),
        },
      });
      demand(
        updated.count,
        "La cuenta ya está procesando una página o su conexión cambió. Espera a que termine y vuelve a consultar el progreso.",
        409,
      );
      return { queued: true, resumed, waiting: !!deferredUntil };
    },
    { timeout: 15000, maxWait: 10000 },
  );
}
export async function syncStep(
  id: string,
  expectedSchedule?: string,
  automatic = false,
): Promise<boolean> {
  if (automatic) {
    const current = await db.metaAdAccount.findUnique({
      where: { id },
      select: { id: true, schedulerToken: true, syncState: true },
    });
    if (!current) return false;
    if (!(await automaticSyncAllowed(current))) {
      if (current.schedulerToken)
        await db.metaAdAccount.updateMany({
          where: {
            id,
            schedulerToken: current.schedulerToken,
            syncToken: null,
          },
          data: { schedulerToken: null, schedulerRunId: null },
        });
      return false;
    }
  }
  const diagnostic = await db.metaAdAccount.findUnique({
    where: { id },
    select: { syncError: true, syncState: true, realtimeState: true, connection:{select:{verifiedAt:true}} },
  });
  if (diagnostic && syncAuthorizationNeedsReconnect(diagnostic)) return false;
  const liveUntil = historicalReadDeferral(
    diagnostic?.syncState,
    diagnostic?.realtimeState,
  );
  if (liveUntil) {
    await db.metaAdAccount.updateMany({
      where: {
        id,
        enabled: true,
        connection: { disconnectedAt: null },
        syncToken: null,
        nextSyncAt: { lte: new Date() },
        ...(expectedSchedule ? { schedulerToken: expectedSchedule } : {}),
      },
      data: { nextSyncAt: liveUntil },
    });
    return false;
  }

  const token = randomUUID(),
    now = new Date();
  const claimed = await db.metaAdAccount.updateMany({
    where: {
      id,
      enabled: true,
      ...(expectedSchedule ? { schedulerToken: expectedSchedule } : {}),
      nextSyncAt: { lte: now },
      connection: { disconnectedAt: null },
      OR: [
        { syncToken: null },
        { syncLeaseAt: { lt: new Date(Date.now() - 120000) } },
      ],
    },
    data: { syncToken: token, syncLeaseAt: now },
  });
  if (!claimed.count) return false;
  let revision = 0,
    syncPhase = "inicio";
  try {
    const a = await db.metaAdAccount.findUniqueOrThrow({ where: { id } }),
      {
        connection: c,
        reader: r,
        quotaScope,
      } = await reader(a.connectionId, false, true);
    revision = c.revision;
    const state = a.syncState as State;
    if (quotaScope && isHistoricalMetaRead(state)) {
      const active = await db.metaAdAccount.findFirst({
        where: {
          connection: { disconnectedAt: null },
          AND: [
            { realtimeState: { path: ["quotaScopeHash"], equals: quotaScope } },
            {
              realtimeState: {
                path: ["priorityUntil"],
                gt: new Date().toISOString(),
              },
            },
          ],
        },
        select: { realtimeState: true },
      });
      const until = historicalReadDeferral(state, active?.realtimeState);
      if (until) {
        await db.metaAdAccount.updateMany({
          where: {
            id,
            syncToken: token,
            connection: { revision: c.revision, disconnectedAt: null },
          },
          data: { syncToken: null, syncLeaseAt: null, nextSyncAt: until },
        });
        return false;
      }
    }

    if ((state as { plan?: string }).plan === "focus") {
      syncPhase = "análisis seleccionado";
      return await focusedSyncStep(
        a,
        c,
        r,
        token,
        state as unknown as FocusState,
      );
    }
    if (
      state.phase === undefined &&
      (state.lastRun as { plan?: string } | undefined)?.plan === "focus"
    ) {
      syncPhase = "actualización del análisis";
      return await focusedSyncStep(a, c, r, token, {
        plan: "focus",
        refreshOnly: true,
        phase: 0,
        inventory:
          (state.lastRun as { inventory?: "all" | "recent" })?.inventory ??
          "all",
        recentDays: 7,
        started: new Date().toISOString(),
        until: localDay(a.timezone),
        lastRun: state.lastRun as Prisma.InputJsonObject,
      });
    }
    // Preserve legacy in-flight cursors. New API imports start with recent activity.
    const activity =
      state.plan === "activity" ||
      (state.phase === undefined &&
        state.mode !== "history" &&
        c.transport === "API");
    const recentDays = state.recentDays ?? state.lastRun?.recentDays ?? 30;
    const planFields = activity
      ? { plan: "activity" as const, recentDays }
      : {};
    const runPhases = activity
      ? [
          "insights:campaign",
          "insights:adset",
          "insights:ad",
          "campaigns",
          "adsets",
          "ads",
        ]
      : phases;
    const started = state.started ?? new Date().toISOString();
    const today = localDay(a.timezone);
    const since = state.mode
      ? state.since
      : activity
        ? shiftDay(today, 1 - recentDays)
        : a.syncedAt
          ? shiftDay(today, -35)
          : undefined;
    const until = state.until ?? today;
    const phase = state.phase ?? 0;
    demand(phase < phases.length, "Estado de sincronización inválido.", 409);
    const current = runPhases[phase],
      insight = current.startsWith("insights:"),
      level = current.split(":")[1];
    syncPhase = current;
    const lastAttempt = { at: now.toISOString(), revision: c.revision };
    const attempt = await db.metaAdAccount.updateMany({
      where: {
        id,
        syncToken: token,
        connectionId: a.connectionId,
        connection: { revision: c.revision, disconnectedAt: null },
      },
      data: {
        syncState: {
          ...state,
          ...planFields,
          ...(since ? { since } : {}),
          until,
          mode: since ? "recent" : "history",
          started,
          phase,
          pages: state.pages ?? 0,
          processed: state.processed ?? 0,
          lastAttempt,
        },
      },
    });
    demand(
      attempt.count,
      "La credencial cambió antes de consultar Meta. Vuelve a verificar la conexión.",
      409,
    );
    const metadataLevel =
      current === "campaigns"
        ? "campaign"
        : current === "adsets"
          ? "adset"
          : "ad";
    const ids =
      activity && !insight
        ? await db.metaAdObject.findMany({
            where: {
              accountId: id,
              level: metadataLevel,
              ...(state.after ? { id: { gt: state.after } } : {}),
              daily: {
                some: {
                  day: { gte: since, lte: until },
                  scope: "7d_click,1d_view|impression",
                },
              },
            },
            select: { id: true },
            orderBy: { id: "asc" },
            take: 51,
          })
        : null;
    const result =
      ids?.length === 0
        ? { data: [] }
        : await r.get((insight ? "insights" : current) as Operation, {
            ...(ids ? { ids: ids.slice(0, 50).map((o) => o.id) } : {}),
            accountId: id,
            ...(!ids ? { after: state.after } : {}),
            level,
            since,
            until,
          });
    if (ids && ids.length > 50) result.after = ids[49].id;
    demand(
      !result.after || result.after !== state.after,
      "Meta repitió la página de resultados. Revisa la sincronización.",
      502,
    );
    await db.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
        demand(
          await tx.user.findFirst({
            where: { id: c.ownerId, role: "OWNER", status: "APPROVED" },
          }),
          "El propietario de la conexión ya no está autorizado.",
          403,
        );
        const fresh = await tx.metaAdAccount.findFirst({
          where: {
            id,
            enabled: true,
            connectionId: a.connectionId,
            syncToken: token,
            connection: { revision: c.revision, disconnectedAt: null },
          },
        });
        demand(
          fresh,
          "La cuenta o la conexión cambió durante la sincronización.",
          409,
        );
        const objectIds = [
          ...new Set(
            result.data.map((row) =>
              digits(insight ? row[level + "_id"] : row.id),
            ),
          ),
        ];
        const existingObjects = new Map(
          (objectIds.length
            ? await tx.metaAdObject.findMany({
                where: { id: { in: objectIds } },
                select: { id: true, accountId: true },
              })
            : []
          ).map((o) => [o.id, o]),
        );
        const objectRows: Record<string, unknown>[] = [],
          dailyRows: Record<string, unknown>[] = [];
        for (const row of result.data) {
          if (insight) {
            const oid = digits(row[level + "_id"]),
              day = text(row.date_start, 10);
            demand(
              digits(row.account_id) === id &&
                /^\d{4}-\d{2}-\d{2}$/.test(day) &&
                row.date_stop === day &&
                day <= until &&
                (!since || day >= since),
              "Meta no devolvió estadísticas diarias del rango solicitado.",
              502,
            );
            const obj = existingObjects.get(oid);
            demand(
              !obj || obj.accountId === id,
              "Meta devolvió un objeto de otra cuenta.",
              502,
            );
            if (!obj)
              objectRows.push({
                id: oid,
                accountId: id,
                level,
                name: text(row[level + "_name"]) || oid,
                campaignId: row.campaign_id ? digits(row.campaign_id) : null,
                adsetId: row.adset_id ? digits(row.adset_id) : null,
              });
            const actions: Record<string, number> = {};
            if (Array.isArray(row.actions))
              for (const action of row.actions.slice(0, 150)) {
                const entry = action as {
                  action_type: unknown;
                  value: unknown;
                };
                if (
                  typeof entry.action_type === "string" &&
                  /^[a-zA-Z0-9_.]{1,150}$/.test(entry.action_type)
                )
                  actions[entry.action_type] = finite(entry.value);
              }
            const data = {
              spend: finite(row.spend),
              impressions: finite(row.impressions),
              clicks: finite(row.clicks),
              actions,
            };
            dailyRows.push({
              id: randomUUID(),
              accountId: id,
              objectId: oid,
              day,
              scope: "7d_click,1d_view|impression",
              ...data,
            });
          } else {
            demand(
              !activity || digits(row.account_id) === id,
              "Meta devolvió metadatos de otra cuenta.",
              502,
            );
            const oid = digits(row.id),
              kind =
                current === "campaigns"
                  ? "campaign"
                  : current === "adsets"
                    ? "adset"
                    : "ad";
            const existing = existingObjects.get(oid);
            demand(
              !existing || existing.accountId === id,
              "Meta devolvió un objeto de otra cuenta.",
              502,
            );
            const thumbnailUrl=creativeThumbnailURL(row.creative);
            const data = {
              name: text(row.name) || oid,
              level: kind,
              campaignId: row.campaign_id
                ? digits(row.campaign_id)
                : kind === "campaign"
                  ? oid
                  : null,
              adsetId: row.adset_id
                ? digits(row.adset_id)
                : kind === "adset"
                  ? oid
                  : null,
              objective: text(row.objective) || null,
              optimizationGoal: text(row.optimization_goal) || null,
              status: text(row.status, 60) || null,
              effectiveStatus: text(row.effective_status, 60) || null,
              createdTime: date(row.created_time),
              scheduledStart: date(row.start_time),
              thumbnailUrl,
              seenAt: new Date(),
            };
            objectRows.push({ id: oid, accountId: id, ...data });
          }
        }
        await writeSyncPage(
          tx,
          objectRows,
          dailyRows,
          !insight,
          new Date(lastAttempt.at),
        );
        if (ids) {
          const returned = new Set(result.data.map((row) => String(row.id)));
          const unavailable = ids
            .slice(0, 50)
            .map((o) => o.id)
            .filter((id) => !returned.has(id));
          if (unavailable.length)
            await tx.metaAdObject.updateMany({
              where: { accountId: id, id: { in: unavailable } },
              data: { status: null, effectiveStatus: "UNAVAILABLE" },
            });
        }
        if (insight && !result.after)
          await tx.metaAdDaily.deleteMany({
            where: {
              accountId: id,
              object: { level },
              scope: "7d_click,1d_view|impression",
              day: { ...(since ? { gte: since } : {}), lte: until },
              updatedAt: { lt: new Date(started) },
            },
          });
        if (!activity && !insight && !result.after)
          await tx.metaAdObject.updateMany({
            where: {
              accountId: id,
              level:
                current === "campaigns"
                  ? "campaign"
                  : current === "adsets"
                    ? "adset"
                    : "ad",
              seenAt: { lt: new Date(started) },
            },
            data: { status: null, effectiveStatus: "NOT_RETURNED" },
          });
        if (!insight && objectRows.some(row=>row.level === "campaign"))
          await (await import("./paused-sales-retention")).retainPausedSalesRows(tx,objectRows.map(row=>String(row.id)),new Date(lastAttempt.at));
        const nextPhase = result.after ? phase : phase + 1;
        const done = nextPhase >= phases.length;
        const pages = (state.pages ?? 0) + 1;
        demand(
          pages <= 20000,
          "Importación demasiado grande. Revisa el alcance antes de continuar.",
          409,
        );
        const earliest = insight
          ? result.data.map((row) => text(row.date_start, 10)).sort()[0]
          : undefined;
        await tx.metaAdAccount.updateMany({
          where: { id, syncToken: token },
          data: {
            syncToken: null,
            syncLeaseAt: null,
            syncError: null,
            syncState: done
              ? {
                  lastAttempt,
                  lastRun: {
                    pages,
                    processed: (state.processed ?? 0) + result.data.length,
                    finishedAt: new Date().toISOString(),
                    ...planFields,
                    ...(since ? { since } : {}),
                    until,
                  },
                }
              : {
                  lastAttempt,
                  ...planFields,
                  ...(state.lastRun ? { lastRun: state.lastRun } : {}),
                  processed: (state.processed ?? 0) + result.data.length,
                  updatedAt: new Date().toISOString(),
                  started,
                  phase: nextPhase,
                  ...(result.after ? { after: result.after } : {}),
                  ...(since ? { since } : {}),
                  until,
                  mode: since ? "recent" : "history",
                  pages,
                },
            nextSyncAt: done
              ? new Date(Date.now() + a.intervalMinutes * 60000)
              : new Date(),
            ...(done ? { syncedAt: new Date() } : {}),
            ...(earliest && (!a.historyFrom || earliest < a.historyFrom)
              ? { historyFrom: earliest }
              : {}),
          },
        });
      },
      { timeout: 30000 },
    );
    return true;
  } catch (e) {
    const message =
      e instanceof AppError
        ? e.message
        : `Falló el guardado de la importación en ${syncPhase}${internalErrorCode(e) ? ` (${internalErrorCode(e)})` : ""}. Los datos anteriores se conservan.`;
    const retryAt =
      e instanceof MetaQuotaWait || e instanceof MetaGraphError
        ? e.retryAt
        : undefined;
    const rejectedAuthorization = requiresMetaReconnect(e);
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
      const where = {
        id,
        syncToken: token,
        ...(revision ? { connection: { revision, disconnectedAt: null } } : {}),
      };
      const current = await tx.metaAdAccount.findFirst({ where });
      if (!current) return; // A pause, cancellation or credential change retired this response.
      await tx.metaAdAccount.updateMany({
        where,
        data: {
          syncToken: null,
          syncLeaseAt: null,
          syncError: message,
          ...(requiresMetaReconnect(e)
            ? { schedulerToken: null, schedulerRunId: null }
            : {}),
          nextSyncAt: requiresMetaReconnect(e)
            ? null
            : (retryAt ?? new Date(Date.now() + 30 * 60000)),
          ...(retryAt || rejectedAuthorization
            ? {
                syncState: {
                  ...(current.syncState as Prisma.InputJsonObject),
                  ...(rejectedAuthorization ? {authorizationRejectedAt:new Date().toISOString()} : {}),
                  ...(retryAt ? {quotaUntil:retryAt.toISOString(),waitReason:e instanceof MetaQuotaWait ? e.reason : "quota"} : {}),
                },
              }
            : {}),
        },
      });
    });
    console.warn("meta_sync_failed", {
      accountId: id,
      revision,
      code: e instanceof AppError ? e.status : (internalErrorCode(e) ?? 503),
      phase: syncPhase,
    });
    return false;
  }
}
export async function runDueSync(limit = 3) {
  const policy = await automaticSyncWhere();
  const accounts = await db.metaAdAccount.findMany({
    where: {
      enabled: true,
      AND: [policy],
      nextSyncAt: { lte: new Date() },
      connection: { disconnectedAt: null },
    },
    select: { id: true },
    take: limit,
    orderBy: { nextSyncAt: "asc" },
  });
  for (const a of accounts) await syncStep(a.id, undefined, true);
  return accounts.length;
}

export async function controlSync(
  actor: Actor,
  id: string,
  action: "pause" | "cancel",
) {
  await access(actor, id, true);
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(884411)`;
    const user = await tx.user.findFirst({
      where: { id: actor.id, status: "APPROVED" },
    });
    const a = await tx.metaAdAccount.findUniqueOrThrow({
      where: { id },
      include: { grants: { where: { userId: actor.id } } },
    });
    demand(
      user && (await metaCanSync(actor, a.grants, tx)),
      "No tienes permiso para controlar la sincronización.",
      403,
    );
    const state = a.syncState as Prisma.InputJsonObject;
    const stopped =
      action === "pause"
        ? { ...state, stop: "paused" }
        : {
            plan: "focus",
            inventory: state.inventory ?? "recent",
            recentDays: state.plan === "focus" ? (state.recentDays ?? 7) : 7,
            stop: "cancelled",
            ...(focusedReportDay(state)
              ? { lastReportUntil: focusedReportDay(state) }
              : {}),
            ...(state.lastRun ? { lastRun: state.lastRun } : {}),
          };
    await tx.metaAdAccount.update({
      where: { id },
      data: {
        enabled: false,
        syncToken: null,
        syncLeaseAt: null,
        schedulerToken: null,
        schedulerRunId: null,
        nextSyncAt: null,
        syncError: null,
        syncState: stopped,
      },
    });
    await recordActivity(tx, {
      data: {
        actorId: actor.id,
        action:
          action === "pause" ? "META_SYNC_PAUSADA" : "META_SYNC_CANCELADA",
        resourceId: id,
        detail: { preserved: true },
      },
    });
  });
  return { ok: true };
}
