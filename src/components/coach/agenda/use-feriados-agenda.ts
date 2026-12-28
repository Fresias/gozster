"use client";

import * as React from "react";
import type { DiaMes, DiaSemana } from "@/lib/clases";
import { cargarFeriados, type FeriadosPorDia } from "@/lib/feriados";
import type { VistaAgenda } from "@/store/use-clases-store";

/** Feriados de los años a la vista (los días visibles y el elegido). */
export function useFeriadosAgenda(vista: VistaAgenda, diasSemana: DiaSemana[], diasMes: DiaMes[], dia: string) {
  const [feriados, setFeriados] = React.useState<FeriadosPorDia>({});
  const aniosVisiblesKey = React.useMemo(() => {
    const anios = new Set<number>();
    const visibles = vista === "mes" ? diasMes : diasSemana;
    for (const d of visibles) {
      const anio = Number(d.clave.slice(0, 4));
      if (Number.isInteger(anio)) anios.add(anio);
    }
    const anioDia = Number(dia.slice(0, 4));
    if (Number.isInteger(anioDia)) anios.add(anioDia);
    return Array.from(anios)
      .sort((a, b) => a - b)
      .join(",");
  }, [vista, diasMes, diasSemana, dia]);

  React.useEffect(() => {
    let cancelado = false;
    const anios = aniosVisiblesKey
      .split(",")
      .map(Number)
      .filter((anio) => Number.isInteger(anio) && anio > 0);
    if (anios.length === 0) return;

    Promise.all(anios.map((anio) => cargarFeriados(anio)))
      .then((resultados) => {
        if (cancelado) return;
        setFeriados((prev) => {
          let cambiado = false;
          const next: FeriadosPorDia = { ...prev };
          for (const mapa of resultados) {
            for (const [fecha, feriado] of Object.entries(mapa)) {
              const actual = next[fecha];
              if (
                !actual ||
                actual.nombre !== feriado.nombre ||
                actual.hay_clases !== feriado.hay_clases
              ) {
                next[fecha] = feriado;
                cambiado = true;
              }
            }
          }
          return cambiado ? next : prev;
        });
      })
      .catch(() => {});

    return () => {
      cancelado = true;
    };
  }, [aniosVisiblesKey]);

  return feriados;
}
