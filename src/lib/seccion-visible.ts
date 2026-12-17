"use client";

import * as React from "react";

/**
 * GOZS-1581 (ADR-007 T10g): qué sección de `/studio` se ve, para lo que antes dependía de que
 * `<Activity mode="hidden">` pausara los efectos de las ocultas. `SeccionCliente` ahora las oculta
 * con `content-visibility: hidden` (el navegador conserva su estilo y su layout, y mostrarla de nuevo
 * no los rehace), así que sus efectos siguen vivos. Quien necesite saber si su sección se ve o
 * reaccionar al ocultarse o al volver a mostrarse (revalidar, atajos de teclado, cerrar un menú) usa
 * estos hooks. Son imperativos a propósito: un cambio de visibilidad no vuelve a renderizar a nadie
 * (Cobros entero con su tabla eran 26 ms dentro del clic con la CPU a un cuarto).
 *
 * Fuera de `SeccionCliente` (otras páginas, specs) la sección siempre se ve.
 */
export interface SeccionesVisibles {
  actual: () => string;
  /** Fija la sección visible (en el commit, antes de los efectos de las secciones). */
  fijar: (ruta: string) => void;
  /** Avisa a los suscriptores (después del pintado); cada uno compara con lo que vio antes. */
  avisar: () => void;
  suscribir: (aviso: () => void) => () => void;
}

export function crearSeccionesVisibles(inicial: string): SeccionesVisibles {
  let actual = inicial;
  const avisos = new Set<() => void>();
  return {
    actual: () => actual,
    fijar: (ruta) => {
      actual = ruta;
    },
    avisar: () => {
      for (const aviso of Array.from(avisos)) aviso();
    },
    suscribir: (aviso) => {
      avisos.add(aviso);
      return () => {
        avisos.delete(aviso);
      };
    },
  };
}

export const SeccionVisibleContext = React.createContext<{ secciones: SeccionesVisibles; ruta: string } | null>(null);

/** Función que dice si la sección del componente se ve ahora (para leer en un efecto o un manejador). */
export function useEstaVisible(): () => boolean {
  const ctx = React.useContext(SeccionVisibleContext);
  return React.useCallback(() => (ctx ? ctx.secciones.actual() === ctx.ruta : true), [ctx]);
}

/**
 * Llama a `alCambiar(visible)` cuando la sección del componente se oculta o vuelve a mostrarse
 * (después del commit que la cambió), con la versión más reciente del callback.
 */
export function useAlCambiarVisibilidad(alCambiar: (visible: boolean) => void): void {
  const ctx = React.useContext(SeccionVisibleContext);
  const ultimo = React.useRef(alCambiar);
  React.useLayoutEffect(() => {
    ultimo.current = alCambiar;
  });
  React.useEffect(() => {
    if (!ctx) return;
    let antes = ctx.secciones.actual() === ctx.ruta;
    return ctx.secciones.suscribir(() => {
      const ahora = ctx.secciones.actual() === ctx.ruta;
      if (ahora === antes) return;
      antes = ahora;
      ultimo.current(ahora);
    });
  }, [ctx]);
}

const sinSuscripcion = () => () => {};

/**
 * Versión reactiva, solo para componentes chicos (el armazón de carga): vuelve a renderizar al
 * componente cuando su sección se oculta o se muestra. En uno grande (Cobros entero) ese render cae
 * dentro del clic; ahí usá `useEstaVisible` / `useAlCambiarVisibilidad`.
 */
export function useSeccionVisible(): boolean {
  const ctx = React.useContext(SeccionVisibleContext);
  const ver = () => (ctx ? ctx.secciones.actual() === ctx.ruta : true);
  return React.useSyncExternalStore(ctx ? ctx.secciones.suscribir : sinSuscripcion, ver, ver);
}
