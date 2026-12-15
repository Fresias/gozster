"use client";

import * as React from "react";
import { RankingFuncional } from "@/components/coach/ranking-funcional";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Clase } from "@/types/database.types";
import type { VistaRanking } from "@/lib/ranking-prs";
import { ConDatos, useDatos } from "./base";

interface Props {
  initialClaseId?: string;
  initialEjercicioId?: string;
  clases: Clase[];
  /** GOZS-1448: primera página de `vista_ranking` de la clase a la vista (inscriptos y marcas). */
  vistaInicial: { claseId: string | null; ejercicioId: string | null; vista: VistaRanking } | null;
  initialSyncError: string | null;
}

/**
 * GOZS-1408: Ranking usa los alumnos del dataset del layout y el catálogo de ejercicios que ya tiene
 * el store de Studio (no los relee en cada visita). El nombre de cada inscripto sale de esos alumnos.
 */
function Ranking(props: Props) {
  const { dataset } = useDatos();
  const alumnosStore = useCoachStudioStore((s) => s.alumnos);
  const ejerciciosStore = useCoachStudioStore((s) => s.ejercicios);
  const alumnos = alumnosStore.length > 0 ? alumnosStore : dataset.alumnos;
  const ejercicios = ejerciciosStore.length > 0 ? ejerciciosStore : dataset.ejercicios;

  React.useEffect(() => {
    void useCoachStudioStore.getState().asegurarAlumnosDirectorio();
  }, []);

  return (
    <RankingFuncional
      {...props}
      alumnosDisponibles={alumnos}
      ejerciciosDisponibles={ejercicios}
      clasesDisponibles={props.clases}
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
