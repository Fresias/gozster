"use client";

import * as React from "react";
import { StudioButton } from "@/components/coach/glass";
import type { AlumnoFicha } from "@/lib/inicio-fichas";

/** Estados de la franja de cuotas (rescate del medidor de Duet `Studio-movil-inicio`, GOZS-1848). */
export const ESTADOS_FRANJA_CUOTAS = ["al_dia", "por_vencer", "vencida", "sin_plan"] as const;
export type EstadoFranjaCuotas = (typeof ESTADOS_FRANJA_CUOTAS)[number];
export type CuotasPorEstado = Readonly<Record<EstadoFranjaCuotas, readonly AlumnoFicha[]>>;

export const ROTULO_FRANJA_CUOTAS: Readonly<Record<EstadoFranjaCuotas, string>> = {
  al_dia: "Al día",
  por_vencer: "Por vencer",
  vencida: "Vencida",
  sin_plan: "Sin plan",
};

/** Estado de cuota del directorio (`resolverEstadoCuota`) → estado de la franja. `EN_PAUSA` no entra. */
export function estadoFranjaDeCuota(estado: string | null | undefined): EstadoFranjaCuotas | null {
  if (estado === "AL_DIA") return "al_dia";
  if (estado === "PENDIENTE") return "por_vencer";
  if (estado === "VENCIDA") return "vencida";
  if (estado === "SIN_PLAN") return "sin_plan";
  return null;
}

/** Agrupa a los alumnos por estado de cuota, ordenados por nombre. */
export function agruparCuotas<T extends { id: string; nombre_completo?: string | null }>(
  alumnos: readonly T[],
  estadoDe: (alumno: T) => string | null | undefined,
): CuotasPorEstado {
  const grupos: Record<EstadoFranjaCuotas, AlumnoFicha[]> = { al_dia: [], por_vencer: [], vencida: [], sin_plan: [] };
  for (const a of alumnos) {
    const estado = estadoFranjaDeCuota(estadoDe(a));
    if (estado) grupos[estado].push({ alumnoId: a.id, alumnoNombre: a.nombre_completo || "Alumno" });
  }
  for (const e of ESTADOS_FRANJA_CUOTAS) grupos[e].sort((x, y) => x.alumnoNombre.localeCompare(y.alumnoNombre, "es"));
  return grupos;
}

function quienes(n: number): string {
  return n === 1 ? "1 alumno" : `${n} alumnos`;
}

/**
 * Franja «Cuotas» del Inicio en el celular: cuatro números tocables (Al día, Por vencer, Vencida, Sin plan).
 * Tocar un número despliega debajo quiénes son, en la misma pantalla (no hay pantalla nueva: decisión 12
 * de GOZS-1746). Solo lee: sin conexión sigue usable con los datos guardados.
 */
export function FranjaCuotas({
  cuotas,
  onSelectAlumno,
}: {
  cuotas: CuotasPorEstado;
  onSelectAlumno: (alumnoId: string) => void;
}) {
  const [abierto, setAbierto] = React.useState<EstadoFranjaCuotas | null>(null);
  const idLista = React.useId();
  const total = ESTADOS_FRANJA_CUOTAS.reduce((s, e) => s + cuotas[e].length, 0);

  if (total === 0) {
    return (
      <section className="s-inicio-cuotas" aria-labelledby={`${idLista}-t`} data-testid="inicio-cuotas" data-vacio="">
        <h2 className="s-inicio-cuotas__titulo" id={`${idLista}-t`}>
          Cuotas
        </h2>
        <p className="s-inicio-cuotas__ayuda" data-testid="inicio-cuotas-vacio">
          Todavía no hay alumnos con cuota para mostrar.
        </p>
      </section>
    );
  }

  const lista = abierto ? cuotas[abierto] : [];

  return (
    <section className="s-inicio-cuotas" aria-labelledby={`${idLista}-t`} data-testid="inicio-cuotas">
      <h2 className="s-inicio-cuotas__titulo" id={`${idLista}-t`}>
        Cuotas
      </h2>
      <div className="s-inicio-cuotas__numeros" role="group" aria-label="Cuotas por estado">
        {ESTADOS_FRANJA_CUOTAS.map((e) => {
          const n = cuotas[e].length;
          const presionado = abierto === e;
          return (
            <StudioButton
              plano
              key={e}
              variant="ghost"
              className="s-inicio-cuotas__numero"
              data-estado={e}
              data-testid={`inicio-cuotas-${e}`}
              aria-expanded={presionado}
              aria-controls={`${idLista}-l`}
              aria-label={`${ROTULO_FRANJA_CUOTAS[e]}: ${quienes(n)}. ${presionado ? "Ocultar" : "Ver quiénes son"}`}
              onClick={() => setAbierto((previo) => (previo === e ? null : e))}
            >
              <span className="s-inicio-cuotas__valor s-t-num">{n}</span>
              <span className="s-inicio-cuotas__rotulo">{ROTULO_FRANJA_CUOTAS[e]}</span>
            </StudioButton>
          );
        })}
      </div>
      {abierto === null ? (
        <p className="s-inicio-cuotas__ayuda">Tocá un número para ver quiénes son.</p>
      ) : (
        <div id={`${idLista}-l`} className="s-inicio-cuotas__quienes" data-testid="inicio-cuotas-quienes">
          <h3 className="s-inicio-cuotas__subtitulo">
            {ROTULO_FRANJA_CUOTAS[abierto]} · {quienes(lista.length)}
          </h3>
          {lista.length === 0 ? (
            <p className="s-inicio-cuotas__ayuda" data-testid="inicio-cuotas-nadie">
              Nadie con cuota «{ROTULO_FRANJA_CUOTAS[abierto]}».
            </p>
          ) : (
            <ul className="s-inicio-cuotas__lista" aria-label={ROTULO_FRANJA_CUOTAS[abierto]}>
              {lista.map((a) => (
                <li key={a.alumnoId}>
                  <StudioButton
                    plano
                    variant="ghost"
                    className="s-inicio-cuotas__persona"
                    data-testid="inicio-cuotas-persona"
                    onClick={() => onSelectAlumno(a.alumnoId)}
                  >
                    {a.alumnoNombre}
                  </StudioButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
