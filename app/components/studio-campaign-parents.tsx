"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { studioRequest } from "./inventory-meta-picker";
import { countryName } from "../../lib/meta-ads/countries";

export type CampaignParentOption = {
  id: string;
  name: string;
  objective?: string;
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
  const [active, setActive] = useState(-1);
  const controller = useRef<AbortController | null>(null);
  const title =
    kind === "campaigns" ? "Buscar campaña" : "Buscar conjunto de anuncios";
  const term = query.trim();
  const ready =
    !disabled && !!accountId && (kind === "campaigns" || !!campaignId);
  const expanded = ready && open && term.length >= 2;
  const reason = (row: CampaignParentOption) => {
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
          q: term,
          ...(campaignId ? { campaignId } : {}),
          ...(cursor ? { after: cursor } : {}),
        });
        const result: { items: CampaignParentOption[]; after?: string | null } =
          await studioRequest(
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
    [accountId, campaignId, kind, term],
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
    setActive(-1);
    setLoading(expanded);
    if (!expanded) return;
    const timer = setTimeout(() => void search(), 650);
    return () => {
      clearTimeout(timer);
      controller.current?.abort();
    };
  }, [expanded, search]);

  function choose(row: CampaignParentOption) {
    if (!ready || reason(row)) return;
    controller.current?.abort();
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
        {title} <small>· Opcional</small>
      </label>
      <input
        id={id}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id + "-results" : undefined}
        aria-activedescendant={
          expanded && rows[active] ? id + "-" + active : undefined
        }
        value={query}
        placeholder={
          selected.map((row) => row.name).join(" · ") ||
          "Escribe un nombre en Meta…"
        }
        maxLength={80}
        disabled={!ready}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          if (e.target.value.trim() !== term) {
            controller.current?.abort();
            setRows([]);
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
                  ? rows.length - 1
                  : active + direction;
              i >= 0 && i < rows.length;
              i += direction
            ) {
              if (!reason(rows[i])) {
                focusIndex(i);
                break;
              }
            }
          }
          if (e.key === "Enter" && expanded) {
            e.preventDefault();
            if (rows[active]) choose(rows[active]);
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
          <div
            id={id + "-results"}
            role="listbox"
            aria-label={title}
            className="studio-parent-results"
          >
            {rows.map((row, index) => {
              const blocked = reason(row);
              return (
                <div
                  key={row.id}
                  id={id + "-" + index}
                  role="option"
                  aria-disabled={!!blocked}
                  aria-selected={active === index}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(row)}
                >
                  <strong>{row.name}</strong>
                  <small>
                    {blocked ||
                      [row.id, row.country && countryName(row.country)]
                        .filter(Boolean)
                        .join(" · ")}
                  </small>
                </div>
              );
            })}
          </div>
          {loading && <small role="status">Buscando en Meta…</small>}
          {error && <small role="status">{error}</small>}
          {searched && !rows.length && !error && (
            <small role="status">No encontramos resultados activos.</small>
          )}
          {after && (
            <button
              type="button"
              disabled={loading}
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
