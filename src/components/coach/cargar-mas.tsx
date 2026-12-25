"use client";

import * as React from "react";
import { StudioButton } from "@/components/coach/glass";

export interface CargarMasProps {
  /** Qué se suma, en plural: «alumnos» da «Ver más alumnos» y «Cargando alumnos…». */
  que: string;
  onCargar: () => void;
  cargando?: boolean;
  /** Todavía no se puede pedir (la lista no terminó de montarse). */
  deshabilitado?: boolean;
  /** Pide la página siguiente cuando el final de la lista entra en pantalla; el botón queda para el teclado. */
  automatico?: boolean;
  /** Cuánto se ve del total: «Mostrando 24 de 120». */
  mostrando?: { visibles: number; total: number };
  className?: string;
  "data-testid"?: string;
  /** `data-testid` del botón. */
  testIdBoton?: string;
}

/** Final de una lista por páginas: el mismo botón y el mismo texto en todas las secciones de Studio. */
export function CargarMas({
  que,
  onCargar,
  cargando = false,
  deshabilitado = false,
  automatico = false,
  mostrando,
  className,
  "data-testid": testId,
  testIdBoton,
}: CargarMasProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!automatico || !el || typeof IntersectionObserver === "undefined") return;
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) onCargar();
      },
      { rootMargin: "400px 0px" },
    );
    observador.observe(el);
    return () => observador.disconnect();
  }, [automatico, onCargar]);
  return (
    <div
      ref={ref}
      className={`flex flex-wrap items-center gap-3 px-4 py-3 ${mostrando ? "justify-between" : "justify-center"} ${className ?? ""}`}
      data-testid={testId}
    >
      {mostrando ? (
        <span className="s-t-sec text-muted-foreground tabular-nums">
          Mostrando {mostrando.visibles} de {mostrando.total}
        </span>
      ) : null}
      <StudioButton
        type="button"
        variant="outline"
        size="sm"
        onClick={onCargar}
        disabled={cargando || deshabilitado}
        aria-busy={cargando || undefined}
        data-testid={testIdBoton}
      >
        {cargando ? `Cargando ${que}…` : `Ver más ${que}`}
      </StudioButton>
    </div>
  );
}
