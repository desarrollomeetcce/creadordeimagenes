"use client";
import { useContext, useEffect, useRef, useState } from "react";
import type { CampaignItem } from "../../lib/creative-studio/campaign-policy";
import "./studio-social-publishing.css";
import { CurrentUserId } from "./role-guide";
import { PublicationFacebookHandoff } from "./publication-facebook-handoff";
import { PublicationPagePicker } from "./publication-page-picker";
import {
  readPublicationPages,
  rememberPublicationPages,
} from "../../lib/creative-studio/publication-page-cache";
import {
  publicationPageWait,
  publicationWaitFromContext,
  readPublicationWait,
  rememberPublicationWait,
  type PublicationPageWait,
} from "../../lib/creative-studio/publication-page-wait";
import {
  publicationHistoryState,
  publicationHistoryDelay,
} from "../../lib/creative-studio/publication-history";
type Timing = { mode: "NOW" | "AT" | "DELAY"; at: string; hours: string };
const newTiming = (): Timing => ({
  mode: "NOW",
  at: localDate(new Date(Date.now() + 3600000)),
  hours: "1",
});
export type PublicationDefaults = {
  pageId?: string;
  caption?: string;
};
async function request(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const r = await fetch("/api/" + path, {
    method,
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(120000)])
      : AbortSignal.timeout(120000),
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const value = await r.json();
  if (!r.ok) {
    const e = new Error(value.error ?? "No se pudo completar la operación.");
    const wait = publicationPageWait(value);
    Object.assign(e, {
      status: r.status,
      ...(wait ? { code: "META_PUBLICATION_WAIT", ...wait } : {}),
    });
    throw e;
  }
  return value;
}
function pageStorage() {
  try {
    return sessionStorage;
  } catch {
    return { getItem: () => null, setItem: () => {} };
  }
}
function localDate(date: Date) {
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function StudioSocialPublishing({
  categoryId,
  items,
  defaults,
  onClose,
}: {
  categoryId: string;
  items: CampaignItem[];
  defaults: PublicationDefaults;
  onClose: () => void;
}) {
  const userId = useContext(CurrentUserId);
  const dialog = useRef<HTMLDialogElement>(null),
    lock = useRef(false),
    requestId = useRef(crypto.randomUUID()),
    forcePages = useRef(false),
    pageWaitRef = useRef<
      (PublicationPageWait & { authorizationId: string }) | null
    >(null);
  const [tab, setTab] = useState("meta"),
    [context, setContext] = useState<any>(null),
    [history, setHistory] = useState<any[]>([]),
    [connection, setConnection] = useState(""),
    [authorization, setAuthorization] = useState(""),
    [targets, setTargets] = useState<any>(null),
    [pageId, setPageId] = useState(defaults.pageId ?? ""),
    [facebook, setFacebook] = useState(true),
    [instagram, setInstagram] = useState(false),
    [mode, setMode] = useState("INDIVIDUAL"),
    [caption, setCaption] = useState(defaults.caption ?? ""),
    [linkConsent, setLinkConsent] = useState(false),
    [contactMode, setContactMode] = useState(() =>
      items.some((item) =>
        item.variationIds.some((id) => item.mediaTypes?.[id] === "VIDEO"),
      )
        ? "NONE"
        : "NATIVE",
    ),
    [extraPageIds, setExtraPageIds] = useState<string[]>([]),
    [contacts, setContacts] = useState<
      Record<
        string,
        {
          authorizationId: string;
          revision: number;
          number?: string;
          verifiedLink?: boolean;
          message?: string;
        }
      >
    >({}),
    [checkPageId, setCheckPageId] = useState(""),
    [comments, setComments] = useState(false),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [sending, setSending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [captionMode, setCaptionMode] = useState("COMMON"),
    [individualCaptions, setIndividualCaptions] = useState<
      Record<string, string>
    >({}),
    [historyError, setHistoryError] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const [pageWait, setPageWait] = useState<
    (PublicationPageWait & { authorizationId: string }) | null
  >(null);
  const [pageRetry, setPageRetry] = useState(0);
  const [resources, setResources] = useState(() =>
    items.flatMap((item) =>
      item.variationIds.map((id, i) => ({
        id,
        name: `${item.name} · ${i + 1}`,
        type: item.mediaTypes?.[id] ?? "UNKNOWN",
      })),
    ),
  );
  const [included, setIncluded] = useState(() => resources.map((r) => r.id));
  const [timings, setTimings] = useState<Record<string, Timing>>({});
  const [albumTiming, setAlbumTiming] = useState<Timing>(newTiming);
  const individualInitialized = useRef(false);
  const historyFlight = useRef<{
    promise: Promise<void>;
    signal?: AbortSignal;
    scope: string;
  } | null>(null);
  const selectedResources = resources.filter((r) => included.includes(r.id));
  const effectiveIndividual =
    captionMode === "PER_RESOURCE" && mode === "INDIVIDUAL";
  const groups =
    mode === "CAROUSEL" ? selectedResources.slice(0, 1) : selectedResources;
  function timing(id: string): Timing {
    return mode === "CAROUSEL"
      ? albumTiming
      : (timings[id] ?? { mode: "NOW", at: "", hours: "1" });
  }
  function updateTiming(id: string, value: Partial<Timing>) {
    edit();
    if (mode === "CAROUSEL") setAlbumTiming((t) => ({ ...t, ...value }));
    else
      setTimings((t) => ({
        ...t,
        [id]: { ...(t[id] ?? newTiming()), ...value },
      }));
  }
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const page = targets?.pages?.find((p: any) => p.id === pageId),
    auth = context?.authorizations?.find((a: any) => a.id === authorization),
    selectedConnection = context?.connections?.find(
      (c: any) => c.id === connection,
    );
  const selectedPageIds = [
    ...new Set([pageId, ...extraPageIds].filter(Boolean)),
  ];
  const selectedPages = selectedPageIds.map((id) =>
    targets?.pages?.find((p: any) => p.id === id),
  );
  const linkContact =
    selectedPageIds.length === 1 ? contacts[selectedPageIds[0]] : undefined;
  const whatsapp =
    linkContact?.verifiedLink &&
    linkContact.authorizationId === authorization &&
    linkContact.revision === auth?.revision
      ? (linkContact.number ?? "")
      : "";
  useEffect(() => {
    setLinkConsent(false);
  }, [
    authorization,
    auth?.revision,
    selectedPageIds.join(","),
    whatsapp,
    contactMode,
  ]);
  function preparedCaption(text: string) {
    return (
      text +
      (contactMode === "LINK" && linkConsent && whatsapp
        ? `\n\nWhatsApp: https://wa.me/${whatsapp}`
        : "")
    );
  }
  const allPagesAvailable =
    selectedPages.length > 0 && selectedPages.every(Boolean);
  const allInstagram =
    allPagesAvailable &&
    selectedPages.every((p) => p.instagramId) &&
    new Set(selectedPages.map((p) => p.instagramId)).size ===
      selectedPages.length;
  function choosePages(ids: string[]) {
    edit();
    setConsent(false);
    setPageId(ids[0] ?? "");
    setExtraPageIds(ids.slice(1));
    setInstagram(false);
    setComments(false);
  }
  const nativeSupported =
    facebook && selectedResources.every((r) => r.type !== "VIDEO");
  const pageBlocked =
    pageWait?.authorizationId === authorization &&
    Date.parse(pageWait.retryAt) > Date.now();
  const count = groups.length;
  const immediate = groups.filter((r) => timing(r.id).mode === "NOW").length;
  const submitLabel =
    immediate === count
      ? "Publicar ahora"
      : immediate
        ? "Publicar y programar"
        : "Programar publicaciones";
  const captionLength = caption.length;
  const checkedId = checkPageId.trim();
  const checkedPage = targets?.pages?.find((p: any) => p.id === checkedId);
  const excludedPage = targets?.unavailablePages?.find(
    (p: any) => p.id === checkedId,
  );
  function restorePages(a: any, preferred = "") {
    if (selectedResources.every((r) => r.type !== "VIDEO")) {
      setContactMode("NATIVE");
      setFacebook(true);
    } else setContactMode("NONE");
    setExtraPageIds([]);
    setContacts({});
    const cached = readPublicationPages(pageStorage(), userId, a);
    forcePages.current = false;
    const savedWait = readPublicationWait(pageStorage(), userId, a);
    const hold = publicationWaitFromContext(savedWait, a?.quotaBlockedUntil);
    forcePages.current = !!hold && !!savedWait;
    rememberPublicationWait(pageStorage(), userId, a, hold);
    pageWaitRef.current = hold ? { ...hold, authorizationId: a.id } : null;
    setPageWait(pageWaitRef.current);
    setTargets(cached?.targets ?? null);
    setPageId(
      cached?.targets.pages.some((p) => p.id === preferred)
        ? preferred
        : (cached?.pageId ?? preferred),
    );
    setInstagram(false);
    setComments(false);
  }
  async function refresh(signal?: AbortSignal) {
    const scope = `${userId}:${categoryId}`;
    if (
      historyFlight.current?.scope === scope &&
      !historyFlight.current.signal?.aborted
    )
      return historyFlight.current.promise;
    const flight = (async () => {
      try {
        const rows = await request(
          `social-publications?categoryId=${encodeURIComponent(categoryId)}`,
          "GET",
          undefined,
          signal,
        );
        if (!signal?.aborted) {
          setHistory(rows);
          setHistoryError("");
        }
      } catch (e) {
        if (!signal?.aborted)
          setHistoryError(
            e instanceof Error
              ? e.message
              : "No se pudo actualizar el historial.",
          );
      }
    })();
    historyFlight.current = { promise: flight, signal, scope };
    try {
      await flight;
    } finally {
      if (historyFlight.current?.promise === flight)
        historyFlight.current = null;
    }
  }
  useEffect(() => {
    if (tab !== "meta") return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const delay = historyError ? 60000 : publicationHistoryDelay(history);
    const poll = async () => {
      clearTimeout(timer);
      if (!lock.current && document.visibilityState === "visible")
        await refresh(abort.signal);
      if (!abort.signal.aborted && delay !== null)
        timer = setTimeout(poll, delay);
    };
    if (delay !== null) timer = setTimeout(poll, delay);
    const visible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [tab, categoryId, userId, history, historyError]);
  useEffect(() => {
    dialog.current?.showModal();
    const abort = new AbortController();
    void refresh(abort.signal);
    request("social-publications/context", "GET", undefined, abort.signal)
      .then((c) => {
        setContext(c);
        const a = c.authorizations.find((a: any) => a.valid);
        setAuthorization(a?.id ?? "");
        setConnection(a?.connectionId ?? c.connections[0]?.id ?? "");
        restorePages(a, defaults.pageId);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [categoryId, userId]);
  function pausePages(error: unknown, authorizationValue = auth) {
    const wait = publicationPageWait(error);
    if (!wait || !authorizationValue?.valid) return false;
    const value = { ...wait, authorizationId: authorizationValue.id };
    pageWaitRef.current = value;
    setPageWait(value);
    rememberPublicationWait(pageStorage(), userId, authorizationValue, wait);
    forcePages.current = true;
    setPageRetry((n) => n + 1);
    return true;
  }
  useEffect(() => {
    if (tab !== "meta" || !auth?.valid) {
      setBusy(false);
      return;
    }
    const memory = pageWaitRef.current;
    const hold =
      readPublicationWait(pageStorage(), userId, auth) ??
      (memory &&
      memory.authorizationId === auth.id &&
      Date.parse(memory.retryAt) > Date.now()
        ? memory
        : null);
    if (hold) {
      const value = { ...hold, authorizationId: auth.id };
      pageWaitRef.current = value;
      setPageWait(value);
      setBusy(false);
      forcePages.current ||= !readPublicationPages(pageStorage(), userId, auth);
      // Only catalog GETs resume. No schedule/cancel/retry mutation is replayed.
      let timer: ReturnType<typeof setTimeout>;
      const retry = () => {
        if (lock.current || document.visibilityState !== "visible") {
          timer = setTimeout(retry, 1000);
          return;
        }
        setPageRetry((n) => n + 1);
      };
      timer = setTimeout(
        retry,
        Math.max(100, Date.parse(hold.retryAt) - Date.now() + 250),
      );
      return () => clearTimeout(timer);
    }
    pageWaitRef.current = null;
    setPageWait(null);
    if (
      readPublicationPages(pageStorage(), userId, auth) &&
      !forcePages.current
    ) {
      setBusy(false);
      return;
    }
    forcePages.current = false;
    const abort = new AbortController();
    setBusy(true);
    setError("");
    request(
      `social-publications/targets/${encodeURIComponent(auth.id)}`,
      "GET",
      undefined,
      abort.signal,
    )
      .then((t) => {
        if (abort.signal.aborted) return;
        setTargets(t);
        const selected = t.pages.some((p: any) => p.id === pageId)
          ? pageId
          : "";
        // Keep missing destinations visible so a refresh cannot silently narrow the audience.
        if (!selected) {
          setInstagram(false);
          setComments(false);
        }
        rememberPublicationPages(pageStorage(), userId, auth, t, selected);
        rememberPublicationWait(pageStorage(), userId, auth, null);
      })
      .catch((e) => {
        if (!abort.signal.aborted && !pausePages(e, auth)) setError(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [userId, authorization, auth?.revision, auth?.valid, pageRetry, tab]);
  async function action(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      if (!pausePages(e))
        setError(e instanceof Error ? e.message : "No se pudo completar.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function inspectContacts(strict = false) {
    for (const id of selectedPageIds) {
      try {
        const result = await request(
          `social-publications/whatsapp/${encodeURIComponent(authorization)}?pageId=${encodeURIComponent(id)}${strict ? "" : "&inspect=1"}`,
        );
        if (
          result.pageId !== id ||
          result.authorizationId !== authorization ||
          result.authorizationRevision !== auth?.revision
        )
          throw new Error(
            "La autorización cambió; vuelve a consultar el contacto.",
          );
        setContacts((a) => ({
          ...a,
          [id]: {
            authorizationId: authorization,
            revision: auth.revision,
            verifiedLink: strict,
            ...(result.number
              ? { number: result.number }
              : {
                  message: `Meta no expuso un contacto único de WhatsApp: ${result.contact?.state ?? "NO_MATCH"}.`,
                }),
          },
        }));
      } catch (e) {
        if (pausePages(e)) break;
        setContacts((a) => ({
          ...a,
          [id]: {
            authorizationId: authorization,
            revision: auth.revision,
            message: "No se pudo verificar el número vinculado a esta página.",
          },
        }));
      }
    }
  }
  function close() {
    if (!lock.current) onClose();
  }
  function edit() {
    if (!uncertain) requestId.current = crypto.randomUUID();
  }
  function loadPages() {
    if (lock.current || busy || pageBlocked) return;
    forcePages.current = true;
    setError("");
    setPageRetry((n) => n + 1);
  }
  async function schedule() {
    await action(async () => {
      if (selectedResources.length > 30)
        throw new Error("Selecciona como máximo 30 recursos por programación.");
      if (
        !selectedResources.length ||
        !allPagesAvailable ||
        (!facebook && !instagram)
      )
        throw new Error("Selecciona recursos, página y al menos un destino.");
      if (
        effectiveIndividual
          ? selectedResources.some(
              (r) => (individualCaptions[r.id] ?? "").length > 2200,
            )
          : captionLength > 2200
      )
        throw new Error("El texto supera 2200 caracteres.");
      if (!consent)
        throw new Error(
          "Confirma la programación y la conservación temporal de los recursos.",
        );
      const deliveries = groups.map((r) => {
        const t = timing(r.id);
        if (t.mode === "NOW") return { variationId: r.id, mode: "NOW" };
        if (t.mode === "DELAY") {
          const minutes = Math.round(Number(t.hours) * 60);
          if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43200)
            throw new Error("Elige una espera entre un minuto y 30 días.");
          return { variationId: r.id, mode: "DELAY", delayMinutes: minutes };
        }
        const d = new Date(t.at);
        if (
          !Number.isFinite(d.valueOf()) ||
          d.valueOf() < Date.now() + 60000 ||
          d.valueOf() > Date.now() + 30 * 86400000
        )
          throw new Error(
            "Elige fechas entre un minuto y 30 días desde ahora.",
          );
        return { variationId: r.id, mode: "AT", at: d.toISOString() };
      });
      if (
        mode === "CAROUSEL" &&
        (selectedResources.length < 2 ||
          selectedResources.length > 10 ||
          selectedResources.some((r) => r.type === "VIDEO"))
      )
        throw new Error(
          "El carrusel admite de 2 a 10 imágenes. Los videos van individualmente.",
        );
      if (contactMode === "NATIVE" && !nativeSupported)
        throw new Error(
          "Selecciona imágenes y Facebook para solicitar el botón de WhatsApp.",
        );
      if (
        contactMode === "LINK" &&
        (!whatsapp || !linkConsent || selectedPageIds.length !== 1)
      )
        throw new Error(
          "Consulta el número vinculado de una sola página y confirma el enlace de texto antes de enviar.",
        );
      const destinations = selectedPages.map((p) => ({
        pageId: p.id,
        ...(instagram ? { instagramId: p.instagramId } : {}),
      }));
      const total =
        count *
        destinations.length *
        ((facebook ? 1 : 0) + (instagram ? 1 : 0));
      if (total > 300)
        throw new Error(
          "Envía hasta 300 publicaciones por tanda; reduce páginas o recursos.",
        );
      const payload = {
        requestId: requestId.current,
        categoryId,
        authorizationId: authorization,
        pageId,
        ...(destinations.length > 1 ? { destinations } : {}),
        instagramId: instagram ? page.instagramId : undefined,
        platforms: [
          ...(facebook ? ["FACEBOOK"] : []),
          ...(instagram ? ["INSTAGRAM"] : []),
        ],
        mode,
        variationIds: selectedResources.map((r) => r.id),
        caption,
        ...(contactMode === "LINK" && whatsapp ? { whatsapp } : {}),
        ...(contactMode === "NATIVE" ? { nativeWhatsapp: true } : {}),
        times: [],
        deliveries,
        ...(effectiveIndividual
          ? {
              captionMode: "PER_RESOURCE",
              resourceCaptions: selectedResources.map((r) => ({
                variationId: r.id,
                caption: individualCaptions[r.id] ?? "",
              })),
            }
          : {}),
        timezone,
        disableInstagramComments: instagram && comments,
        consent: true,
      };
      let result: any;
      setSending(true);
      try {
        result = await request("social-publications", "POST", payload);
      } catch (e) {
        if ((e as any)?.status && (e as any).status < 500) {
          requestId.current = crypto.randomUUID();
          throw e;
        }
        setUncertain(true);
        throw new Error(
          `${e instanceof Error ? e.message : "Respuesta no recibida."} Actualiza el historial antes de intentar otra programación. No cambies los datos mientras se comprueba.`,
        );
      } finally {
        setSending(false);
      }
      if (result.status !== "READY") {
        setUncertain(true);
        throw new Error(
          result.status === "PREPARING"
            ? "La solicitud sigue preparándose. Actualiza el historial; no crees otra."
            : "No se pudo preparar. Cierra y vuelve a abrir para corregir los datos.",
        );
      }
      setUncertain(false);
      setNotice(
        "Envíos preparados. Los inmediatos pasan a procesamiento; aquí aparecerá el enlace cuando Meta confirme la publicación.",
      );
      setConsent(false);
      requestId.current = crypto.randomUUID();
      await refresh();
    });
  }
  return (
    <dialog
      ref={dialog}
      className="social-publisher"
      data-window-static="true"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-labelledby="social-title"
    >
      <header>
        <div>
          <small>DEL ESTUDIO A TUS REDES</small>
          <h2 id="social-title">Publicaciones</h2>
          <p>Tus recursos, con su propio calendario.</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={close}
          aria-label="Cerrar publicaciones"
        >
          ✕ Cerrar
        </button>
      </header>
      <nav aria-label="Red de publicación">
        <button
          type="button"
          aria-pressed={tab === "meta"}
          onClick={() => setTab("meta")}
        >
          Facebook · Instagram
        </button>
        <button
          type="button"
          aria-pressed={tab === "tiktok"}
          onClick={() => setTab("tiktok")}
        >
          TikTok · cómo conectar
        </button>
      </nav>
      <div className="social-scroll">
        {error && (
          <p role="alert" className="social-error">
            {error}
          </p>
        )}
        {pageBlocked && (
          <p role="status" className="social-wait">
            <strong>
              {pageWait?.reason === "pacing"
                ? "Consultas en cola."
                : "Consultas de Meta en pausa."}
            </strong>{" "}
            Reintento previsto:{" "}
            {new Date(pageWait!.retryAt).toLocaleString("es-PE", {
              timeZone: "America/Lima",
            })}{" "}
            (Lima). Se conservan tus recursos y selección. No necesitas volver a
            autorizar.
          </p>
        )}
        {notice && (
          <p role="status" className="social-notice">
            {notice}
          </p>
        )}
        {tab === "tiktok" ? (
          <section className="social-guide">
            <h3>Prepara tu aplicación de TikTok</h3>
            <p>
              Esta versión publica en Meta. TikTok requiere su propia conexión;
              todavía no se envían publicaciones a TikTok desde este panel.
            </p>
            <ol>
              <li>
                Registra una aplicación en{" "}
                <a
                  href="https://developers.tiktok.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  TikTok for Developers ↗
                </a>
                , con tu sitio, política de privacidad y términos.
              </li>
              <li>
                Solicita Login Kit y Content Posting API, con Direct Post. La
                publicación de video y fotos utiliza <code>video.publish</code>;
                añade <code>user.info.basic</code> si se mostrará la identidad
                conectada.
              </li>
              <li>
                Solicita la revisión de permisos y la auditoría de Direct Post
                para publicar públicamente. Las aplicaciones sin auditar tienen
                restricciones; TikTok decide la aprobación y la elegibilidad de
                herramientas internas.
              </li>
              <li>
                Después se implementará el inicio de sesión en esta plataforma y
                su URL de retorno exacta. No coloques una URL inventada ni
                compartas tu Client Secret por chat.
              </li>
            </ol>
            <p>
              La cuenta autoriza la publicación. La privacidad, comentarios y
              opciones disponibles deben consultarse para ese creador; el
              carrusel de fotos se publica como una sola publicación.
            </p>
            <a
              href="https://developers.tiktok.com/doc/content-posting-api-get-started"
              target="_blank"
              rel="noopener noreferrer"
            >
              Documentación oficial de Content Posting API ↗
            </a>
          </section>
        ) : (
          <>
            <fieldset
              disabled={busy || uncertain}
              onChange={edit}
              className="social-setup"
            >
              <legend>1 · Conecta tu página</legend>
              <div className="social-row">
                <label>
                  Aplicación de Meta
                  <select
                    value={connection}
                    onChange={(e) => {
                      setConnection(e.target.value);
                      const a = context?.authorizations.find(
                        (a: any) =>
                          a.connectionId === e.target.value && a.valid,
                      );
                      setAuthorization(a?.id ?? "");
                      restorePages(a);
                    }}
                  >
                    <option value="">Selecciona una conexión</option>
                    {context?.connections.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={!connection}
                  onClick={() =>
                    action(async () => {
                      const { url } = await request(
                        `meta-ads/connections/${encodeURIComponent(connection)}/publishing-oauth`,
                        "POST",
                        {},
                      );
                      const u = new URL(url);
                      if (
                        u.protocol !== "https:" ||
                        !/(^|\.)facebook\.com$/.test(u.hostname)
                      )
                        throw new Error("URL de autorización inválida.");
                      location.assign(u.href);
                    })
                  }
                >
                  {auth?.valid
                    ? "Revisar autorización"
                    : "Autorizar publicaciones"}
                </button>
                <button
                  type="button"
                  disabled={!auth?.valid || pageBlocked}
                  onClick={loadPages}
                >
                  {pageBlocked
                    ? "En espera de Meta"
                    : busy && !targets
                      ? "Cargando páginas…"
                      : targets
                        ? "Actualizar páginas"
                        : "Cargar páginas"}
                </button>
              </div>
              {context && !auth?.valid && (
                <p role="status">
                  Falta autorizar publicaciones para esta aplicación. Pulsa
                  «Autorizar publicaciones» y selecciona tus páginas en
                  Facebook.
                </p>
              )}
              <small>
                {auth?.valid
                  ? "Autorización guardada. Solo debes revisarla si caduca, revocas el acceso o necesitas añadir páginas. Las páginas cargadas se recuerdan en esta pestaña. Se cargarán automáticamente cuando hagan falta."
                  : "Autoriza una vez las páginas que utilizarás. Esta conexión se guarda aparte de Meta Ads; no necesitas pegar tokens de cada página."}
              </small>
              {selectedConnection?.usesLoginConfiguration && (
                <small>
                  Esta conexión usa Facebook Login para empresas. Sus permisos
                  se definen en la configuración de Meta.{" "}
                  {selectedConnection?.appId && (
                    <a
                      href={`https://developers.facebook.com/apps/${encodeURIComponent(selectedConnection.appId)}/`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Abrir aplicación en Meta ↗
                    </a>
                  )}
                </small>
              )}
              {targets && (
                <small role="status">
                  {targets.pages.length} páginas disponibles con permiso para
                  crear contenido.
                  {targets.inspectedPageCount != null
                    ? ` Meta devolvió ${targets.inspectedPageCount} páginas únicas.`
                    : ""}
                  {!!targets.unavailablePages?.length &&
                    ` ${targets.unavailablePages.length} sin tarea de contenido o credencial de publicación confirmada.`}
                </small>
              )}
              {targets?.catalogueComplete === false && (
                <small role="status">
                  Catálogo parcial: Meta no permitió completar alguna fuente o
                  no entregó un cursor de continuación. Puedes usar las páginas
                  verificadas; la lista aún puede estar incompleta.
                </small>
              )}
              {targets && (
                <details>
                  <summary>¿Falta una página? Verificar acceso</summary>
                  <small>
                    Aplicación:{" "}
                    {
                      context?.connections.find((c: any) => c.id === connection)
                        ?.name
                    }
                    {targets.applicationId
                      ? ` · ID ${targets.applicationId}`
                      : ""}
                    .
                    {targets.inspectedPageCount != null
                      ? ` Meta devolvió ${targets.inspectedPageCount} páginas en esta autorización.`
                      : ""}{" "}
                    El acceso para anuncios puede ser diferente del permiso para
                    publicar.
                  </small>
                  {!!targets.sourceStatus?.length && (
                    <small>
                      {targets.sourceStatus
                        .map(
                          (s: any) =>
                            `${s.source === "accounts" ? "Administradas" : "Asignadas"}: ${s.available ? `${s.count}${s.complete ? "" : " · incompleta"}` : "fuente no disponible para esta autorización"}`,
                        )
                        .join(" · ")}
                    </small>
                  )}
                  <label>
                    ID de la página que buscas
                    <input
                      inputMode="numeric"
                      maxLength={40}
                      placeholder="Pega el ID público de Facebook"
                      value={checkPageId}
                      onChange={(e) =>
                        setCheckPageId(e.target.value.replace(/\D/g, ""))
                      }
                    />
                  </label>
                  {checkedId && (
                    <p role="status">
                      {checkedPage
                        ? `${checkedPage.name}: disponible. Puedes buscarla por este ID en el selector.`
                        : excludedPage
                          ? `${excludedPage.name}: ${excludedPage.reason === "CONTENT_PERMISSION" ? "Meta no devolvió una tarea de creación de contenido o administración. Revisa tu acceso a la página y la autorización de esta aplicación." : "Meta no entregó la credencial de esta página. Revisa la autorización de publicaciones."}`
                          : "Meta no devolvió este ID para la autorización de esta aplicación. Comprueba el acceso a la página en Facebook y su selección en Revisar autorización; después pulsa Actualizar páginas. Esto no significa que la página no exista."}
                    </p>
                  )}
                </details>
              )}
              <div className="social-row">
                <PublicationPagePicker
                  key={`${userId}:${authorization}`}
                  authorization={authorization}
                  pages={targets?.pages ?? []}
                  selected={selectedPageIds}
                  onSelect={choosePages}
                />
                <label className="social-check">
                  <input
                    type="checkbox"
                    checked={facebook}
                    onChange={(e) => setFacebook(e.target.checked)}
                  />
                  Facebook
                </label>
                <label className="social-check">
                  <input
                    type="checkbox"
                    disabled={!allInstagram && !instagram}
                    checked={instagram}
                    onChange={(e) => setInstagram(e.target.checked)}
                  />
                  Instagram{" "}
                  {selectedPageIds.length > 1
                    ? "profesional de cada página"
                    : page?.instagramName
                      ? `@${page.instagramName}`
                      : "profesional vinculado"}
                </label>
              </div>
            </fieldset>
            <p>
              {selectedPageIds.length} páginas elegidas · {count} publicaciones
              por página y red ·{" "}
              {count *
                selectedPageIds.length *
                ((facebook ? 1 : 0) + (instagram ? 1 : 0))}{" "}
              publicaciones en total. Solo se enviará a los destinos
              seleccionados. Hasta 300 por tanda.
              {selectedPageIds.length > 0 &&
                !allPagesAvailable &&
                " Hay páginas no disponibles; quítalas o revisa su acceso antes de enviar."}
              {!allInstagram &&
                " Instagram requiere que todas las páginas elegidas tengan una cuenta profesional distinta y autorizada."}
            </p>
            <fieldset disabled={busy || uncertain} onChange={edit}>
              <legend>2 · Prepara el contenido</legend>
              <div className="social-row">
                <label>
                  Formato
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="INDIVIDUAL">
                      Una publicación por recurso
                    </option>
                    <option value="CAROUSEL">
                      Álbum / carrusel de imágenes (2–10)
                    </option>
                  </select>
                </label>
                <span>
                  {selectedResources.length} de {resources.length} recursos ·{" "}
                  {count} publicaciones por red
                </span>
              </div>
              {!resources.length && (
                <p>
                  Selecciona primero los afiches o videos en el centro de
                  Proyectos. Puedes revisar el historial desde aquí.
                </p>
              )}
              <div
                className="social-segments"
                aria-label="Texto de las publicaciones"
              >
                <button
                  type="button"
                  aria-pressed={!effectiveIndividual}
                  onClick={() => {
                    edit();
                    setCaptionMode("COMMON");
                  }}
                >
                  Un mensaje para todos
                </button>
                <button
                  type="button"
                  disabled={mode === "CAROUSEL"}
                  aria-pressed={effectiveIndividual}
                  onClick={() => {
                    edit();
                    if (!individualInitialized.current) {
                      setIndividualCaptions(
                        Object.fromEntries(
                          resources.map((r) => [r.id, caption]),
                        ),
                      );
                      individualInitialized.current = true;
                    }
                    setCaptionMode("PER_RESOURCE");
                  }}
                >
                  Un mensaje por recurso
                </button>
              </div>
              {mode === "CAROUSEL" && (
                <small>El álbum utiliza un solo mensaje.</small>
              )}
              <p>
                Marca los recursos que quieras publicar. Puedes quitar y volver
                a incluir sin borrar los archivos.
              </p>
              <div className="social-resources">
                {resources.map((r, i) => (
                  <div
                    key={r.id}
                    className="social-resource-card"
                    data-selected={included.includes(r.id)}
                  >
                    <label className="social-check">
                      <input
                        type="checkbox"
                        checked={included.includes(r.id)}
                        aria-label={`Incluir ${r.name}`}
                        onChange={(e) =>
                          setIncluded((a) =>
                            e.target.checked
                              ? [...a, r.id]
                              : a.filter((id) => id !== r.id),
                          )
                        }
                      />{" "}
                      Incluir
                    </label>
                    {r.type === "VIDEO" ? (
                      <span className="social-video-icon" aria-label="Video">
                        ▶ Video
                      </span>
                    ) : (
                      <img
                        src={`/api/variations/${encodeURIComponent(r.id)}?thumbnail=true`}
                        alt=""
                        loading="lazy"
                        onError={(e) => {
                          e.currentTarget.hidden = true;
                        }}
                      />
                    )}
                    <strong>{r.name}</strong>
                    {effectiveIndividual && (
                      <label>
                        Mensaje de {r.name}
                        <textarea
                          rows={3}
                          maxLength={2200}
                          disabled={!included.includes(r.id)}
                          value={individualCaptions[r.id] ?? ""}
                          onChange={(e) =>
                            setIndividualCaptions((a) => ({
                              ...a,
                              [r.id]: e.target.value,
                            }))
                          }
                        />
                        <small>
                          {(individualCaptions[r.id] ?? "").length}/2200
                        </small>
                      </label>
                    )}
                    <button
                      type="button"
                      disabled={i === 0}
                      aria-label={`Subir ${r.name}`}
                      onClick={() => {
                        edit();
                        setResources((a) => {
                          const n = [...a];
                          [n[i - 1], n[i]] = [n[i], n[i - 1]];
                          return n;
                        });
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={i === resources.length - 1}
                      aria-label={`Bajar ${r.name}`}
                      onClick={() => {
                        edit();
                        setResources((a) => {
                          const n = [...a];
                          [n[i + 1], n[i]] = [n[i], n[i + 1]];
                          return n;
                        });
                      }}
                    >
                      ↓
                    </button>
                  </div>
                ))}
              </div>
              {!effectiveIndividual && (
                <label>
                  Texto de la publicación · común a estos recursos
                  <textarea
                    rows={4}
                    maxLength={2200}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                  />
                  <small>
                    {captionLength}/2200 caracteres
                    {contactMode === "LINK" && whatsapp
                      ? " · el enlace de WhatsApp también cuenta en el límite"
                      : ""}
                    .
                  </small>
                </label>
              )}
              <section
                className="social-contact"
                aria-label="Contacto de la publicación"
              >
                <div className="social-contact-heading">
                  <span aria-hidden="true">◉</span>
                  <div>
                    <h3>Recibe consultas por WhatsApp</h3>
                    <small>
                      Elige cómo quieres que te contacten desde esta
                      publicación.
                    </small>
                  </div>
                </div>
                <div className="social-segments" aria-label="Tipo de contacto">
                  <button
                    type="button"
                    aria-pressed={contactMode === "NONE"}
                    onClick={() => {
                      edit();
                      setContactMode("NONE");
                    }}
                  >
                    Sin contacto
                  </button>
                  <button
                    type="button"
                    aria-pressed={contactMode === "NATIVE"}
                    onClick={() => {
                      edit();
                      setContactMode("NATIVE");
                    }}
                  >
                    Botón de WhatsApp
                  </button>
                  <button
                    type="button"
                    aria-pressed={contactMode === "LINK"}
                    onClick={() => {
                      edit();
                      setContactMode("LINK");
                    }}
                  >
                    Enlace en el mensaje
                  </button>
                </div>
                {contactMode === "NATIVE" && (
                  <>
                    <p>
                      La creación del botón nativo sigue sin confirmarse: Meta
                      ha devuelto NO_ACTION en los envíos revisados. Esta opción
                      solo solicita el botón en la publicación de{" "}
                      <strong>Facebook</strong>, sin crear publicidad ni cargos.
                      Disponible aquí para imágenes y álbumes; Instagram
                      conserva su publicación habitual.
                    </p>
                    {!nativeSupported && (
                      <p role="status">
                        Selecciona Facebook y utiliza solo imágenes para
                        solicitar este botón.
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={
                        !page || !auth?.valid || pageBlocked || !nativeSupported
                      }
                      onClick={() => action(() => inspectContacts())}
                    >
                      Consultar números (opcional)
                    </button>
                    <div className="social-contact-preview">
                      {selectedPageIds.map((id) => {
                        const c = contacts[id],
                          current =
                            c?.authorizationId === authorization &&
                            c.revision === auth?.revision;
                        return (
                          <div key={id}>
                            <strong>
                              {targets?.pages?.find((p: any) => p.id === id)
                                ?.name ?? id}
                            </strong>
                            <small>
                              {current && c.number
                                ? `WhatsApp visible en Meta: +${c.number}`
                                : current && c.message
                                  ? c.message
                                  : "Destino solicitado: el WhatsApp predeterminado de esta página. Sin confirmar."}
                            </small>
                          </div>
                        );
                      })}
                    </div>
                    <small>
                      No necesitas consultar ni introducir un número para
                      publicar. Se solicitará a Meta el botón con el WhatsApp
                      configurado en esta página. El historial indicará si Meta
                      lo confirmó; si no, mostrará una advertencia con el enlace
                      de la publicación.
                    </small>
                  </>
                )}
                {contactMode === "LINK" && (
                  <>
                    <p>
                      Alternativa: un enlace de texto, no el botón nativo. Solo
                      se utiliza un número que Meta devuelva para la página
                      elegida. En Instagram la descripción no ofrece enlaces
                      clicables.
                    </p>
                    {selectedPageIds.length !== 1 && (
                      <p>
                        Selecciona una sola página para utilizar su enlace de
                        WhatsApp.
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={
                        selectedPageIds.length !== 1 ||
                        !page ||
                        !auth?.valid ||
                        pageBlocked
                      }
                      onClick={() => action(() => inspectContacts(true))}
                    >
                      Consultar número vinculado para el enlace
                    </button>
                    {whatsapp ? (
                      <>
                        <p>
                          {page?.name}: https://wa.me/{whatsapp}
                        </p>
                        <label className="social-check">
                          <input
                            type="checkbox"
                            checked={linkConsent}
                            onChange={(e) => {
                              setLinkConsent(e.target.checked);
                              edit();
                            }}
                          />
                          Confirmo añadir este enlace al texto. No crea un botón
                          nativo.
                        </label>
                      </>
                    ) : (
                      <small>
                        {linkContact?.verifiedLink &&
                        linkContact.authorizationId === authorization &&
                        linkContact.revision === auth?.revision
                          ? linkContact.message
                          : "Primero consulta el número vinculado. Si Meta no lo devuelve de forma inequívoca, esta alternativa no se habilita."}
                      </small>
                    )}
                  </>
                )}
              </section>
              <PublicationFacebookHandoff
                pages={selectedPages
                  .filter(Boolean)
                  .map((p: any) => ({ id: p.id, name: p.name }))}
                posts={
                  mode === "CAROUSEL"
                    ? selectedResources.length
                      ? [
                          {
                            id: "album",
                            caption: preparedCaption(caption),
                            resources: selectedResources,
                          },
                        ]
                      : []
                    : selectedResources.map((r) => ({
                        id: r.id,
                        caption: preparedCaption(
                          effectiveIndividual
                            ? (individualCaptions[r.id] ?? "")
                            : caption,
                        ),
                        resources: [r],
                      }))
                }
              />
              <label className="social-check">
                <input
                  type="checkbox"
                  disabled={!instagram || !targets?.canDisableInstagramComments}
                  checked={comments}
                  onChange={(e) => setComments(e.target.checked)}
                />
                Desactivar comentarios en Instagram después de publicar
              </label>
              <small>
                Requiere instagram_manage_comments. Si Meta no lo confirma,
                figurará «Publicada · revisar». En Facebook no se ofrece este
                control.
              </small>
            </fieldset>
            <fieldset disabled={busy || uncertain} onChange={edit}>
              <legend>3 · Elige cuándo publicar</legend>
              <p>
                Zona horaria: <strong>{timezone}</strong>. Hasta 30 días; el
                procesamiento de Meta puede retrasar la publicación.
              </p>
              <div
                className="social-segments"
                aria-label="Aplicar horario a todos"
              >
                {(
                  [
                    ["NOW", "Ahora"],
                    ["DELAY", "Dentro de unas horas"],
                    ["AT", "Fecha y hora"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    type="button"
                    key={value}
                    aria-pressed={
                      !!groups.length &&
                      groups.every((r) => timing(r.id).mode === value)
                    }
                    onClick={() =>
                      groups.forEach((r) => updateTiming(r.id, { mode: value }))
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="social-calendar">
                {groups.map((r) => {
                  const t = timing(r.id);
                  return (
                    <div className="social-timing-card" key={r.id}>
                      <strong>
                        {mode === "CAROUSEL" ? "Álbum / carrusel" : r.name}
                      </strong>
                      <label>
                        Cuándo publicar
                        <select
                          value={t.mode}
                          onChange={(e) =>
                            updateTiming(r.id, {
                              mode: e.target.value as Timing["mode"],
                            })
                          }
                        >
                          <option value="NOW">Ahora · lo antes posible</option>
                          <option value="DELAY">Dentro de unas horas</option>
                          <option value="AT">Fecha y hora</option>
                        </select>
                      </label>
                      {t.mode === "NOW" && (
                        <small>
                          Se enviará al terminar la preparación, según la
                          disponibilidad de Meta.
                        </small>
                      )}
                      {t.mode === "DELAY" && (
                        <label>
                          Horas desde el envío
                          <input
                            type="number"
                            min="0.02"
                            max="720"
                            step="any"
                            value={t.hours}
                            onChange={(e) =>
                              updateTiming(r.id, { hours: e.target.value })
                            }
                          />
                        </label>
                      )}
                      {t.mode === "AT" && (
                        <label>
                          Fecha y hora local
                          <input
                            type="datetime-local"
                            value={t.at}
                            onChange={(e) =>
                              updateTiming(r.id, { at: e.target.value })
                            }
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
              <label className="social-check">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                Confirmo la página, los recursos, los mensajes y los horarios.
                Conservar una copia de estos recursos hasta 48 horas después de
                la última fecha programada.
              </label>
              <small>
                Las imágenes se adaptan con márgenes cuando hace falta; los
                originales se conservan. Crear una campaña pagada no programa
                estas publicaciones.
              </small>
            </fieldset>
            {uncertain && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  action(async () => {
                    const r = await request(
                      `social-publications/requests/${requestId.current}`,
                    );
                    if (r.status === "READY") {
                      setUncertain(false);
                      setConsent(false);
                      setNotice(
                        "Programación confirmada. Consulta el historial.",
                      );
                      requestId.current = crypto.randomUUID();
                      await refresh();
                    } else if (r.status === "FAILED") {
                      setUncertain(false);
                      requestId.current = crypto.randomUUID();
                      setNotice(
                        "La preparación falló sin programar publicaciones. Puedes corregir y volver a revisar.",
                      );
                    } else
                      setNotice(
                        "La solicitud sigue preparándose; vuelve a comprobar en unos instantes.",
                      );
                  })
                }
              >
                Comprobar solicitud guardada
              </button>
            )}
            <div className="social-row">
              <button
                type="button"
                className="social-primary"
                data-busy={sending}
                disabled={
                  busy ||
                  pageBlocked ||
                  !selectedResources.length ||
                  selectedResources.length > 30 ||
                  !allPagesAvailable ||
                  count *
                    selectedPageIds.length *
                    ((facebook ? 1 : 0) + (instagram ? 1 : 0)) >
                    300 ||
                  !consent ||
                  (contactMode === "NATIVE" && !nativeSupported) ||
                  (contactMode === "LINK" &&
                    (!whatsapp ||
                      !linkConsent ||
                      selectedPageIds.length !== 1)) ||
                  uncertain
                }
                onClick={schedule}
              >
                {sending
                  ? "Preparando envío…"
                  : busy
                    ? "Procesando…"
                    : submitLabel}
              </button>
              {contactMode === "NATIVE" && nativeSupported && (
                <p className="social-notice" role="status">
                  Solicitud de WhatsApp nativo para {selectedPageIds.length}{" "}
                  páginas de Facebook ·{" "}
                  {mode === "CAROUSEL"
                    ? "álbum / galería"
                    : "una publicación por imagen"}
                  . La aparición del botón no está garantizada; revisa el
                  resultado de Meta.
                </p>
              )}
              <small role="status">
                {sending
                  ? "Preparando recursos y guardando el envío. Mantén esta ventana abierta."
                  : `${count * selectedPageIds.length * ((facebook ? 1 : 0) + (instagram ? 1 : 0))} publicaciones · ${selectedPageIds.length} páginas · ${immediate} recursos inmediatos y ${count - immediate} programados`}
              </small>
            </div>
            <section className="social-history">
              <div className="social-row">
                <h3>Historial y próximas publicaciones</h3>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => action(() => refresh())}
                >
                  Actualizar historial
                </button>
              </div>
              <small>
                Solo consulta este historial; no vuelve a cargar páginas ni
                anuncios de Meta.
              </small>
              <p role="status" aria-live="polite">
                {historyError
                  ? `No se pudo actualizar: ${historyError}`
                  : publicationHistoryDelay(history) !== null
                    ? "El estado se actualiza automáticamente. Al confirmarse aparecerá el enlace a la publicación."
                    : "Historial actualizado · últimas 300 publicaciones creadas."}
              </p>
              {!history.length && (
                <p>Aún no hay publicaciones programadas en esta carpeta.</p>
              )}
              {history.map((p) => (
                <article
                  key={p.id}
                  data-status={p.status}
                  data-tone={publicationHistoryState(p).tone}
                >
                  <div>
                    <strong>
                      {p.platform === "FACEBOOK" ? "Facebook" : "Instagram"} ·{" "}
                      {p.pageName ?? p.pageId} ·{" "}
                      {publicationHistoryState(p).confirmed ? "✓ " : ""}
                      {publicationHistoryState(p).label}
                    </strong>
                    <time dateTime={p.scheduledAt}>
                      {new Date(p.scheduledAt).toLocaleString()}
                    </time>
                    <p>{p.caption.slice(0, 130) || "Sin texto"}</p>
                    {p.whatsappRequested && (
                      <small
                        className="social-contact-status"
                        data-confirmed={p.whatsappStatus === "CONFIRMED"}
                      >
                        {p.whatsappStatus === "CONFIRMED"
                          ? "✓ Botón de WhatsApp confirmado"
                          : ["PUBLISHED", "PUBLISHED_WARNING"].includes(
                                p.status,
                              )
                            ? "Botón de WhatsApp sin confirmar · revisa la publicación"
                            : "Botón de WhatsApp solicitado"}
                      </small>
                    )}
                    {p.platform === "FACEBOOK" && !p.whatsappRequested && (
                      <small>WhatsApp no estaba activado en este envío.</small>
                    )}
                    {p.whatsappLinkedNumber && (
                      <small>
                        WhatsApp usado para este envío: +
                        {p.whatsappLinkedNumber}
                      </small>
                    )}
                    {p.error && <small>{p.error}</small>}
                    {p.whatsappRequested && p.whatsappRequest && (
                      <details>
                        <summary>Diagnóstico de WhatsApp</summary>
                        <small>
                          Aplicación: {p.whatsappRequest.applicationId} · API{" "}
                          {p.whatsappRequest.apiVersion} · Solicitud:{" "}
                          {p.whatsappRequest.format}
                        </small>
                        {p.whatsappDiagnostic && (
                          <small>
                            Respuesta de Meta: {p.whatsappDiagnostic.result} ·
                            Tipo:{" "}
                            {p.whatsappDiagnostic.observedType ?? "no devuelto"}{" "}
                            · Destino:{" "}
                            {p.whatsappDiagnostic.destination ?? "no devuelto"}
                            {p.whatsappDiagnostic.number
                              ? ` · Número: +${p.whatsappDiagnostic.number}`
                              : ""}
                            {p.whatsappDiagnostic.graphCode
                              ? ` · Código: ${p.whatsappDiagnostic.graphCode}`
                              : ""}
                          </small>
                        )}
                        {p.whatsappDiagnostic?.pageContact && (
                          <small>
                            Contacto configurado en la página:{" "}
                            {p.whatsappDiagnostic.pageContact.state}
                            {p.whatsappDiagnostic.pageContact.number
                              ? ` · +${p.whatsappDiagnostic.pageContact.number}`
                              : ""}{" "}
                            · Origen:{" "}
                            {p.whatsappDiagnostic.pageContact.source ??
                              "no devuelto"}
                            {p.whatsappDiagnostic.pageContact.codes?.length
                              ? ` · Códigos: ${p.whatsappDiagnostic.pageContact.codes.join(", ")}`
                              : ""}
                            . Esta lectura no añade el botón al post.
                          </small>
                        )}
                        {p.whatsappDiagnostic?.scopes && (
                          <small>
                            Permisos concedidos:{" "}
                            {p.whatsappDiagnostic.scopes.join(", ")}
                          </small>
                        )}
                      </details>
                    )}
                  </div>
                  <div>
                    {p.platform === "FACEBOOK" &&
                      p.canCheckWhatsapp !== false &&
                      p.whatsappRequested &&
                      ["PUBLISHED", "PUBLISHED_WARNING"].includes(p.status) && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            action(async () => {
                              await request(
                                `social-publications/${p.id}/check-whatsapp`,
                                "POST",
                                {},
                              );
                              setNotice(
                                "Comprobación terminada. No se ha reenviado la publicación.",
                              );
                              await refresh();
                            })
                          }
                        >
                          Comprobar WhatsApp sin reenviar
                        </button>
                      )}
                    {p.permalink && (
                      <a
                        href={p.permalink}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {publicationHistoryState(p).confirmed
                          ? "Ver publicación ↗"
                          : "Revisar en Meta ↗"}
                      </a>
                    )}
                    {["SCHEDULED", "FAILED"].includes(p.status) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          action(async () => {
                            if (
                              !confirm(
                                p.status === "SCHEDULED"
                                  ? "¿Cancelar esta publicación programada?"
                                  : "¿Reintentar esta publicación? Comprueba antes que no se haya publicado en Meta.",
                              )
                            )
                              return;
                            await request(
                              `social-publications/${p.id}`,
                              "PATCH",
                              {
                                revision: p.revision,
                                action:
                                  p.status === "SCHEDULED" ? "cancel" : "retry",
                              },
                            );
                            await refresh();
                          })
                        }
                      >
                        {p.status === "SCHEDULED" ? "Cancelar" : "Reintentar"}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
