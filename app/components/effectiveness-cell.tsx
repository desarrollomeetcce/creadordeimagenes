"use client";
import { useEffect, useId, useRef, useState } from "react";
/** Commits on Enter/Tab/blur, keeps failed drafts, and freezes the edit's revision. */
export function EffectivenessCell({
  value,
  label,
  onSave,
  onError,
  type = "text",
  list,
  onPaste,
  step,
  hint,
  locked = false,
  allowNA = false,
  manual = false,
  placeholder,
  onOpen,
  inlineError = false,
}: {
  value: string;
  label: string;
  onSave: (value: string) => Promise<void>;
  onError?: (message: string) => void;
  type?: "text" | "number";
  list?: string;
  onPaste?: (text: string) => boolean;
  step?: string;
  hint?: string;
  locked?: boolean;
  allowNA?: boolean;
  manual?: boolean;
  placeholder?: string;
  onOpen?: () => void;
  inlineError?: boolean;
}) {
  const [draft, setDraft] = useState(value),
    [state, setState] = useState<"idle" | "saving" | "error">("idle"),
    [error, setError] = useState("");
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null),
    focused = useRef(false),
    dirty = useRef(false),
    pending = useRef(false),
    saved = useRef(value),
    action = useRef(onSave),
    escape = useRef(false);
  useEffect(() => {
    if (!focused.current && !dirty.current && !pending.current) {
      setDraft(value);
      saved.current = value;
      action.current = onSave;
    }
  }, [value, onSave]);
  const reportError = (message: string) => {
    setState("error");
    setError(message);
    onError?.(message);
  };
  const commit = async () => {
    if (escape.current) {
      escape.current = false;
      return;
    }
    if (!dirty.current || pending.current) return;
    if (!input.current?.checkValidity()) {
      reportError(`${label}: revisa el valor.`);
      return;
    }
    pending.current = true;
    setState("saving");
    try {
      await action.current(draft.trim());
      dirty.current = false;
      saved.current = draft.trim();
      setState("idle");
    } catch (e) {
      reportError(e instanceof Error ? e.message : "No se pudo guardar la celda.");
    } finally {
      pending.current = false;
    }
  };
  const showError = inlineError && state === "error";
  const field = (
    <input
      ref={input}
      className="sheet-cell"
      data-state={state}
      data-manual={manual || undefined}
      data-openable={!!onOpen || undefined}
      aria-haspopup={onOpen ? "dialog" : undefined}
      onClick={onOpen}
      onDoubleClick={onOpen}
      placeholder={placeholder}
      aria-label={label}
      aria-invalid={state === "error" || undefined}
      aria-describedby={showError ? errorId : undefined}
      title={
        hint ??
        (state === "saving"
          ? "Guardando…"
          : state === "error"
            ? "No guardado. Corrige el valor o pulsa Escape para descartar."
            : value || "Escribe y pulsa Enter o Tab")
      }
      type={allowNA ? "text" : type}
      inputMode={allowNA ? "decimal" : undefined}
      list={list}
      min={type === "number" ? 0 : undefined}
      step={step}
      value={draft}
      readOnly={locked || !!onOpen || state === "saving"}
      onFocus={() => {
        focused.current = true;
        if (!dirty.current) {
          saved.current = value;
          action.current = onSave;
        }
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        dirty.current = e.target.value !== saved.current;
        if (inlineError && state === "error") setState("idle");
      }}
      onBlur={() => {
        focused.current = false;
        void commit();
      }}
      onKeyDown={(e) => {
        if (onOpen && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          escape.current = true;
          dirty.current = false;
          setDraft(value);
          saved.current = value;
          setState("idle");
          input.current?.blur();
        } else if (e.key === "Enter") {
          e.preventDefault();
          input.current?.blur();
        }
      }}
      onPaste={(e) => {
        if (onPaste?.(e.clipboardData.getData("text"))) e.preventDefault();
      }}
    />
  );
  return inlineError ? (
    <div className="inventory-name-edit">
      {field}
      {showError && <small id={errorId} role="alert">{error}</small>}
    </div>
  ) : field;
}
