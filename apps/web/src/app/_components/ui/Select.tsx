"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * The designed replacement for the native select: a button that opens a listbox.
 * Keyboard: Enter/Space/ArrowDown/ArrowUp open; arrows, Home, End and type-ahead move;
 * Enter/Space choose; Esc or Tab close. Focus stays on the listbox while it is open.
 */
export function Select({
  value, onChange, options, label, placeholder = "Choose…", id, invalid, describedBy, className = "", align = "start",
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Accessible name when there is no visible <label htmlFor>. */
  label?: string;
  placeholder?: string;
  id?: string;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
  align?: "start" | "end";
}) {
  const auto = useId();
  const baseId = id ?? `sel-${auto}`;
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [active, setActive] = useState(0);
  const [side, setSide] = useState<"bottom" | "top">("bottom");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = options[selectedIndex];

  const openMenu = useCallback((at?: number) => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setSide(window.innerHeight - rect.bottom < 240 && rect.top > 260 ? "top" : "bottom");
    setActive(at ?? Math.max(selectedIndex, 0));
    setClosing(false);
    setOpen(true);
  }, [selectedIndex]);

  const closeMenu = useCallback((refocus = true) => {
    setClosing(true);
    if (refocus) triggerRef.current?.focus();
    window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 110);
  }, []);

  const choose = useCallback((i: number) => {
    const opt = options[i];
    if (opt) onChange(opt.value);
    closeMenu();
  }, [closeMenu, onChange, options]);

  useLayoutEffect(() => {
    if (open && !closing) listRef.current?.focus({ preventScroll: true });
  }, [open, closing]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${baseId}-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, baseId, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) closeMenu(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [closeMenu, open]);

  function typeAhead(key: string): number {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at > 600 ? key : t.text + key;
    t.at = now;
    const q = t.text.toLowerCase();
    const from = t.text.length === 1 ? active + 1 : active;
    for (let n = 0; n < options.length; n++) {
      const i = (from + n) % options.length;
      if (options[i].label.toLowerCase().startsWith(q)) return i;
    }
    return -1;
  }

  function onTriggerKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu();
    } else if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const i = typeAhead(e.key);
      if (i >= 0) onChange(options[i].value);
    }
  }

  function onListKey(e: React.KeyboardEvent) {
    const last = options.length - 1;
    switch (e.key) {
      case "ArrowDown": e.preventDefault(); setActive((i) => Math.min(last, i + 1)); break;
      case "ArrowUp": e.preventDefault(); setActive((i) => Math.max(0, i - 1)); break;
      case "Home": case "PageUp": e.preventDefault(); setActive(0); break;
      case "End": case "PageDown": e.preventDefault(); setActive(last); break;
      case "Enter": case " ": e.preventDefault(); choose(active); break;
      case "Escape": e.preventDefault(); e.stopPropagation(); closeMenu(); break;
      case "Tab": closeMenu(); break;
      default:
        if (e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const i = typeAhead(e.key);
          if (i >= 0) setActive(i);
        }
    }
  }

  return (
    <div className={`select ${className}`} ref={rootRef}>
      <button
        ref={triggerRef}
        id={baseId}
        type="button"
        className="select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        aria-controls={`${baseId}-list`}
        aria-label={label ? `${label}: ${selected?.label ?? placeholder}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        data-placeholder={!selected}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onTriggerKey}
      >
        <span className="select-value">{selected?.label ?? placeholder}</span>
        <Icon name="chevron-down" />
      </button>
      {open && (
        <ul
          ref={listRef}
          id={`${baseId}-list`}
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${baseId}-opt-${active}`}
          className="menu"
          data-side={side}
          data-align={align}
          data-closing={closing}
          onKeyDown={onListKey}
        >
          {options.map((o, i) => (
            <li
              key={o.value}
              id={`${baseId}-opt-${i}`}
              role="option"
              aria-selected={o.value === value}
              data-active={i === active}
              className="menu-item"
              onPointerMove={() => setActive(i)}
              onClick={() => choose(i)}
            >
              <span>{o.label}</span>
              <Icon name="check" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
