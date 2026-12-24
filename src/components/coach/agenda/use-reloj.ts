"use client";

import * as React from "react";

const MINUTO_MS = 60_000;
/** El aviso sale apenas pasado el minuto: la clase que termina a las 19:00 ya se lee terminada. */
const MARGEN_MS = 50;

const oyentes = new Set<() => void>();
let temporizador: ReturnType<typeof setTimeout> | null = null;

const pestanaVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

function detener() {
  if (temporizador !== null) clearTimeout(temporizador);
  temporizador = null;
}

function programar() {
  detener();
  if (oyentes.size === 0 || !pestanaVisible()) return;
  temporizador = setTimeout(() => {
    programar();
    avisar();
  }, MINUTO_MS - (Date.now() % MINUTO_MS) + MARGEN_MS);
}

function avisar() {
  for (const oyente of Array.from(oyentes)) oyente();
}

/** Al volver a la pestaña se pone al día en el momento; oculta, no queda ningún temporizador. */
function alCambiarVisibilidad() {
  programar();
  if (pestanaVisible()) avisar();
}

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  if (oyentes.size === 1) {
    if (typeof document !== "undefined") document.addEventListener?.("visibilitychange", alCambiarVisibilidad);
    programar();
  }
  return () => {
    oyentes.delete(oyente);
    if (oyentes.size > 0) return;
    detener();
    if (typeof document !== "undefined") document.removeEventListener?.("visibilitychange", alCambiarVisibilidad);
  };
}

/**
 * Lo que `leer` saca de la hora actual, al día con un solo temporizador por minuto para toda la Agenda.
 * `leer` devuelve un valor simple (sí/no, minuto, día): el componente se vuelve a dibujar solo si ese valor
 * cambia, así el paso de un minuto no redibuja la grilla. `ahoraFijo` (pruebas) reemplaza al reloj.
 */
export function useReloj<T extends string | number | boolean>(leer: (ahoraMs: number) => T, ahoraFijo?: number | null): T {
  const valor = () => leer(ahoraFijo ?? Date.now());
  return React.useSyncExternalStore(suscribir, valor, valor);
}
