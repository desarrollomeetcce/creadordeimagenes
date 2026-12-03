"use client";
import { useId, useState, type ReactNode } from "react";
import type { CampaignConfig } from "../../lib/creative-studio/campaign-policy";
import { hasAudienceSegmentation } from "../../lib/creative-studio/open-audience";
export function StudioAudienceTabs({ audiences, existing, disabled, onAdd, render }: {
  audiences: CampaignConfig["audiences"]; existing: boolean; disabled: boolean;
  onAdd: () => void; render: (index: number) => ReactNode;
}) {
  const id = useId(), [chosen, setChosen] = useState(0);
  const active = Math.min(chosen, audiences.length - 1);
  const revealTab = (index: number) => {
    const tab = document.getElementById(`${id}-tab-${index}`);
    const strip = tab?.parentElement;
    if (!tab || !strip) return;
    const bounds = tab.getBoundingClientRect(), viewport = strip.getBoundingClientRect();
    if (bounds.left < viewport.left) strip.scrollLeft += bounds.left - viewport.left;
    else if (bounds.right > viewport.right) strip.scrollLeft += bounds.right - viewport.right;
  };
  return <div className="studio-audience-switcher">
    <div className="studio-audience-navigation">
      <div role="tablist" aria-label="Conjuntos de anuncios" className="studio-audience-tabs" onKeyDown={e => {
        const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
        if (!keys.includes(e.key)) return;
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? audiences.length - 1 : (active + (e.key === "ArrowRight" ? 1 : -1) + audiences.length) % audiences.length;
        setChosen(next);
        e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus({ preventScroll: true });
        revealTab(next);
      }}>
        {audiences.map((audience, index) => <button type="button" role="tab" key={index}
          id={`${id}-tab-${index}`} aria-controls={`${id}-panel-${index}`} aria-selected={index === active}
          tabIndex={index === active ? 0 : -1} data-audience-tab-index={index}
          aria-label={`Editar conjunto ${index + 1}`} title={audience.name}
          onClick={() => setChosen(index)}>
          <span className="studio-audience-tab-number">{index + 1}</span><span className="studio-audience-tab-name">{audience.name || `Conjunto ${index + 1}`}</span>
          <span className="studio-audience-tab-state">{existing ? "Existente" : hasAudienceSegmentation(audience) ? "Segmentado" : "Abierto"}</span>
        </button>)}
      </div>
      {!existing && <button type="button" className="studio-audience-add" disabled={disabled || audiences.length >= 10}
        aria-label="Agregar conjunto de anuncios" title="Agregar otro conjunto con su propio público. Comparte el objetivo de campaña. Máximo 10."
        onClick={() => { setChosen(audiences.length); onAdd(); requestAnimationFrame(() => revealTab(audiences.length)); }}>＋ <span>Conjunto</span></button>}
    </div>
    {audiences.map((_, index) => <div key={index} role="tabpanel" id={`${id}-panel-${index}`} aria-labelledby={`${id}-tab-${index}`} hidden={index !== active} className="studio-audience-panel">{render(index)}</div>)}
  </div>;
}
