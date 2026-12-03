"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { studioRequest } from "./inventory-meta-picker";
import { countryName } from "../../lib/meta-ads/countries";
import { searchOptions } from "../../lib/search";

export type CampaignParentOption = {
  id: string;
  name: string;
  objective?: string;
  state?: string | null;
  saved?: boolean;
  supported?: boolean;
  campaignId?: string;
  dailyBudget?: string | number | null;
  lifetimeBudget?: string | number | null;
  specialCategories?: string[];
  destination?: string;
  optimizationGoal?: string;
  targeting?: Record<string, any>;
  country?: string | null;
  pageId?: string;
  placementSoftOptOut?: Record<string, string[]>;
};

export function StudioCampaignParentPicker({
  kind,
  accountId,
  campaignId,
  country,
  selected,
  onSelect,
  disabled = false,
}: {
  kind: "campaigns" | "adsets";
  accountId: string;
  campaignId?: string;
  country?: string;
  selected: CampaignParentOption[];
  onSelect: (rows: CampaignParentOption[]) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<CampaignParentOption[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [active, setActive] = useState(-1);
  const controller = useRef<AbortController | null>(null);
  const title =
    kind === "campaigns" ? "Buscar campaña" : "Buscar conjunto de anuncios";
  const term = query.trim();
  const remoteTerm = kind === "campaigns" ? term : "";
  const visibleRows = kind === "adsets"
    ? searchOptions(rows, term, (row) => row.name, (row) => row.id)
    : rows;
  const hasDifferentCountry =
    kind === "adsets" &&
    visibleRows.some(
      (row) => row.supported !== false && row.country && row.country !== country,
    );
  const ready =
    !disabled && !!accountId && (kind === "campaigns" || !!campaignId);
  const expanded = ready && open && (kind === "adsets" || term.length >= 2);
  const reason = (row: CampaignParentOption) => {
    if (
      kind === "campaigns" &&
      row.state !== undefined &&
      row.state !== "ACTIVE"
    )
      return "Solo las campañas activas se pueden usar para preparar anuncios";
    if (row.supported === false) return "Objetivo o destino no compatible";
    if (kind !== "adsets") return "";
    if (!row.country) return "Meta no confirma un solo país";
    if (country !== row.country)
      return "Selecciona " + countryName(row.country) + " en Lugar · país";
    return "";
  };
  const focusIndex = (next: number) => {
    setActive(next);
    if (next >= 0)
      document
        .getElementById(id + "-" + next)
        ?.scrollIntoView({ block: "nearest" });
  };

  const search = useCallback(
    async (cursor?: string) => {
      const c = new AbortController();
      controller.current?.abort();
      controller.current = c;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({
          kind,
          ...(remoteTerm ? { q: remoteTerm } : {}),
          ...(campaignId ? { campaignId } : {}),
          ...(cursor ? { after: cursor } : {}),
        });
        const result: {
          items: CampaignParentOption[];
          after?: string | null;
          notice?: string;
        } = await studioRequest(
          "/campaign-directory/" + accountId + "?" + params,
          "GET",
          undefined,
          c.signal,
        );
        if (c.signal.aborted) return;
        setRows((old) =>
          cursor
            ? [
                ...old,
                ...result.items.filter(
                  (row) => !old.some((item) => item.id === row.id),
                ),
              ]
            : result.items,
        );
        setAfter(result.after ?? null);
        setNotice(result.notice ?? "");
        setSearched(true);
      } catch (e) {
        if (!c.signal.aborted)
          setError(
            e instanceof Error ? e.message : "No se pudo consultar Meta.",
          );
      } finally {
        if (!c.signal.aborted) setLoading(false);
      }
    },
    [accountId, campaignId, kind, remoteTerm],
  );

  useEffect(() => {
    setQuery("");
    setOpen(false);
  }, [accountId, campaignId]);

  useEffect(() => {
    setRows([]);
    setAfter(null);
    setSearched(false);
    setError("");
    setNotice("");
    setVerifying(false);
    setActive(-1);
    setLoading(expanded);
    if (!expanded) return;
    const timer = setTimeout(() => void search(), kind === "adsets" ? 0 : 650);
    return () => {
      clearTimeout(timer);
      controller.current?.abort();
    };
  }, [expanded, kind, search]);

  async function choose(row: CampaignParentOption) {
    if (!ready || reason(row) || verifying) return;
    controller.current?.abort();
    if (row.saved) {
      const c = new AbortController();
      controller.current = c;
      setVerifying(true);
      setLoading(false);
      setError("");
      try {
        const params = new URLSearchParams({ kind, verifyId: row.id });
        const result = await studioRequest(
          "/campaign-directory/" + accountId + "?" + params,
          "GET",
          undefined,
          c.signal,
        );
        if (c.signal.aborted) return;
        const confirmed: CampaignParentOption = result.items[0];
        setRows((current) =>
          current.map((item) => (item.id === row.id ? confirmed : item)),
        );
        if (reason(confirmed)) {
          setError(reason(confirmed) + ".");
          return;
        }
        row = confirmed;
      } catch (e) {
        if (!c.signal.aborted)
          setError(
            e instanceof Error ? e.message : "No se pudo verificar la campaña.",
          );
        return;
      } finally {
        if (!c.signal.aborted) setVerifying(false);
      }
    }
    setQuery("");
    setOpen(false);
    onSelect([row]);
  }

  return (
    <section
      className="studio-parent-picker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <label htmlFor={id}>
        <span>
          {title} <small>· Opcional</small>
        </span>
      </label>
      <input
        id={id}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id + "-results" : undefined}
        aria-activedescendant={
          expanded && visibleRows[active] ? id + "-" + active : undefined
        }
        value={query}
        placeholder={
          selected.map((row) => row.name).join(" · ") ||
          (kind === "adsets" ? "Ver conjuntos activos…" : "Escribe un nombre en Meta…")
        }
        maxLength={80}
        disabled={!ready}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          if (e.target.value.trim() !== term) {
            if (kind === "campaigns") {
              controller.current?.abort();
              setRows([]);
            }
            setActive(-1);
          }
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (open) e.stopPropagation();
            setOpen(false);
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
            const direction = e.key === "ArrowDown" ? 1 : -1;
            for (
              let i =
                active < 0 && direction === -1
                  ? visibleRows.length - 1
                  : active + direction;
              i >= 0 && i < visibleRows.length;
              i += direction
            ) {
              if (!reason(visibleRows[i])) {
                focusIndex(i);
                break;
              }
            }
          }
          if (e.key === "Enter" && expanded) {
            e.preventDefault();
            if (visibleRows[active]) void choose(visibleRows[active]);
          }
        }}
      />
      {!!selected.length && (
        <div className="studio-parent-selected">
          {selected.map((row) => (
            <span key={row.id}>{row.name}</span>
          ))}
          <button type="button" disabled={!ready} onClick={() => onSelect([])}>
            {kind === "campaigns" ? "Quitar campaña" : "Quitar conjunto"}
          </button>
        </div>
      )}
      {expanded && (
        <div className="studio-parent-search">
          {hasDifferentCountry && (
            <small>
              {country ? `País actual: ${countryName(country)}.` : "Sin país seleccionado."}{" "}
              Para usar un conjunto de otro país, cambia «Lugar · país» arriba.
            </small>
          )}
          <div
            id={id + "-results"}
            role="listbox"
            aria-label={title}
            className="studio-parent-results"
          >
            {visibleRows.map((row, index) => {
              const blocked = reason(row);
              return (
                <div
                  key={row.id}
                  id={id + "-" + index}
                  role="option"
                  aria-disabled={!!blocked}
                  aria-selected={active === index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void choose(row)}
                >
                  <strong>{row.name}</strong>
                  <small>
                    {[
                      row.id,
                      row.country && countryName(row.country),
                      kind === "campaigns" &&
                        (row.state === "ACTIVE"
                          ? "Activa"
                          : row.state === "PAUSED"
                            ? "Pausada"
                            : row.state === "ARCHIVED"
                              ? "Archivada"
                              : "Sin entrega activa"),
                      row.saved && "Estado guardado",
                      blocked,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
              );
            })}
          </div>
          {loading && <small role="status">Buscando en Meta…</small>}
          {verifying && (
            <small role="status">Verificando campaña en Meta…</small>
          )}
          {error && <small role="status">{error}</small>}
          {notice && <small role="status">{notice}</small>}
          {searched && !visibleRows.length && !error && !loading && (
            <small role="status">
              {kind === "adsets"
                ? after
                  ? "Todavía no hay coincidencias. Puedes cargar más conjuntos."
                  : term
                    ? "Ningún conjunto activo coincide con la búsqueda."
                    : "Esta campaña no tiene conjuntos activos."
                : "No encontramos coincidencias en esta cuenta publicitaria."}
            </small>
          )}
          {after && (
            <button
              type="button"
              disabled={loading || verifying}
              onClick={() => void search(after)}
            >
              Ver más resultados
            </button>
          )}
        </div>
      )}
    </section>
  );
}
