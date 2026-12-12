"use client";

import * as React from "react";

/**
 * Presencia para la salida animada de ventanas, menús y avisos de Studio v3 (K9, K10, K11, M2–M4).
 *
 * Mismo contrato que el de athlete (`components/athlete/use-presencia.ts`), que no se toca:
 * recibe el nombre del token CSS que dice cuánto dura la salida y lo lee del perfil de velocidad
 * activo (`data-motion`) en el ámbito de Studio. Así el código nunca escribe milisegundos y
 * cambiar de perfil no desfasa el desmontaje.
 */

const AMBITO = ".theme-studio[data-v3]";

/** Valor del perfil de referencia («fast»), para cuando el navegador no devuelve un tiempo. */
const RESPALDO_MS: Record<string, number> = {
  "--s-d-sale": 250,
  "--s-d-velo-sale": 250,
  "--s-d-ventana-sale": 200,
  "--s-d-menu-sale": 150,
};

function hayMovimiento(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Duración efectiva (ms) del token en el perfil activo. Se resuelve con un elemento sonda:
 * el navegador evalúa `calc()` y `var()` y devuelve `transition-duration` ya calculado.
 * Fuera del ámbito de Studio no hay animación de salida: devuelve 0 y el cierre es inmediato.
 */
export function duracionSalida(token: string): number {
  if (typeof document === "undefined") return 0;
  const raiz = document.querySelector<HTMLElement>(AMBITO);
  if (!raiz) return 0;
  const respaldo = RESPALDO_MS[token] ?? 200;
  const sonda = document.createElement("span");
  sonda.style.transitionDuration = `var(${token})`;
  raiz.appendChild(sonda);
  const crudo = getComputedStyle(sonda).transitionDuration.trim();
  sonda.remove();
  const n = parseFloat(crudo);
  if (!Number.isFinite(n)) return respaldo;
  return crudo.endsWith("ms") ? n : n * 1000;
}

/**
 * Mantiene montado un elemento mientras corre su animación de salida.
 * `valor` distinto de null/undefined/false = presente. Al pasar a ausente devuelve el último
 * valor con `saliendo: true` durante lo que dure `token` y recién después `item: null`.
 * Con «reducir movimiento» (o sin matchMedia: servidor y jsdom) el cierre es inmediato.
 */
export function usePresencia<T>(
  valor: T | null | undefined | false,
  token = "--s-d-sale",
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
