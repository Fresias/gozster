"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Check, Copy } from "./icons";

export interface CopyFieldProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onCopy"> {
  /** Lo que se copia. */
  value: string;
  /** Lo que se muestra, si difiere de `value`. */
  children?: React.ReactNode;
  /** Nombre accesible del botón («Copiar enlace»). */
  copyLabel?: string;
  /** Texto que se anuncia al copiar. */
  copiedLabel?: string;
  /** Texto que se anuncia si el navegador no deja copiar. */
  errorLabel?: string;
  /** Cuánto dura el tilde (M12). */
  resetMs?: number;
  onCopied?: (value: string) => void;
  /** El botón emite `<base>-copiar`. */
  "data-testid"?: string;
}

type CopyStatus = "idle" | "copied" | "error";

/** K36 · Valor copiable: solo lectura, seleccionable de un toque, con botón que pasa a tilde. */
export const CopyField = React.forwardRef<HTMLDivElement, CopyFieldProps>(
  (
    {
      value,
      copyLabel = "Copiar",
      copiedLabel = "Copiado",
      errorLabel = "No se pudo copiar. Seleccioná el texto y copialo.",
      resetMs = 1200,
      onCopied,
      className,
      children,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const [status, setStatus] = React.useState<CopyStatus>("idle");
    const valueRef = React.useRef<HTMLSpanElement>(null);
    const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

    React.useEffect(
      () => () => {
        if (timer.current) clearTimeout(timer.current);
      },
      [],
    );

    const settle = (next: CopyStatus) => {
      setStatus(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setStatus("idle"), next === "copied" ? resetMs : 4000);
    };

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(value);
        settle("copied");
        onCopied?.(value);
      } catch {
        // Sin permiso o sin contexto seguro: queda el texto seleccionado para copiarlo a mano
        const node = valueRef.current;
        const selection = window.getSelection();
        if (node && selection) {
          const range = document.createRange();
          range.selectNodeContents(node);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        settle("error");
      }
    };

    return (
      <div ref={ref} className={cn("s-copia", className)} data-testid={dataTestId} {...props}>
        <span ref={valueRef} className="s-copia__val">
          {children ?? value}
        </span>
        <button
          type="button"
          className="s-icon-btn"
          aria-label={copyLabel}
          data-hecho={status === "copied" ? "true" : undefined}
          data-testid={dataTestId ? `${dataTestId}-copiar` : undefined}
          onClick={copy}
        >
          {status === "copied" ? <Check className="s-ic s-ic-16" /> : <Copy className="s-ic s-ic-16" />}
        </button>
        <span className="s-sr" role="status" aria-live="polite">
          {status === "copied" ? copiedLabel : status === "error" ? errorLabel : ""}
        </span>
      </div>
    );
  },
);

CopyField.displayName = "CopyField";
