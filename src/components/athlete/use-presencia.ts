"use client";

import * as React from "react";

function hayMovimiento(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const RESPALDO_MS: Record<string, number> = { "--a-mo-sale-dur": 250, "--a-mo-sale-corta-dur": 200 };

/**
 * Duración efectiva (ms) del token de salida del perfil activo (`data-motion`).
 * Se resuelve con un elemento sonda: el navegador evalúa calc()/var() y devuelve
 * `transition-duration` ya en segundos. Sin estilos reales (SSR, jsdom) usa el valor de `fast`.
 */
function duracionSalida(token: string): number {
  const respaldo = RESPALDO_MS[token] ?? 200;
  if (typeof document === "undefined") return respaldo;
  const raiz = document.querySelector<HTMLElement>(".theme-athlete[data-v7]");
  if (!raiz) return respaldo;
  const sonda = document.createElement("span");
  sonda.style.transitionDuration = `var(${token})`;
  raiz.appendChild(sonda);
  const crudo = getComputedStyle(sonda).transitionDuration;
  sonda.remove();
  const n = parseFloat(crudo);
  if (!Number.isFinite(n)) return respaldo;
  return crudo.trim().endsWith("ms") ? n : n * 1000;
}

/**
 * Mantiene montado un elemento mientras corre su animación de salida.
 * `valor` distinto de null/undefined/false = presente. Al pasar a ausente devuelve el
 * último valor con `saliendo: true` durante la salida del token CSS (`--a-mo-sale-dur` por
 * defecto, perfil activo) y recién después `item: null`.
 * Con prefers-reduced-motion (o sin matchMedia: SSR y jsdom) el cierre es inmediato,
 * igual que antes, así los specs que esperan `null` en el mismo render no cambian.
 */
export function usePresencia<T>(
  valor: T | null | undefined | false,
  token = "--a-mo-sale-dur",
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
    const t = window.setTimeout(() => setEstado({ item: null, saliendo: false }), duracionSalida(token));
    return () => window.clearTimeout(t);
  }, [estado.saliendo, token]);

  return estado;
}
