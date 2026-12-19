"use client";
import type { LinkedCampaignCountryCount } from "../../lib/meta-ads/linked-campaign-counts";
import { countryName } from "../../lib/meta-ads/countries";

export function MetaCountryCampaigns({
  countries,
  canCreate,
  loading,
  periodLabel = "Periodo seleccionado",
}: {
  countries: LinkedCampaignCountryCount[] | null;
  canCreate: boolean;
  loading: boolean;
  periodLabel?: string;
}) {
  if (!canCreate && !countries?.length) return null;
  return (
    <div
      className="meta-country-campaigns"
      data-has-countries={!!countries?.length || undefined}
    >
      {canCreate && (
        <a
          className="meta-create-campaign"
          href="/?view=projects"
          target="_blank"
          rel="noopener noreferrer"
          title="Crear campaña en Proyectos · abre otra pestaña"
        >
          <span aria-hidden="true">＋</span> Crear campaña{" "}
          <span aria-hidden="true">↗</span>
        </a>
      )}
      <div className="meta-country-counter-group">
        <strong className="meta-country-counter-title">Campañas activas</strong>
        <small>Estado actual</small>
        <div
          className="meta-country-counts"
          role="group"
          aria-label="Campañas activas vinculadas por país en las cuentas seleccionadas"
          aria-busy={loading}
          tabIndex={countries?.length ? 0 : undefined}
        >
          {countries
            ?.filter((c) => c.active > 0)
            .map(({ country, active }) => (
              <span
                className="meta-country-count"
                key={country}
                title={`${countryName(country)}: ${active} campañas activas vinculadas. Estado actual guardado, independiente del periodo de gasto y de la página visible.`}
                aria-label={`${countryName(country)}: ${active} campañas activas vinculadas`}
              >
                <span className="meta-country-count-dot" aria-hidden="true" />
                <abbr title={countryName(country)}>{country}</abbr>
                <strong>{active}</strong>
              </span>
            ))}
          {!countries && !loading && <small>Sin datos</small>}
          {!loading && countries && !countries.some((c) => c.active > 0) && (
            <small>Sin campañas activas</small>
          )}
        </div>
      </div>
      <div className="meta-country-counter-group">
        <strong className="meta-country-counter-title">
          Campañas con entrega
        </strong>
        <small title={`${periodLabel} · gasto registrado`}>
          {periodLabel} · gasto registrado
        </small>
        <div
          className="meta-country-counts"
          role="group"
          aria-label={`Campañas con entrega por país · ${periodLabel}`}
          aria-busy={loading}
          tabIndex={countries?.length ? 0 : undefined}
        >
          {loading ? (
            <small>Cargando…</small>
          ) : countries === null ? (
            <small>Sin datos</small>
          ) : (
            countries
              .filter((c) => (c.delivered ?? 0) > 0)
              .map(({ country, delivered }) => (
                <span
                  className="meta-country-count"
                  key={country}
                  title={`${countryName(country)}: ${delivered} campañas vinculadas con gasto positivo registrado durante ${periodLabel}, aunque ahora estén pausadas. Según el histórico sincronizado de las cuentas seleccionadas; una campaña se cuenta una sola vez.`}
                  aria-label={`${countryName(country)}: ${delivered} campañas con entrega`}
                >
                  <span className="meta-country-count-dot" aria-hidden="true" />
                  <abbr title={countryName(country)}>{country}</abbr>
                  <strong>{delivered}</strong>
                </span>
              ))
          )}
          {!loading &&
            countries !== null &&
            !countries.some((c) => (c.delivered ?? 0) > 0) && (
              <small>Sin campañas con gasto registrado</small>
            )}
        </div>
      </div>
    </div>
  );
}
