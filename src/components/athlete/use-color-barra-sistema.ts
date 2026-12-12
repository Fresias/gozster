"use client";

import * as React from "react";

/**
 * Mientras una pantalla de fondo propio (bienvenida, cierre del día) está en pantalla,
 * pinta la barra de estado del teléfono del mismo color y al salir restaura el anterior.
 * La app instalada desde el navegador toma ese color de `<meta name="theme-color">`.
 */
export function useColorBarraSistema(color: string, activo: boolean) {
  React.useEffect(() => {
    if (!activo) return;
    const metas = Array.from(
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
    );
    const previos = metas.map((meta) => meta.content);
    metas.forEach((meta) => {
      meta.content = color;
    });
    return () => {
      metas.forEach((meta, i) => {
        if (meta.content === color) meta.content = previos[i] ?? color;
      });
    };
  }, [color, activo]);
}
