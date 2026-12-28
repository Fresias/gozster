"use client";

import * as React from "react";

/** Recorrido mínimo (px) para que un toque cuente como deslizar y no como tap. */
const UMBRAL_PX = 60;

export type DireccionDeslizar = "izquierda" | "derecha" | "abajo";

/** Dirección del gesto entre dos puntos, o `null` si fue corto o diagonal (no se confunde con el scroll). */
export function direccionDeslizar(dx: number, dy: number): DireccionDeslizar | null {
  if (Math.abs(dx) >= UMBRAL_PX && Math.abs(dx) > Math.abs(dy) * 1.5) return dx < 0 ? "izquierda" : "derecha";
  if (dy >= UMBRAL_PX && dy > Math.abs(dx) * 1.5) return "abajo";
  return null;
}

/**
 * GOZS-1748: deslizar con el dedo, sin dependencias. Usa eventos táctiles (no de puntero) porque `touchend`
 * llega aunque el navegador haya tomado el gesto para desplazar. `soloDesdeArriba`: el gesto hacia abajo cuenta
 * solo si el elemento no estaba desplazado (deslizar para cerrar una hoja no le gana al scroll de su contenido).
 */
export function useDeslizar(
  alDeslizar: (direccion: DireccionDeslizar) => void,
  { soloDesdeArriba = false }: { soloDesdeArriba?: boolean } = {},
) {
  const inicio = React.useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
      const t = e.touches[0];
      inicio.current =
        t && !(soloDesdeArriba && (e.currentTarget?.scrollTop ?? 0) > 0) ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: React.TouchEvent<HTMLElement>) => {
      const desde = inicio.current;
      inicio.current = null;
      const t = e.changedTouches[0];
      if (!desde || !t) return;
      const direccion = direccionDeslizar(t.clientX - desde.x, t.clientY - desde.y);
      if (direccion) alDeslizar(direccion);
    },
    onTouchCancel: () => {
      inicio.current = null;
    },
  };
}
