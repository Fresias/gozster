"use client";

import * as React from "react";
import { calcularRangoHorarioUtil } from "@/lib/clases";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import type { Agenda } from "./use-agenda";

export interface GapInfo {
  inicio: number;
  fin: number;
  count: number;
}

/** Fila de la grilla. GOZS-1589: un tramo expandido muestra arriba una banda para volver a colapsarlo. */
export type SlotItem =
  | { tipo: "hora"; hora: number }
  | { tipo: "gap"; gap: GapInfo }
  | { tipo: "colapsar"; gap: GapInfo };

export type GrillaHoraria = ReturnType<typeof useGrillaHoraria>;

/** Horas a la vista, tramos sin clases colapsados y posición vertical de cada hora (Semana y Día). */
export function useGrillaHoraria({ vista, delDia, clasesSemana, ahoraMs }: Agenda) {
  // Gaps colapsados (tramos >= 3h sin clases)
  const [expandedGaps, setExpandedGaps] = React.useState<Set<number>>(new Set());

  // Cálculo de rango horario dinámico para la grilla según clases activas (GOZS-385)
  const { horaMin, horaMax, textoLeyenda } = React.useMemo(() => {
    const lista = vista === "dia" ? delDia : clasesSemana;
    return calcularRangoHorarioUtil(lista);
  }, [vista, delDia, clasesSemana]);

  // Detección de tramos >= 3h sin clases para banda colapsada (Sección 5)
  const gaps = React.useMemo(() => {
    const lista = vista === "dia" ? delDia : clasesSemana;
    const result: GapInfo[] = [];
    let gapStart: number | null = null;
    let count = 0;

    for (let h = horaMin; h < horaMax; h++) {
      const ocupada = lista.some((c) => {
        const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
        const ini = hora + minuto / 60;
        const fin = ini + (c.duracion_minutos || 60) / 60;
        return Math.max(ini, h) < Math.min(fin, h + 1);
      });

      if (!ocupada) {
        if (gapStart === null) gapStart = h;
        count++;
      } else {
        if (gapStart !== null && count >= 3) {
          result.push({ inicio: gapStart, fin: h, count });
        }
        gapStart = null;
        count = 0;
      }
    }

    if (gapStart !== null && count >= 3) {
      result.push({ inicio: gapStart, fin: horaMax, count });
    }

    return result;
  }, [vista, delDia, clasesSemana, horaMin, horaMax]);

  const toggleGap = (inicio: number) => {
    setExpandedGaps((prev) => {
      const next = new Set(prev);
      if (next.has(inicio)) next.delete(inicio);
      else next.add(inicio);
      return next;
    });
  };

  const slots = React.useMemo(() => {
    const items: SlotItem[] = [];
    let h = horaMin;
    while (h < horaMax) {
      const gap = gaps.find((g) => g.inicio === h);
      if (gap && !expandedGaps.has(gap.inicio)) {
        items.push({ tipo: "gap", gap });
        h = gap.fin;
      } else {
        if (gap) items.push({ tipo: "colapsar", gap });
        items.push({ tipo: "hora", hora: h });
        h++;
      }
    }
    return items;
  }, [horaMin, horaMax, gaps, expandedGaps]);

  const totalAlturaGrid = React.useMemo(() => {
    return slots.reduce((acc, slot) => acc + (slot.tipo === "hora" ? 72 : 36), 0);
  }, [slots]);

  const calcularTop = React.useCallback(
    (hora: number, minuto: number) => {
      let top = 0;
      for (let h = horaMin; h < hora; h++) {
        const gap = gaps.find((g) => h >= g.inicio && h < g.fin);
        // La banda del tramo (colapsado o para colapsar) ocupa 36 px; las horas visibles, 72.
        if (gap && h === gap.inicio) top += 36;
        if (!gap || expandedGaps.has(gap.inicio)) top += 72;
      }
      top += (minuto / 60) * 72;
      return top;
    },
    [horaMin, gaps, expandedGaps]
  );

  // Posición de la línea de ahora (solo en columna de hoy)
  const ahoraLocal = parseHoraMinutoLocal(new Date(ahoraMs).toISOString());
  const mostrarLineaAhora =
    ahoraLocal.hora >= horaMin && ahoraLocal.hora < horaMax;
  const topAhora = mostrarLineaAhora
    ? calcularTop(ahoraLocal.hora, ahoraLocal.minuto)
    : 0;

  return { slots, totalAlturaGrid, calcularTop, toggleGap, mostrarLineaAhora, topAhora, textoLeyenda };
}
