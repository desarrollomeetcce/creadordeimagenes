import {
  MetaGraphError,
  isGraphQuota,
  requiresMetaReconnect,
} from "../meta-ads/graph-error";
export function campaignPageIssue(error: unknown) {
  const e = error as {
    status?: number;
    retryAt?: Date;
    diagnostic?: { httpStatus: number; code: number | null };
  };
  const retryAt =
    e?.retryAt instanceof Date && Number.isFinite(e.retryAt.valueOf())
      ? e.retryAt.toISOString()
      : null;
  if (
    e?.status === 429 ||
    isGraphQuota(e?.diagnostic?.httpStatus ?? 0, e?.diagnostic?.code ?? null)
  )
    return {
      kind: "RATE_LIMIT" as const,
      retryAt,
      message:
        "Meta limitó las consultas de esta conexión compartida. Se conserva lo guardado; espera al próximo intento. No necesitas volver a autorizar por este aviso.",
    };
  if (requiresMetaReconnect(error)) {
    const diagnostic =
      error instanceof MetaGraphError
        ? {
            httpStatus: error.diagnostic.httpStatus,
            code: error.diagnostic.code,
            subcode: error.diagnostic.subcode,
            version: error.diagnostic.version,
            endpoint: /^[a-z0-9_/-]{1,160}$/i.test(error.diagnostic.endpoint)
              ? error.diagnostic.endpoint
              : "no disponible",
          }
        : null;
    const facebookReview =
      diagnostic?.code === 190 && diagnostic?.subcode === 452;
    return {
      kind: "AUTH" as const,
      retryAt: null,
      diagnostic,
      action: facebookReview
        ? ("FACEBOOK_CHECK" as const)
        : ("RECONNECT" as const),
      message: facebookReview
        ? "Facebook solicita que el titular de esta conexión revise su acceso (190/452). Entra a Facebook con esa cuenta y completa las indicaciones; después vuelve a consultar las páginas."
        : diagnostic
          ? "Meta rechazó la autorización de esta conexión para consultar páginas. Revisa el diagnóstico y vuelve a autorizar la misma conexión."
          : "La fecha de caducidad guardada para esta conexión ya venció. Renueva su autorización y vuelve a consultar las páginas.",
    };
  }
  if (e?.status === 403 || [10, 100, 200].includes(e?.diagnostic?.code ?? -1))
    return {
      kind: "PERMISSION" as const,
      retryAt: null,
      message:
        "Meta no permitió consultar las páginas. Revisa pages_show_list y el acceso de esta credencial a la página.",
    };
  return {
    kind: "UNAVAILABLE" as const,
    retryAt: null,
    message:
      "No se pudo completar la consulta de páginas. Se conservan los datos; vuelve a intentarlo cuando la conexión esté disponible.",
  };
}
