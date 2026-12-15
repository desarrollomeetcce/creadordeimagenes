"use client";
import { useEffect, useState } from "react";
type Page = { id: string; name: string; instagramId?: string | null };
type Folder = { id: string; name: string; pageIds: string[]; revision: number };
async function foldersRequest(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const r = await fetch("/api/social-publications/folders/" + path, {
    method,
    cache: "no-store",
    signal,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await r.json();
  if (!r.ok) throw Error(value.error ?? "No se pudieron guardar las carpetas.");
  return value as Folder[];
}
export function PublicationPagePicker({
  authorization,
  pages,
  selected,
  onSelect,
}: {
  authorization: string;
  pages: Page[];
  selected: string[];
  onSelect: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState(""),
    [limit, setLimit] = useState(100),
    [folders, setFolders] = useState<Folder[]>([]),
    [name, setName] = useState(""),
    [active, setActive] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setFolders([]);
    setActive("");
    setName("");
    setError("");
    if (authorization)
      foldersRequest(
        encodeURIComponent(authorization),
        "GET",
        undefined,
        abort.signal,
      )
        .then((rows) => {
          if (!abort.signal.aborted) setFolders(rows);
        })
        .catch((e) => {
          if (!abort.signal.aborted) setError(e.message);
        });
    return () => abort.abort();
  }, [authorization]);
  const filtered = pages.filter((p) =>
    (p.name + " " + p.id)
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  function choose(ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length > 30) {
      setError("Selecciona hasta 30 páginas por tanda.");
      return;
    }
    setError("");
    onSelect(unique);
  }
  async function save(remove = false) {
    if (busy || !authorization) return;
    setBusy(true);
    setError("");
    const folder = folders.find((f) => f.id === active);
    try {
      if (remove && folder) {
        setFolders(
          await foldersRequest(
            `${encodeURIComponent(authorization)}/${folder.id}`,
            "DELETE",
            { revision: folder.revision },
          ),
        );
        setActive("");
        setName("");
      } else {
        if (!selected.length || !name.trim())
          throw Error(
            "Escribe un nombre y selecciona las páginas de la carpeta.",
          );
        const id = folder?.id ?? crypto.randomUUID();
        setFolders(
          await foldersRequest(encodeURIComponent(authorization), "PUT", {
            id,
            name: name.trim(),
            pageIds: selected,
            revision: folder?.revision ?? 0,
          }),
        );
        setActive(id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
      try {
        setFolders(await foldersRequest(encodeURIComponent(authorization)));
      } catch {}
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="publication-page-picker"
      aria-label="Páginas y carpetas"
    >
      <div className="social-row">
        <strong>Páginas de destino · {selected.length}/30</strong>
        <button
          type="button"
          onClick={() => choose([])}
          disabled={!selected.length}
        >
          Quitar selección
        </button>
      </div>
      {!!error && <p role="alert">{error}</p>}
      <div className="publication-folder-grid">
        {folders.map((f) => (
          <div key={f.id}>
            <button
              type="button"
              aria-pressed={f.pageIds.every((id) => selected.includes(id))}
              onClick={() => {
                setActive(f.id);
                setName(f.name);
                choose(
                  f.pageIds.every((id) => selected.includes(id))
                    ? selected.filter((id) => !f.pageIds.includes(id))
                    : [...selected, ...f.pageIds],
                );
              }}
            >
              ▣ {f.name}
              <small>{f.pageIds.length} páginas</small>
            </button>
            <button
              type="button"
              aria-label={`Editar carpeta ${f.name}`}
              onClick={() => {
                setActive(f.id);
                setName(f.name);
                choose(f.pageIds);
              }}
            >
              Editar
            </button>
          </div>
        ))}
      </div>
      <details>
        <summary>Organizar carpetas</summary>
        <small>
          Guarda tus grupos de páginas aquí para reutilizarlos en próximas
          publicaciones.
        </small>
        <label>
          Nombre de la carpeta
          <input
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ejemplo: Colombia"
          />
        </label>
        <div className="social-row">
          <button
            type="button"
            disabled={
              busy || !authorization || !selected.length || !name.trim()
            }
            onClick={() => save()}
          >
            Guardar carpeta con {selected.length} páginas
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setActive("");
              setName("");
            }}
          >
            Nueva carpeta
          </button>
          {active && (
            <button type="button" disabled={busy} onClick={() => save(true)}>
              Eliminar carpeta
            </button>
          )}
        </div>
      </details>
      <label>
        Buscar páginas
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(100);
          }}
          placeholder="Nombre o ID de Facebook"
        />
      </label>
      <div className="publication-page-options">
        {filtered.slice(0, limit).map((p) => (
          <label key={p.id} className="social-check">
            <input
              type="checkbox"
              checked={selected.includes(p.id)}
              onChange={(e) =>
                choose(
                  e.target.checked
                    ? [...selected, p.id]
                    : selected.filter((id) => id !== p.id),
                )
              }
            />
            <span>
              <strong>{p.name}</strong>
              <small>{p.id}</small>
            </span>
          </label>
        ))}
      </div>
      {filtered.length > limit && (
        <button type="button" onClick={() => setLimit((n) => n + 100)}>
          Mostrar más páginas ({limit} de {filtered.length})
        </button>
      )}
      {!!selected.length && (
        <div className="publication-selected-pages">
          {selected.map((id) => (
            <button
              type="button"
              key={id}
              onClick={() => choose(selected.filter((p) => p !== id))}
              aria-label={`Quitar página ${pages.find((p) => p.id === id)?.name ?? id}`}
            >
              {pages.find((p) => p.id === id)?.name ??
                `Página ${id} · no disponible`}{" "}
              ✕
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
