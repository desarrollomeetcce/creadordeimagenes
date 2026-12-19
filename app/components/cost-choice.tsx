"use client";
import {
  useId,
  useMemo,
  useState,
  useRef,
  useEffect,
  type KeyboardEvent,
} from "react";
import { costKey } from "../../lib/cost-ledger";
export function CostChoice({
  value,
  options,
  label,
  disabled,
  onChange,
  onKeyDown,
  onManage,
  allowCustom = false,
  limit = 30,
  row,
  col,
}: {
  value: string;
  options: string[];
  label: string;
  disabled?: boolean;
  onChange: (v: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onManage?: () => void;
  allowCustom?: boolean;
  limit?: number;
  row?: string;
  col?: number;
}) {
  const id = useId(),
    [open, setOpen] = useState(false),
    [text, setText] = useState<string | null>(null),
    [active, setActive] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    insidePointer = useRef(false),
    commitRef = useRef(() => {});
  function commit() {
    const exact = options.find((v) => costKey(v) === costKey(text ?? value));
    if (allowCustom && text !== null) {
      const next = exact ?? text.trim();
      if (next !== value) onChange(next);
    } else if (text !== null && exact && exact !== value) onChange(exact);
    else if (text === "" && value) onChange("");
    setText(null);
    setOpen(false);
  }
  commitRef.current = commit;
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!wrapper.current?.contains(e.target as Node)) {
        insidePointer.current = false;
        commitRef.current();
      }
    };
    const release = () => {
      if (insidePointer.current) {
        insidePointer.current = false;
        input.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("pointerup", release);
    document.addEventListener("pointercancel", release);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
    };
  }, []);
  const matches = useMemo(() => {
    const needle = costKey(text ?? ""),
      found: string[] = [];
    for (const option of options) {
      if (costKey(option).includes(needle)) found.push(option);
      if (found.length === limit) break;
    }
    return found;
  }, [options, text, limit]);
  function select(v: string) {
    if (v !== value) onChange(v);
    setText(null);
    setOpen(false);
  }
  return (
    <div
      ref={wrapper}
      className="fc-choice"
      onPointerDownCapture={(e) => {
        if ((e.target as Element).closest(".fc-choice-options"))
          insidePointer.current = true;
      }}
      onBlur={(e) => {
        if (insidePointer.current) {
          e.stopPropagation();
          return;
        }
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit();
      }}
    >
      <input
        ref={input}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={
          open && matches[active] ? id + active : undefined
        }
        value={text ?? value}
        disabled={disabled}
        data-row={row}
        data-col={col}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.altKey && e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive(0);
            return;
          }
          if (open && ["ArrowDown", "ArrowUp"].includes(e.key)) {
            e.preventDefault();
            setActive((a) =>
              Math.max(
                0,
                Math.min(
                  matches.length - 1,
                  a + (e.key === "ArrowDown" ? 1 : -1),
                ),
              ),
            );
            return;
          }
          if (open && e.key === "Enter" && matches[active]) {
            e.preventDefault();
            select(matches[active]);
            return;
          }
          if (e.key === "Escape") {
            setText(null);
            setOpen(false);
            return;
          }
          onKeyDown?.(e);
        }}
      />
      <button
        type="button"
        className="fc-choice-toggle"
        aria-label={`Opciones de ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        disabled={disabled}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          input.current?.focus({ preventScroll: true });
          setActive(0);
          setOpen((value) => !value);
        }}
      >
        <span aria-hidden="true">▾</span>
      </button>
      {open && !disabled && (
        <div id={id} role="listbox" className="fc-choice-options">
          {matches.map((v, i) => (
            <button
              type="button"
              role="option"
              aria-selected={i === active}
              id={id + i}
              key={v}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(v)}
            >
              {v}
            </button>
          ))}
          {onManage && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setOpen(false);
                onManage();
              }}
            >
              ＋ Añadir al catálogo
            </button>
          )}
          {!matches.length && (
            <span>Sin coincidencias · añádelo al catálogo</span>
          )}
        </div>
      )}
    </div>
  );
}
