"use client";

import * as React from "react";
import { despuesDelPintado } from "@/lib/despues-del-pintado";
import { SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import { useAlCambiarVisibilidad, useEstaVisible } from "@/lib/seccion-visible";
import { obtenerGeneracionSnapshotStudio } from "@/lib/studio-snapshot-cache";

/**
 * GOZS-1554 (ADR-007 T06b): datos de una sección de Studio que el navegador lee por su cuenta
 * (Cobros, Auditoría). Al volver a la sección se pintan los de la visita anterior en el mismo render
 * y se revalidan en segundo plano, sin `_rsc` ni esqueleto.
 *
 * Solo en memoria. Cada entrada lleva el `userId` y la generación de `gozs-studio-snapshot-v1`:
 * `SIGNED_OUT`, cambio de cuenta, `resetStores()` y `cerrarSesion()` avanzan esa generación, así
 * que lo guardado por una cuenta no se le muestra a otra (R-01).
 *
 * GOZS-1559 (ADR-007 T10a): si la última lectura tiene menos de `SECCION_STUDIO_FRESCURA_MS`, volver a
 * la sección no la repite.
 */
interface Entrada {
  userId: string;
  generacion: number;
  valor: unknown;
  leidoEn: number;
}

const entradas = new Map<string, Entrada>();

function leer<T>(clave: string, userId: string): T | undefined {
  const e = entradas.get(clave);
  if (!e || e.userId !== userId || e.generacion !== obtenerGeneracionSnapshotStudio()) return undefined;
  return e.valor as T;
}

function fresca(clave: string, userId: string, ahora: number = Date.now()): boolean {
  const e = entradas.get(clave);
  if (!e || e.userId !== userId || e.generacion !== obtenerGeneracionSnapshotStudio()) return false;
  const edad = ahora - e.leidoEn;
  return edad >= 0 && edad < SECCION_STUDIO_FRESCURA_MS;
}

/** Para pruebas: vacía la caché en memoria de las secciones. */
export function olvidarSeccionesCacheadas(): void {
  entradas.clear();
}

/** Da por vencida la última lectura de una sección: la próxima vez que se pida, se lee de nuevo. */
export function vencerSeccionCacheada(clave: string): void {
  const e = entradas.get(clave);
  if (e) entradas.set(clave, { ...e, leidoEn: -Infinity });
}

/**
 * Devuelve los datos de la sección (`undefined` mientras llega la primera lectura de esta sesión).
 * `cargar` no debería rechazar: los errores van dentro del valor, como hacía la página de servidor.
 */
export function useSeccionCacheada<T>(
  clave: string,
  userId: string | null,
  cargar: () => Promise<T>,
): T | undefined {
  const [estado, setEstado] = React.useState<{ clave: string; valor: T | undefined }>(() => ({
    clave,
    valor: userId ? leer<T>(clave, userId) : undefined,
  }));
  // Cambió el filtro (otra clave): se muestra lo guardado para esa clave, si hay.
  const valor = estado.clave === clave ? estado.valor : userId ? leer<T>(clave, userId) : undefined;
  // GOZS-1581: oculta no lee; al volver a mostrarse revalida si la lectura ya no está fresca (lo que
  // antes hacía `<Activity>` al volver a correr este efecto).
  const estaVisible = useEstaVisible();
  const [mostrada, setMostrada] = React.useState(0);
  useAlCambiarVisibilidad((visible) => {
    if (visible && userId && !fresca(clave, userId)) setMostrada((n) => n + 1);
  });

  React.useEffect(() => {
    if (!userId || !estaVisible()) return;
    if (fresca(clave, userId)) return;
    let vigente = true;
    const generacion = obtenerGeneracionSnapshotStudio();
    // GOZS-1581: la lectura arranca después del pintado. Montar la sección es parte del clic (React corre sus
    // efectos dentro del mismo evento) y armar el pedido a Supabase era un tercio de ese manejador en la primera
    // visita a Cobros; el armazón no lo necesita para verse.
    const cancelar = despuesDelPintado(() => {
      void cargar().then((nuevo) => {
        if (!vigente || generacion !== obtenerGeneracionSnapshotStudio()) return;
        const previo = leer<T>(clave, userId);
        entradas.set(clave, { userId, generacion, valor: nuevo, leidoEn: Date.now() });
        // Sin cambios no se re-renderiza: la sección no vuelve a pedir lo que ya tiene.
        if (previo !== undefined && JSON.stringify(previo) === JSON.stringify(nuevo)) {
          setEstado((s) => (s.clave === clave && s.valor !== undefined ? s : { clave, valor: previo }));
          return;
        }
        // GOZS-1581: en una transición, que React parte en tramos de 5 ms. Como actualización normal, pintar el
        // historial con 50 filas o las cuotas era un solo bloque de 50–60 ms con la CPU a un cuarto.
        React.startTransition(() => setEstado({ clave, valor: nuevo }));
      }).catch(() => {
        // `cargar` resuelve sus errores dentro del valor; un rechazo inesperado deja lo que había.
      });
    });
    return () => {
      vigente = false;
      cancelar();
    };
  }, [clave, userId, cargar, estaVisible, mostrada]);

  return valor;
}
