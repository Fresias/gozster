"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Check, Search } from "./icons";

export interface ComboboxOption {
  value: string;
  label: string;
  /** Texto secundario, a la derecha. */
  secondary?: React.ReactNode;
  /** Palabras extra por las que también se encuentra la opción. */
  keywords?: string;
  disabled?: boolean;
}

export type ComboboxSize = "sm" | "md" | "lg";

export interface ComboboxProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    "value" | "defaultValue" | "onChange" | "children" | "type"
  > {
  options: ComboboxOption[];
  /** Valor elegido; `null` es «ninguno». */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string | null) => void;
  size?: ComboboxSize;
  invalid?: boolean;
  /** Texto del disparador cuando no hay nada elegido. */
  placeholder?: string;
  searchPlaceholder?: string;
  /** Nombre accesible del campo de búsqueda. */
  searchLabel?: string;
  /** Nombre accesible de la lista. Por defecto, el del disparador o el de la búsqueda. */
  listLabel?: string;
  emptyText?: React.ReactNode;
  /** Agrega el ítem «ninguno» al principio de la lista. */
  allowNone?: boolean;
  noneLabel?: string;
  /** Si se pasa, emite un `<input type="hidden">` con el valor para formularios nativos. */
  name?: string;
  /** Estado abierto controlado (K35): quien usa el selector guarda el estado. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Reemplaza el `data-testid` derivado del panel (`<base>-panel`). */
  panelTestId?: string;
  /** Reemplaza el `data-testid` derivado del campo de búsqueda (`<base>-buscar`). */
  searchTestId?: string;
  /**
   * Va al disparador. El resto emite `<base>-panel`, `<base>-buscar`, `<base>-lista`, `<base>-vacio`
   * y una por opción: `<base>-<valor>` (`<base>-ninguno` para «ninguno»).
   */
  "data-testid"?: string;
}

interface VisibleOption extends ComboboxOption {
  none?: boolean;
}

const sizeClasses: Record<ComboboxSize, string> = {
  sm: "s-select--sm",
  md: "",
  lg: "s-select--lg",
};

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

function firstEnabled(list: VisibleOption[], preferred = -1): number {
  if (preferred >= 0 && list[preferred] && !list[preferred]?.disabled) return preferred;
  return list.findIndex((option) => !option.disabled);
}

/**
 * K35 · Selector con búsqueda. Disparador con aspecto de `Select`, panel anclado (sin portal) con el
 * campo de búsqueda fijo arriba y la lista debajo. El campo es el `combobox`; la lista, el `listbox`.
 * El panel queda montado al cerrar.
 */
export const Combobox = React.forwardRef<HTMLButtonElement, ComboboxProps>(
  (
    {
      options,
      value,
      defaultValue = null,
      onValueChange,
      size = "md",
      invalid = false,
      placeholder = "Elegir…",
      searchPlaceholder = "Buscar…",
      searchLabel = "Buscar",
      listLabel,
      emptyText = "Sin resultados",
      allowNone = false,
      noneLabel = "Ninguno",
      name,
      open: controlledOpen,
      defaultOpen = false,
      onOpenChange,
      panelTestId,
      searchTestId,
      className,
      disabled,
      onClick,
      onKeyDown,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      "aria-describedby": ariaDescribedBy,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const uid = React.useId();
    const listId = `${uid}-lista`;
    const valueId = `${uid}-valor`;

    const rootRef = React.useRef<HTMLDivElement>(null);
    const triggerRef = React.useRef<HTMLButtonElement | null>(null);
    const inputRef = React.useRef<HTMLInputElement>(null);
    const listRef = React.useRef<HTMLUListElement>(null);

    const [inner, setInner] = React.useState<string | null>(defaultValue);
    const selectedValue = value !== undefined ? value : inner;
    const selected = options.find((option) => option.value === selectedValue) ?? null;

    const [innerOpen, setInnerOpen] = React.useState(defaultOpen);
    const open = controlledOpen !== undefined ? controlledOpen : innerOpen;
    const setOpen = (next: boolean) => {
      if (controlledOpen === undefined) setInnerOpen(next);
    };
    const [query, setQuery] = React.useState("");

    const visible = React.useMemo<VisibleOption[]>(() => {
      const needle = fold(query.trim());
      const matches = needle
        ? options.filter((option) => fold(`${option.label} ${option.keywords ?? ""}`).includes(needle))
        : options;
      return allowNone && !needle ? [{ value: "", label: noneLabel, none: true }, ...matches] : matches;
    }, [options, query, allowNone, noneLabel]);

    const selectedIndex = visible.findIndex((option) =>
      option.none ? selectedValue === null : option.value === selectedValue,
    );
    const [active, setActive] = React.useState(() => firstEnabled(visible, selectedIndex));
    const activeIndex = active >= 0 && active < visible.length ? active : firstEnabled(visible);
    const optionId = (index: number) => `${uid}-op-${index}`;

    const changeOpen = (next: boolean, refocus = false) => {
      if (next !== open) {
        setOpen(next);
        onOpenChange?.(next);
      }
      if (next) {
        setQuery("");
        const all: VisibleOption[] = allowNone
          ? [{ value: "", label: noneLabel, none: true }, ...options]
          : options;
        setActive(
          firstEnabled(
            all,
            all.findIndex((option) =>
              option.none ? selectedValue === null : option.value === selectedValue,
            ),
          ),
        );
      } else if (refocus) {
        triggerRef.current?.focus();
      }
    };

    const choose = (option: VisibleOption) => {
      if (option.disabled) return;
      const next = option.none ? null : option.value;
      if (value === undefined) setInner(next);
      onValueChange?.(next);
      changeOpen(false, true);
    };

    const move = (delta: 1 | -1) => {
      if (visible.length === 0) return;
      let index = activeIndex;
      for (let tries = 0; tries < visible.length; tries += 1) {
        index = (index + delta + visible.length) % visible.length;
        if (!visible[index]?.disabled) {
          setActive(index);
          return;
        }
      }
    };

    React.useEffect(() => {
      if (open) inputRef.current?.focus();
    }, [open]);

    React.useEffect(() => {
      if (!open) return;
      listRef.current?.querySelector('[data-activo="true"]')?.scrollIntoView({ block: "nearest" });
    }, [open, activeIndex]);

    const setTriggerRef = (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    };

    // Con nombre propio, el valor elegido se suma como descripción para que también se lea
    const named = ariaLabel !== undefined || ariaLabelledBy !== undefined;
    const describedBy = [ariaDescribedBy, named ? valueId : undefined].filter(Boolean).join(" ");

    return (
      <div
        ref={rootRef}
        className={cn("s-combo", className)}
        data-abierto={open ? "true" : undefined}
        onBlur={(event) => {
          if (open && !rootRef.current?.contains(event.relatedTarget)) changeOpen(false);
        }}
      >
        <button
          ref={setTriggerRef}
          type="button"
          className={cn("s-select", sizeClasses[size])}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={describedBy || undefined}
          aria-invalid={invalid ? "true" : undefined}
          data-vacio={selected ? undefined : "true"}
          data-testid={dataTestId}
          disabled={disabled}
          onMouseDown={(event) => {
            // Abierto, el foco está en la búsqueda: que el clic no lo saque antes de cerrar
            if (open) event.preventDefault();
          }}
          onClick={(event) => {
            onClick?.(event);
            if (!event.defaultPrevented) changeOpen(!open, true);
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (event.defaultPrevented) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              changeOpen(true);
            }
          }}
          {...props}
        >
          <span id={valueId}>{selected ? selected.label : placeholder}</span>
        </button>
        {name !== undefined && <input type="hidden" name={name} value={selectedValue ?? ""} />}

        <div
          className="s-menu s-combo__panel"
          hidden={!open}
          data-testid={panelTestId ?? (dataTestId ? `${dataTestId}-panel` : undefined)}
          onMouseDown={(event) => {
            // Clic en la lista o en su barra de desplazamiento: el foco se queda en la búsqueda
            if (event.target !== inputRef.current) event.preventDefault();
          }}
        >
          <div className="s-input-grupo">
            <Search className="s-ic s-ic-16" />
            <input
              ref={inputRef}
              type="text"
              className="s-input"
              role="combobox"
              aria-label={searchLabel}
              aria-expanded={open}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={open && activeIndex >= 0 ? optionId(activeIndex) : undefined}
              autoComplete="off"
              spellCheck={false}
              placeholder={searchPlaceholder}
              value={query}
              data-testid={searchTestId ?? (dataTestId ? `${dataTestId}-buscar` : undefined)}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(-1);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  move(event.key === "ArrowDown" ? 1 : -1);
                } else if (event.key === "Home" || event.key === "End") {
                  event.preventDefault();
                  const order = visible.map((_, index) => index);
                  if (event.key === "End") order.reverse();
                  setActive(order.find((index) => !visible[index]?.disabled) ?? -1);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const option = visible[activeIndex];
                  if (option) choose(option);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  changeOpen(false, true);
                } else if (event.key === "Tab") {
                  changeOpen(false);
                }
              }}
            />
          </div>
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            className="s-combo__lista"
            aria-label={listLabel ?? ariaLabel ?? searchLabel}
            data-testid={dataTestId ? `${dataTestId}-lista` : undefined}
          >
            {visible.map((option, index) => {
              const isSelected = index === selectedIndex;
              return (
                <li
                  key={option.none ? "ninguno" : `op:${option.value}`}
                  id={optionId(index)}
                  role="option"
                  className="s-menu__item"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled ? "true" : undefined}
                  data-activo={index === activeIndex ? "true" : undefined}
                  data-testid={
                    dataTestId ? `${dataTestId}-${option.none ? "ninguno" : option.value}` : undefined
                  }
                  onMouseMove={() => {
                    if (!option.disabled && index !== activeIndex) setActive(index);
                  }}
                  onClick={() => choose(option)}
                >
                  <span className="s-fila__txt">{option.label}</span>
                  {option.secondary != null && <span className="s-fila__meta">{option.secondary}</span>}
                  {isSelected && <Check className="s-ic s-ic-16" />}
                </li>
              );
            })}
          </ul>
          <div role="status">
            {visible.length === 0 && (
              <div className="s-combo__vacio" data-testid={dataTestId ? `${dataTestId}-vacio` : undefined}>
                {emptyText}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);

Combobox.displayName = "Combobox";
