"use client";

import * as React from "react";
import { ChipButton } from "@/components/ui/chip";
import {
  ENFOQUES_AGRUPADOS,
  type BloqueFaceta,
  type FiltrosPrincipales,
} from "@/lib/filtros-ejercicios";

export interface FiltrosPrincipalesEjerciciosProps {
  /** Bloques y patrones leídos de los datos (RPC o catálogo en memoria). */
  facetas: readonly BloqueFaceta[];
  valor: FiltrosPrincipales;
  onChange: (valor: FiltrosPrincipales) => void;
  /** Prefijo de `data-testid` para distinguir la Biblioteca del constructor. */
  testIdPrefix?: string;
}

/**
 * GOZS-1501: filtros principales de ejercicios, compartidos por la pestaña Ejercicios y el
 * constructor. Patrón (bloque) → patrones finos del bloque elegido, y Enfoque en 7 chips.
 * Tocar el chip activo lo apaga.
 */
export function FiltrosPrincipalesEjercicios({
  facetas,
  valor,
  onChange,
  testIdPrefix = "filtro",
}: FiltrosPrincipalesEjerciciosProps) {
  const bloqueActivo = facetas.find((b) => b.num === valor.bloque) ?? null;

  return (
    <div className="space-y-2" data-testid={`${testIdPrefix}-principales`}>
      <div className="space-y-1.5">
        <p className="s-t-sec text-muted-foreground" id={`${testIdPrefix}-patron-label`}>
          Patrón
        </p>
        <div
          className="s-desplaza flex w-full min-w-0 flex-wrap items-center gap-1.5 py-0.5"
          role="group"
          aria-labelledby={`${testIdPrefix}-patron-label`}
          data-testid={`${testIdPrefix}-patron`}
        >
          {facetas.map((b) => (
            <ChipButton
              key={b.num}
              pressed={valor.bloque === b.num}
              onClick={() =>
                onChange({ ...valor, bloque: valor.bloque === b.num ? null : b.num, patron: null })
              }
              data-testid={`${testIdPrefix}-bloque-${b.num}`}
            >
              {b.nombre}
            </ChipButton>
          ))}
        </div>
        {bloqueActivo && bloqueActivo.patrones.length > 1 && (
          <div
            className="flex flex-wrap items-center gap-1.5 pl-3"
            role="group"
            aria-label={`Patrones de ${bloqueActivo.nombre}`}
            data-testid={`${testIdPrefix}-subpatron`}
          >
            {bloqueActivo.patrones.map((p) => (
              <ChipButton
                key={p.nombre}
                pressed={valor.patron === p.nombre}
                count={p.total}
                onClick={() => onChange({ ...valor, patron: valor.patron === p.nombre ? null : p.nombre })}
                data-testid={`${testIdPrefix}-subpatron-chip`}
              >
                {p.nombre}
              </ChipButton>
            ))}
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="s-t-sec text-muted-foreground" id={`${testIdPrefix}-enfoque-label`}>
          Enfoque
        </p>
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-labelledby={`${testIdPrefix}-enfoque-label`}
          data-testid={`${testIdPrefix}-enfoque`}
        >
          {ENFOQUES_AGRUPADOS.map((e) => (
            <ChipButton
              key={e.id}
              pressed={valor.enfoque === e.id}
              onClick={() => onChange({ ...valor, enfoque: valor.enfoque === e.id ? null : e.id })}
              data-testid={`${testIdPrefix}-enfoque-${e.id}`}
            >
              {e.label}
            </ChipButton>
          ))}
        </div>
      </div>
    </div>
  );
}
