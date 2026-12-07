"use client";

import * as React from "react";

function hayMovimiento(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Mantiene montado un elemento mientras corre su animación de salida.
 * `valor` distinto de null/undefined/false = presente. Al pasar a ausente devuelve el
 * último valor con `saliendo: true` durante `ms` y recién después `item: null`.
 * Con prefers-reduced-motion (o sin matchMedia: SSR y jsdom) el cierre es inmediato,
 * igual que antes, así los specs que esperan `null` en el mismo render no cambian.
 */
export function usePresencia<T>(
  valor: T | null | undefined | false,
  ms = 200,
): { item: T | null; saliendo: boolean } {
  const presente = valor !== null && valor !== undefined && valor !== false;
  const [estado, setEstado] = React.useState<{ item: T | null; saliendo: boolean }>({
    item: presente ? (valor as T) : null,
    saliendo: false,
  });

  if (presente && (estado.item !== valor || estado.saliendo)) {
    setEstado({ item: valor as T, saliendo: false });
  } else if (!presente && estado.item !== null && !estado.saliendo) {
    setEstado(hayMovimiento() ? { item: estado.item, saliendo: true } : { item: null, saliendo: false });
  }

  React.useEffect(() => {
    if (!estado.saliendo) return;
    const t = window.setTimeout(() => setEstado({ item: null, saliendo: false }), ms);
    return () => window.clearTimeout(t);
  }, [estado.saliendo, ms]);

  return estado;
}
