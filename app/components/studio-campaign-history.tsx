"use client";
import { useEffect, useState } from "react";
import { studioRequest } from "./inventory-meta-picker";
import type { CampaignConfig } from "../../lib/creative-studio/campaign-policy";
import { countryName } from "../../lib/meta-ads/countries";
export function StudioCampaignHistory({
  categoryId,
  onUse,
  onClose,
  onReview,
}: {
  categoryId: string;
  onUse: (c: CampaignConfig) => void;
  onClose: () => void;
  onReview: (id: string) => void;
}) {
  const [rows, setRows] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void studioRequest(
      "/launch-history/" + categoryId,
      "GET",
      undefined,
      controller.signal,
    )
      .then((r) => {
        if (!controller.signal.aborted) setRows(r.items);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [categoryId]);
  const labels: Record<string, string> = {
    DRAFT: "Borrador",
    PUBLISHING: "En proceso",
    PUBLISHED: "Creada en Meta",
    NEEDS_REVIEW: "Intento incompleto",
  };
  return (
    <section
      className="studio-campaign-history"
      aria-label="Bitácora de campañas"
    >
      <header>
        <strong>Bitácora</strong>
        <button type="button" onClick={onClose} aria-label="Cerrar bitácora">
          ×
        </button>
      </header>
      <small>
        Últimos 20 intentos y configuraciones. Los afiches permanecen en
        Biblioteca.
      </small>
      {loading && <p role="status">Cargando bitácora…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !rows.length && (
        <p>Aún no hay campañas guardadas.</p>
      )}
      {rows.map((row) => (
        <article key={row.id}>
          <div>
            <strong>{labels[row.status] ?? row.status}</strong>
            <time dateTime={row.createdAt}>
              {new Date(row.createdAt).toLocaleString("es-PE", {
                timeZone: "America/Lima",
                dateStyle: "short",
                timeStyle: "short",
              })}
            </time>
          </div>
          {row.config && (
            <>
              <span>
                {countryName(row.config.country)} · {row.config.dailyBudget} por
                día
              </span>
              <small>{row.config.headline}</small>
              <button
                type="button"
                disabled={row.status === "PUBLISHING"}
                onClick={() => onUse(row.config)}
              >
                Usar ajustes
              </button>
            </>
          )}
          {row.error && (
            <details>
              <summary>Ver motivo</summary>
              <p>{row.error}</p>
              {row.current && <p>Paso pendiente: {({ IMAGE:"Subir imagen", VIDEO:"Subir video", VIDEO_READY:"Comprobar video", CAMPAIGN:"Crear campaña", ADSET:"Crear conjunto", CREATIVE:"Crear creativo", VERIFY_CREATIVE:"Comprobar creativo", AD:"Crear anuncio", VERIFY:"Comprobar campaña", ACTIVATE:"Activar", VERIFY_LIVE:"Comprobar activación" } as Record<string,string>)[row.current.kind] ?? "Revisar intento"}.</p>}
            </details>
          )}
          {(row.createdCampaigns ?? []).map((campaign: any) => <p key={campaign.key}>
            {campaign.name} · ID {campaign.campaignId}{" "}
            {campaign.href && <a href={campaign.href} target="_blank" rel="noreferrer">Ver en Meta ↗</a>}
          </p>)}
          {row.status === "NEEDS_REVIEW" && !(row.createdCampaigns ?? []).length && <small>No hay un identificador de campaña confirmado en este intento. No se puede asegurar que Meta no haya creado objetos.</small>}
          <button type="button" onClick={() => onReview(row.id)}>Revisar este intento</button>
        </article>
      ))}
    </section>
  );
}
