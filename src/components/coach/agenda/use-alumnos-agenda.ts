"use client";

import * as React from "react";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

export type AlumnosAgenda = ReturnType<typeof useAlumnosAgenda>;

/** Alumnos que se pueden anotar; pide las páginas del directorio que falten. */
export function useAlumnosAgenda(alumnosDisponibles?: Perfil[]) {
  const studioAlumnos = useCoachStudioStore((s) => s.alumnos);
  const studioLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const hayMasAlumnosDirectorio = useCoachStudioStore((s) => s.hayMasAlumnosDirectorio);

  // ADR-007 T05b: si Agenda monta en modo real sin alumnos precargados o con directorio paginado
  // (`hayMasAlumnosDirectorio`, >50 alumnos aunque ya haya página 1 en `alumnosDisponibles`),
  // carga las páginas faltantes vía `vista_alumnos` sin arrays vacíos silenciosos.
  React.useEffect(() => {
    if (!studioLiveDatabase) return;
    const sinAlumnos = (!alumnosDisponibles || alumnosDisponibles.length === 0) && studioAlumnos.length === 0;
    if (sinAlumnos || hayMasAlumnosDirectorio) {
      void useCoachStudioStore.getState().asegurarAlumnosDirectorio();
    }
  }, [studioLiveDatabase, alumnosDisponibles, studioAlumnos.length, hayMasAlumnosDirectorio]);

  const listaAlumnos = React.useMemo(() => {
    const baseAlumnos =
      alumnosDisponibles && alumnosDisponibles.length > 0 ? alumnosDisponibles : studioAlumnos;
    const unicos = new Map<string, (typeof baseAlumnos)[0]>();
    for (const a of baseAlumnos) {
      if (!unicos.has(a.id)) unicos.set(a.id, a);
    }
    return [...unicos.values()].sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo));
  }, [alumnosDisponibles, studioAlumnos]);

  return { studioAlumnos, studioLiveDatabase, listaAlumnos };
}
