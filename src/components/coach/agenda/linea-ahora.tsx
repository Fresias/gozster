"use client";

import { parseHoraMinutoLocal } from "./fechas-agenda";
import type { GrillaHoraria } from "./use-grilla-horaria";
import { useReloj } from "./use-reloj";

interface LineaAhoraProps {
  esHoy: boolean;
  grilla: GrillaHoraria;
  ahoraFijoMs: number | null;
}

/** Línea de «ahora», solo en la columna de hoy. Lee el reloj por su cuenta: cada minuto se mueve ella sola. */
export function LineaAhora({ esHoy, grilla, ahoraFijoMs }: LineaAhoraProps) {
  const { horaMin, horaMax, calcularTop } = grilla;
  const minutoDelDia = useReloj((ahoraMs) => {
    if (!esHoy) return -1;
    const { hora, minuto } = parseHoraMinutoLocal(new Date(ahoraMs).toISOString());
    return hora * 60 + minuto;
  }, ahoraFijoMs);
  const hora = Math.floor(minutoDelDia / 60);
  const mostrarLineaAhora = hora >= horaMin && hora < horaMax;
  if (!(esHoy && mostrarLineaAhora)) return null;
  const topAhora = calcularTop(hora, minutoDelDia % 60);

  return (
    <div
      className="absolute left-0 right-0 z-20 pointer-events-none"
      style={{ top: `${topAhora}px` }}
      data-testid="agenda-linea-ahora"
    >
      <div className="relative w-full h-0.5 bg-primary">
        <div className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-primary" />
      </div>
    </div>
  );
}
