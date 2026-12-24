"use client";

import * as React from "react";
import {
  diasDeLaSemana,
  rangoDeClavesAgenda,
  type DiaMes,
  type DiaSemana,
} from "@/lib/clases";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { DatosAgenda } from "./use-datos-agenda";

/** Espera de estabilización antes de precargar en segundo plano la semana siguiente en Agenda. */
export const AGENDA_PREFETCH_STABILIZE_MS = 500;

/** Lecturas de la Agenda: tiempo real, el rango a la vista y la semana siguiente por adelantado. */
export function useCargaAgenda(datos: DatosAgenda, diasSemana: DiaSemana[], diasMes: DiaMes[]) {
  const { store, clases, clasesProp } = datos;
  const {
    vista,
    cargando,
    rangoAgenda,
    agendaMes,
    actualizadoAt,
    cargarAgenda,
    prefetchAgendaRango,
    subscribeToRealtime,
  } = store;
  const isOnline = useOfflineQueueStore((s) => s.isOnline);

  React.useEffect(() => {
    return subscribeToRealtime();
  }, [subscribeToRealtime]);

  // GOZS-1256: la lectura se acota al rango visible (mes o semana) y se repite al navegar. Es la
  // única lectura de clases/reservas: el servidor ya no las pide.
  const esMes = vista === "mes";
  const diasVisibles = esMes ? diasMes : diasSemana;
  const claveDesde = diasVisibles[0]?.clave;
  const claveHasta = diasVisibles.at(-1)?.clave;
  React.useEffect(() => {
    if (!claveDesde || !claveHasta) {
      void cargarAgenda();
      return;
    }
    // Mismo rango que pide el riel al señalar Agenda (`pedirEnLaIntencion`): la lectura se comparte.
    const rango = rangoDeClavesAgenda(claveDesde, claveHasta);
    // GOZS-1670: Mes no muestra ocupación; pide las clases sin reservas y no toca las de Semana y Día.
    void (esMes ? cargarAgenda(rango, { detalle: false }) : cargarAgenda(rango));
  }, [cargarAgenda, claveDesde, claveHasta, esMes]);
  // Hasta que llega el mes (o sin conexión) se muestran las clases que ya están en memoria.
  const mesLeido = claveDesde && claveHasta && agendaMes?.rango.desde === rangoDeClavesAgenda(claveDesde, claveHasta).desde;
  const clasesMes = !clasesProp && agendaMes && mesLeido ? agendaMes.clases : clases;

  // Prefetch oportunista de la semana siguiente una vez estabilizada la semana visible:
  // si el coach cambia de semana enseguida o sale de Agenda, el timer se cancela sin pedir nada.
  React.useEffect(() => {
    if (vista !== "semana" || !isOnline || cargando || !actualizadoAt || !claveDesde || !claveHasta) {
      return;
    }
    if (typeof prefetchAgendaRango !== "function") return;
    const rangoActual = rangoDeClavesAgenda(claveDesde, claveHasta);
    if (
      rangoAgenda &&
      (rangoAgenda.desde !== rangoActual.desde || rangoAgenda.hasta !== rangoActual.hasta)
    ) {
      return;
    }
    const baseSiguiente = new Date(`${claveDesde}T12:00:00-03:00`);
    baseSiguiente.setDate(baseSiguiente.getDate() + 7);
    const diasSiguiente = diasDeLaSemana(baseSiguiente);
    const sigDesde = diasSiguiente[0]?.clave;
    const sigHasta = diasSiguiente.at(-1)?.clave;
    if (!sigDesde || !sigHasta) return;
    const rangoSiguiente = rangoDeClavesAgenda(sigDesde, sigHasta);
    const timer = setTimeout(() => {
      void prefetchAgendaRango(rangoSiguiente).catch(() => {});
    }, AGENDA_PREFETCH_STABILIZE_MS);
    return () => clearTimeout(timer);
  }, [vista, isOnline, cargando, actualizadoAt, claveDesde, claveHasta, rangoAgenda, prefetchAgendaRango]);

  return { isOnline, clasesMes };
}
