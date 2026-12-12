"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Minus, Plus } from "./icons";

export type NumberFieldAlign = "center" | "end";

export interface NumberFieldProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "size" | "children" | "step" | "min" | "max"
  > {
  /** Sufijo de unidad dentro del borde («s», «kg»). */
  unit?: React.ReactNode;
  /** `end`: cifra a la derecha, para columnas de carga. */
  align?: NumberFieldAlign;
  /** Botones de menos y más a los lados, para dedo. */
  steppers?: boolean;
  /** Salto de los botones y de las flechas del teclado. */
  step?: number;
  min?: number;
  max?: number;
  invalid?: boolean;
  /** Separador decimal que escriben los botones en un campo de texto. */
  decimalSeparator?: "," | ".";
  decrementLabel?: string;
  incrementLabel?: string;
  /** Si se pasa, los botones y las flechas solo avisan: quien usa el campo decide el valor nuevo. */
  onStep?: (direction: -1 | 1) => void;
  /**
   * Reemplaza al `<input>` propio por otro control que dibuje un `<input>` (por ejemplo `DraftNumberInput`,
   * sin cambiarlo). En ese caso `ref` y los atributos nativos no se aplican: van en el control que se pasa.
   */
  control?: React.ReactNode;
  /** Va al `<input>`. El marco emite `<base>-marco` y los botones `<base>-restar` y `<base>-sumar`. */
  "data-testid"?: string;
}

function parse(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (text === "") return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function decimalsOf(text: string): number {
  const match = /[.,](\d+)\s*$/.exec(text);
  return match?.[1]?.length ?? 0;
}

/** Escribe el valor como si lo hubiera tipeado la persona: dispara `onChange` en campos controlados o no. */
function writeValue(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(input, text);
  else input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** K34 · Campo numérico: un `<input>` real con `inputMode`, unidad dentro del borde y botones opcionales. */
export const NumberField = React.forwardRef<HTMLInputElement, NumberFieldProps>(
  (
    {
      unit,
      align = "center",
      steppers = false,
      step = 1,
      min,
      max,
      invalid = false,
      decimalSeparator = ",",
      decrementLabel = "Restar",
      incrementLabel = "Sumar",
      onStep,
      control,
      className,
      disabled,
      readOnly,
      inputMode,
      onKeyDown,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const frameRef = React.useRef<HTMLDivElement>(null);
    const locked = Boolean(disabled || readOnly);

    const stepBy = (direction: -1 | 1) => {
      if (onStep) {
        onStep(direction);
        return;
      }
      const input = frameRef.current?.querySelector("input");
      if (!input || input.disabled || input.readOnly) return;
      const current = parse(input.value);
      let next = current === null ? (min ?? 0) : current + direction * step;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      const decimals = Math.max(decimalsOf(String(step)), decimalsOf(input.value));
      const text = String(Number(next.toFixed(decimals)));
      writeValue(input, input.type === "number" ? text : text.replace(".", decimalSeparator));
    };

    return (
      <div
        ref={frameRef}
        className={cn("s-numero", align === "end" && "s-numero--der", className)}
        aria-invalid={invalid ? "true" : undefined}
        data-testid={dataTestId ? `${dataTestId}-marco` : undefined}
      >
        {steppers && (
          <button
            type="button"
            className="s-numero__btn"
            aria-label={decrementLabel}
            disabled={locked}
            data-testid={dataTestId ? `${dataTestId}-restar` : undefined}
            onClick={() => stepBy(-1)}
          >
            <Minus className="s-ic s-ic-16" />
          </button>
        )}
        {control ?? (
          <input
            ref={ref}
            type="text"
            inputMode={inputMode ?? (Number.isInteger(step) ? "numeric" : "decimal")}
            autoComplete="off"
            disabled={disabled}
            readOnly={readOnly}
            aria-invalid={invalid ? "true" : undefined}
            data-testid={dataTestId}
            onKeyDown={(event) => {
              onKeyDown?.(event);
              if (event.defaultPrevented || locked) return;
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                stepBy(event.key === "ArrowUp" ? 1 : -1);
              }
            }}
            {...props}
          />
        )}
        {unit != null && <span className="s-numero__un">{unit}</span>}
        {steppers && (
          <button
            type="button"
            className="s-numero__btn"
            aria-label={incrementLabel}
            disabled={locked}
            data-testid={dataTestId ? `${dataTestId}-sumar` : undefined}
            onClick={() => stepBy(1)}
          >
            <Plus className="s-ic s-ic-16" />
          </button>
        )}
      </div>
    );
  },
);

NumberField.displayName = "NumberField";
