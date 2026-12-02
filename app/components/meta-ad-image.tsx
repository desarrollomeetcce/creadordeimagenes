"use client";
import { useEffect, useId, useRef, useState } from "react";
type Props = {
  id: string;
  name: string;
  seenAt: string;
  thumbnailUrl: string | null;
};
export function MetaAdImage(props: Props) {
  return (
    <AdImage
      key={JSON.stringify([props.id, props.seenAt, props.thumbnailUrl])}
      {...props}
    />
  );
}
function AdImage({ id, name, seenAt, thumbnailUrl }: Props) {
  const root = useRef<HTMLDivElement>(null),
    bubble = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const labelId = useId();
  const [visible, setVisible] = useState(false),
    [url, setURL] = useState(""),
    [failed, setFailed] = useState(false),
    [retry, setRetry] = useState(0),
    [open, setOpen] = useState(false),
    [position, setPosition] = useState({ left: 8, top: 8 });
  useEffect(() => {
    if (!root.current) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "100px" },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !thumbnailUrl) return;
    const controller = new AbortController();
    let current = true,
      objectURL = "";
    setFailed(false);
    setURL("");
    void fetch(
      `/api/meta-ads/objects/${id}/thumbnail?v=${encodeURIComponent(seenAt)}&attempt=${retry}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then(async (r) => {
        if (!r.ok || !r.headers.get("content-type")?.startsWith("image/webp"))
          throw Error("Imagen no disponible");
        const file = await r.blob();
        if (!file.size || file.size > 3000000)
          throw Error("Imagen no disponible");
        if (current) {
          objectURL = URL.createObjectURL(file);
          setURL(objectURL);
        }
      })
      .catch(() => {
        if (current) {
          setFailed(true);
          setOpen(false);
        }
      });
    return () => {
      current = false;
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [visible, thumbnailUrl, id, seenAt, retry]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  const enter = () => {
    clearTimeout(timer.current);
    if (url) setOpen(true);
  };
  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 120);
  };
  useEffect(() => {
    if (!open || !bubble.current || !trigger.current) return;
    const box = bubble.current,
      button = trigger.current;
    const place = () => {
      const r = button.getBoundingClientRect(),
        w = Math.min(380, window.innerWidth - 24),
        h = Math.min(500, window.innerHeight - 24);
      setPosition({
        left: Math.max(
          12,
          Math.min(
            r.right + 12 + w <= window.innerWidth
              ? r.right + 12
              : r.left - w - 12,
            window.innerWidth - w - 12,
          ),
        ),
        top: Math.max(12, Math.min(r.top, window.innerHeight - h - 12)),
      });
    };
    place();
    box.showPopover();
    const outside = (e: PointerEvent) => {
      if (
        !root.current?.contains(e.target as Node) &&
        !box.contains(e.target as Node)
      )
        close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    const moved = () => close();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      box.hidePopover();
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", moved, true);
      window.removeEventListener("resize", moved);
    };
  }, [open]);
  const blur = (e: React.FocusEvent) => {
    if (
      !root.current?.contains(e.relatedTarget as Node) &&
      !bubble.current?.contains(e.relatedTarget as Node)
    )
      close();
  };
  return (
    <div ref={root} className="meta-ad-image">
      {url ? (
        <button
          ref={trigger}
          type="button"
          className="meta-ad-image-trigger"
          aria-label={`Ampliar imagen de ${name}`}
          aria-expanded={open}
          aria-describedby={open ? labelId : undefined}
          onPointerEnter={(e) => {
            if (e.pointerType !== "touch") enter();
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== "touch") leave();
          }}
          onFocus={enter}
          onBlur={blur}
          onClick={enter}
        >
          <img
            src={url}
            width={88}
            height={88}
            alt={`Imagen del anuncio ${name}`}
            onError={() => {
              setFailed(true);
              setURL("");
              close();
            }}
          />
          <small>Ampliar</small>
        </button>
      ) : (
        <div
          className="meta-ad-image-placeholder"
          role="status"
          aria-label={`Imagen de ${name}: ${!thumbnailUrl || failed ? "no disponible" : "cargando"}`}
        >
          <svg
            viewBox="0 0 24 24"
            width="25"
            height="25"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="9" cy="9" r="2" />
            <path d="m4 19 5-5 4 3 4-5 4 6" />
          </svg>
          <small>
            {!thumbnailUrl || failed
              ? "Imagen no disponible"
              : "Cargando imagen…"}
          </small>
          {failed && (
            <button type="button" onClick={() => setRetry((v) => v + 1)}>
              Volver a cargar
            </button>
          )}
          {(!thumbnailUrl || failed) && (
            <span>Revisa el catálogo de Meta.</span>
          )}
        </div>
      )}
      {url && (
        <div
          ref={bubble}
          popover="manual"
          className="meta-ad-image-preview"
          style={position}
          aria-label={`Vista ampliada de ${name}`}
          onPointerEnter={enter}
          onPointerLeave={leave}
          onBlur={blur}
        >
          <header>
            <strong id={labelId}>{name}</strong>
            <button
              type="button"
              aria-label="Cerrar imagen ampliada"
              onClick={close}
            >
              ×
            </button>
          </header>
          <img src={url} alt={`Vista ampliada del anuncio ${name}`} />
          <small>La imagen se cierra al retirar el puntero.</small>
        </div>
      )}
    </div>
  );
}
