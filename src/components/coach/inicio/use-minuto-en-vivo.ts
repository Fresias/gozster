"use client";

import * as React from "react";
import { useReloj } from "@/components/coach/agenda/use-reloj";

const MINUTO_MS = 60_000;
const minutoDe = (ahoraMs: number) => Math.floor(ahoraMs / MINUTO_MS);

/**
 * El único reloj de «Entrenando ahora» y «Actividad»: el de un minuto que ya usa Studio (`useReloj`: un solo
 * temporizador para todos, apagado con la pestaña oculta y puesto al día al volver).
 *
 * Devuelve la hora del minuto en curso, para los tiempos relativos (el render no lee ningún reloj), y en cada
 * minuto nuevo llama a `alCambiarMinuto`: la resincronización de siempre (`sync_studio`). No llama al montar,
 * porque el arranque ya trae los bloques. `ahoraFijo` (pruebas) reemplaza al reloj.
 */
export function useMinutoEnVivo(alCambiarMinuto?: (() => void) | null, ahoraFijo?: number | null): number {
  const minuto = useReloj(minutoDe, ahoraFijo);
  const visto = React.useRef<number | null>(null);
  const aviso = React.useRef(alCambiarMinuto);

  React.useEffect(() => {
    aviso.current = alCambiarMinuto;
  });

  React.useEffect(() => {
    const anterior = visto.current;
    visto.current = minuto;
    if (anterior !== null && anterior !== minuto) aviso.current?.();
  }, [minuto]);

  return minuto * MINUTO_MS;
}
