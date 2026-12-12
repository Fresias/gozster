"use client";

import * as React from "react";
import { RankingFuncional } from "@/components/coach/ranking-funcional";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Clase } from "@/types/database.types";
import type { ReservaAgenda } from "@/store/use-clases-store";
import { ConDatos, useDatos } from "./base";

interface Props {
  initialClaseId?: string;
  initialEjercicioId?: string;
  clases: Clase[];
  reservas: Omit<ReservaAgenda, "alumno_nombre">[];
  initialSyncError: string | null;
}

/**
 * GOZS-1408: Ranking usa los alumnos del dataset del layout y el catálogo de ejercicios que ya tiene
 * el store de Studio (no los relee en cada visita). El nombre de cada inscripto sale de esos alumnos.
 */
function Ranking({ reservas, ...props }: Props) {
  const { dataset } = useDatos();
  const alumnosStore = useCoachStudioStore((s) => s.alumnos);
  const ejerciciosStore = useCoachStudioStore((s) => s.ejercicios);
  const alumnos = alumnosStore.length > 0 ? alumnosStore : dataset.alumnos;
  const ejercicios = ejerciciosStore.length > 0 ? ejerciciosStore : dataset.ejercicios;

  const reservasConNombre = React.useMemo<ReservaAgenda[]>(() => {
    const nombres = new Map(alumnos.map((a) => [a.id, a.nombre_completo]));
    return reservas.map((r) => ({ ...r, alumno_nombre: nombres.get(r.alumno_id) || "Alumno" }));
  }, [reservas, alumnos]);

  return (
    <RankingFuncional
      {...props}
      alumnosDisponibles={alumnos}
      ejerciciosDisponibles={ejercicios}
      clasesDisponibles={props.clases}
      reservasDisponibles={reservasConNombre}
      isLiveMode={true}
    />
  );
}

export function RankingFuncionalStudio(props: Props) {
  return (
    <ConDatos>
      <Ranking {...props} />
    </ConDatos>
  );
}
