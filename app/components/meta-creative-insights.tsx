"use client";
import { useEffect, useRef, useState } from "react";
import { readJsonResponse } from "../../lib/http-response";
import { creativeFields, creativeFieldLabels, diversityPresentation, hasCreativeValue,
  type CreativeAccountObservation, type CreativeResult, type CreativeValue } from "../../lib/meta-ads/creative-insights-data";
type ObjectRow = { id: string; accountId: string; level: string; adsetId?: string | null };
/** One independent queue for the visible page; never tied to financial/status polling. */
export function useMetaCreativeInsights(objects: ObjectRow[], enabled: boolean, userId: string) {
  const scope = enabled ? JSON.stringify(objects.filter(o => o.level === "campaign" || o.level === "ad" || o.level === "adset")
    .map(o => [o.accountId, o.id, o.level === "adset" ? o.id : o.adsetId ?? ""]).sort((a, b) => a.join(":").localeCompare(b.join(":")))) : "[]";
  const stamp = userId + ":" + scope;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ scope: string; rows: Record<string, CreativeResult> }>({ scope: "", rows: {} });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let live = true;
    const entries: string[][] = JSON.parse(scope);
    setState({ scope: stamp, rows: {} });
    setBusy(entries.length > 0);
    // Coalesce navigation changes; sequential bounded batches share the provider quota.
    const timer = setTimeout(() => { void (async () => {
      const groups = new Map<string, string[]>();
      const representative = new Map<string, string>();
      const related = new Map<string, string[]>();
      for (const [account, id, adset] of entries) {
        const key = account + ":" + (adset || id);
        const first = representative.get(key);
        if (first) related.get(first)!.push(id);
        else {
          representative.set(key, id); related.set(id, [id]);
          groups.set(account, [...(groups.get(account) ?? []), id]);
        }
      }
      for (const [accountId, ids] of groups) {
        let accountObservation: CreativeAccountObservation | undefined;
        for (let offset = 0; offset < ids.length && live; offset += 25) {
          const objectIds = ids.slice(offset, offset + 25);
          let results: CreativeResult[];
          try {
            const response = await fetch("/api/meta-ads/creative-insights", {
              method: "POST", credentials: "same-origin", cache: "no-store",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ accountId, objectIds, includeAccount: offset === 0 }), signal: controller.signal,
            });
            const data = await readJsonResponse<{ items: CreativeResult[]; accountObservation?: CreativeAccountObservation }>(response, "No se pudo consultar creatividad en Meta.", "POST");
            if (!Array.isArray(data.items) || data.items.length !== objectIds.length || objectIds.some(id => !data.items.some(row => row.objectId === id)))
              throw new Error("Meta no devolvió una respuesta creativa completa. Vuelve a consultar.");
            accountObservation ??= data.accountObservation;
            results = data.items.map(row => ({ ...row, accountObservation }));
          } catch (e) {
            if (!live) return;
            results = objectIds.map(objectId => ({ objectId, adsetId: null, observation: null,
              error: e instanceof Error ? e.message : "No se pudo consultar Meta." }));
          }
          if (live) setState(old => ({ scope: stamp, rows: { ...(old.scope === stamp ? old.rows : {}), ...Object.fromEntries(results.flatMap(row => (related.get(row.objectId) ?? [row.objectId]).map(id => [id, { ...row, objectId: id }]))) } }));
        }
      }
    })().finally(() => { if (live) setBusy(false); }); }, 250);
    return () => { live = false; clearTimeout(timer); controller.abort(); };
  }, [scope, userId, revision]);
  return { rows: state.scope === stamp ? state.rows : {}, busy, refresh: () => setRevision(v => v + 1) };
}
function MetaValue({ value }: { value: CreativeValue }) {
  if (value === null) return <span className="muted">Sin dato</span>;
  if (typeof value !== "object") return <span>{String(value)}</span>;
  if (Array.isArray(value)) return <ul className="meta-creative-values">{value.map((v, i) => <li key={i}><MetaValue value={v}/></li>)}</ul>;
  return <dl className="meta-creative-values">{Object.entries(value).map(([key, v]) => <div key={key}><dt>{key.replaceAll("_", " ")}</dt><dd><MetaValue value={v}/></dd></div>)}</dl>;
}
export function MetaCreativeInsights({ result, name, parent, refresh, busy }: {
  result?: CreativeResult; name: string; parent: boolean; refresh: () => void; busy: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const observation = result?.observation;
  const diversity = diversityPresentation(observation?.values.creative_diversity_label);
  const account = result?.accountObservation;
  const accountFields = ["creative_fatigue_summary", "creative_fatigued_ads"] as const;
  const count = (hasCreativeValue(observation?.values.creative_diversity_data) || result?.children?.some(child => hasCreativeValue(child.values.creative_diversity_data)) ? 1 : 0) + accountFields.filter(field => hasCreativeValue(account?.values[field])).length;
  const campaign = result?.children !== undefined;
  const low = result?.children?.filter(child => diversityPresentation(child.values.creative_diversity_label).tone === "low").length ?? 0;
  const waiting = !result;
  const hasAny = creativeFields.some(field => hasCreativeValue(observation?.values[field]));
  const waitUntil = result?.retryAt ? new Date(result.retryAt) : null;
  useEffect(() => () => { dialog.current?.close(); }, []);
  return <>
    <button type="button" className="meta-creative-compact" onClick={() => { setOpen(true); dialog.current?.showModal(); }}
      aria-label={`Ver creatividad de ${name}`} title={campaign ? "Resumen de los conjuntos de esta campaña" : parent ? "Diversidad e insights del conjunto de este anuncio" : "Diversidad e insights informados por Meta"}>
      <span className={`meta-creative-badge is-${result?.error ? "error" : campaign && low ? "low" : diversity.tone}`}>
        <span aria-hidden="true">●</span> {waiting ? "Consultando…" : result.error ? "Revisar" : campaign ? `${result.children!.length} conj.${low ? ` · ${low} baja` : ""}` : diversity.text}
      </span>
      <span className={`meta-creative-insight ${count ? "has-data" : ""}`}>✦ {count ? `Insights ${count}` : "Insights —"}</span>
    </button>
    <dialog ref={dialog} className="meta-creative-dialog" aria-label={`Creatividad · ${name}`} onClose={() => setOpen(false)} onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <header><div><small>INFORMADO POR META</small><h2>Creatividad</h2></div>
        <button type="button" className="meta-creative-close" aria-label="Cerrar creatividad" onClick={() => dialog.current?.close()}>×</button></header>
      <p className="meta-creative-name">{name}</p>
      <div className="meta-creative-summary"><span className={`meta-creative-badge is-${diversity.tone}`}>{campaign ? `Campaña · ${result?.children?.length ?? 0} conjuntos consultados` : `Diversidad: ${diversity.text}`}</span><span>✦ Creative Insights</span></div>
      {campaign && <>
        <p className="muted">Resumen de sus conjuntos importados. Meta clasifica la diversidad por conjunto, no entrega aquí una nota global de campaña. Actualiza la importación si cambió su estructura.</p>
        {(result.children?.length ?? 0) < (result.totalChildren ?? 0) && <p className="meta-creative-notice">Lectura parcial: {result.children?.length} de {result.totalChildren} conjuntos. Abre la campaña en la vista Conjuntos para consultar los restantes.</p>}
        {open && result.children?.map(child => <section className="meta-creative-section" key={child.adsetId}>
          <h3>{child.name ?? child.adsetId} <span className={`meta-creative-badge is-${diversityPresentation(child.values.creative_diversity_label).tone}`}>{diversityPresentation(child.values.creative_diversity_label).text}</span></h3>
          <p className="muted">Insights: {child.since} – {child.until} · Consulta: {new Date(child.checkedAt).toLocaleString("es-PE")}</p>
          {child.warnings.map((warning, i) => <p className="meta-creative-notice" key={i}>{warning}</p>)}
          {creativeFields.filter(field => field !== "creative_diversity_label" && hasCreativeValue(child.values[field])).map(field => <div key={field}><h3>{creativeFieldLabels[field]}</h3><MetaValue value={child.values[field]!}/></div>)}
        </section>)}
      </>}
      {parent && <p className="muted">Indicadores del conjunto {result?.adsetId ?? "por identificar"}. Meta evalúa la diversidad entre sus anuncios.</p>}
      {observation && <p className="muted">Período de Insights: {observation.since} – {observation.until} · Consulta: {new Date(observation.checkedAt).toLocaleString("es-PE")}</p>}
      {waiting && <p role="status">Consultando los indicadores de Meta…</p>}
      {result?.error && <p className="meta-creative-error" role="alert">{result.error}</p>}
      {observation?.warnings.map((warning, i) => <p className="meta-creative-notice" key={i}>{warning}</p>)}
      {observation && !hasAny && !observation.warnings.length && <p className="meta-creative-notice">Meta no devolvió indicadores creativos para este conjunto. No significa diversidad baja. Comprueba el acceso a la cuenta y la disponibilidad de estos campos.</p>}
      {open && creativeFields.filter(field => hasCreativeValue(observation?.values[field])).map(field => <section className="meta-creative-section" key={field}>
        <h3>{creativeFieldLabels[field]}</h3><MetaValue value={observation!.values[field]!}/>
      </section>)}
      {account && <section className="meta-creative-section"><h3>Fatiga creativa · toda la cuenta</h3>
        <p className="muted">Estos diagnósticos pertenecen a la cuenta publicitaria. No son una calificación individual de este anuncio o conjunto.</p>
        {account.warnings.map((warning, i) => <p className="meta-creative-notice" key={i}>{warning}</p>)}
        {open && accountFields.filter(field => hasCreativeValue(account.values[field])).map(field => <div key={field}><h3>{creativeFieldLabels[field]}</h3><MetaValue value={account.values[field]!}/></div>)}
        {!accountFields.some(field => hasCreativeValue(account.values[field])) && !account.warnings.length && <p className="muted">Meta no devolvió diagnósticos de fatiga para la cuenta en este período.</p>}
      </section>}
      <p className="muted">La diversidad del conjunto puede corresponder a su lectura actual. Diversidad y fatiga son indicadores distintos del rendimiento CAC. Los ejemplos de inspiración de Ads Creative Studio se consultan en Meta.</p>
      <footer><a href="https://www.facebook.com/business/tools/ads-creative-studio" target="_blank" rel="noopener noreferrer">Abrir Ads Creative Studio ↗</a>
        <button type="button" disabled={busy || (!!waitUntil && waitUntil.valueOf() > Date.now())} onClick={refresh}>{busy ? "Consultando…" : "Actualizar desde Meta"}</button></footer>
      {waitUntil && <small className="muted">Meta permite reintentar después de {waitUntil.toLocaleString("es-PE")}.</small>}
    </dialog>
  </>;
}
