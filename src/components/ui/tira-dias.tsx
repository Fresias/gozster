"use client";

import type { DiaSemana } from "@/lib/clases";
import { AgendaDia } from "./agenda";

/** Inicial de cada día (L M X J V S D), en el orden de `DIAS_ISO`. */
const INICIAL: Record<string, string> = { Lun: "L", Mar: "M", Mié: "X", Jue: "J", Vie: "V", Sáb: "S", Dom: "D" };
const NOMBRE_PUNTO = { funcional: "Funcional", boxeo: "Boxeo" } as const;

export interface TiraDiasProps {
  dias: DiaSemana[];
  seleccionado: string;
  hoy: string;
  feriados?: Record<string, { nombre: string }>;
  /** Una marca por disciplina con clases ese día (spec GOZS-1750: puntos 6×6). */
  puntos?: Record<string, ReadonlyArray<keyof typeof NOMBRE_PUNTO>>;
  onSeleccionar: (clave: string) => void;
}

/**
 * K52 · Tira de 7 días de la Agenda en el celular (GOZS-1748): letra, número y puntos por disciplina.
 * Celdas de 51 × 64 (`s-tira-dias`); hoy lleva anillo, el seleccionado va relleno.
 */
export function TiraDias({ dias, seleccionado, hoy, feriados, puntos, onSeleccionar }: TiraDiasProps) {
  return (
    <div role="tablist" aria-label="Días de la semana" className="s-tira-dias" data-testid="days-strip">
      {dias.map((d) => {
        const marcas = puntos?.[d.clave] ?? [];
        const feriado = feriados?.[d.clave];
        const activo = d.clave === seleccionado;
        return (
          <AgendaDia
            key={d.clave}
            role="tab"
            aria-selected={activo}
            hoy={d.clave === hoy}
            feriado={Boolean(feriado)}
            className="s-tira-dias__dia"
            title={feriado?.nombre}
            onClick={() => onSeleccionar(d.clave)}
          >
            <span className="s-tira-dias__letra" aria-hidden="true">
              {INICIAL[d.etiqueta] ?? d.etiqueta.charAt(0)}
            </span>
            <span className="s-tira-dias__num">{d.numero}</span>
            <span className="sr-only">
              {d.etiqueta}
              {d.clave === hoy ? " (hoy)" : ""}
              {feriado ? ` (feriado: ${feriado.nombre})` : ""}
              {marcas.length > 0 ? `, con clases de ${marcas.map((m) => NOMBRE_PUNTO[m]).join(" y ")}` : ""}
            </span>
            <span className="s-tira-dias__puntos" aria-hidden="true">
              {marcas.map((m) => (
                <i key={m} className="s-tira-dias__punto" data-actividad={m} />
              ))}
            </span>
          </AgendaDia>
        );
      })}
    </div>
  );
}
