"use client";

import * as React from "react";
import { RankingFuncional } from "@/components/coach/ranking-funcional";
import { RankingMovil } from "@/components/coach/ranking-movil";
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

// GOZS-1588: en el celular (< 768 px, el mismo corte que el armazón de Studio) va la versión móvil del
// mockup aprobado; desde 768 px la web de siempre. Se monta una sola: las dos comparten store y `data-testid`.
// En el servidor (y en la primera pintura) se elige la web, como el armazón.
// Sin `matchMedia` (entorno sin pantalla) se queda la web.
let consultaMovil: MediaQueryList | null = null;
const anchoMovil = (): MediaQueryList | null =>
  (consultaMovil ??= globalThis.matchMedia?.("(max-width: 767px)") ?? null);
function suscribirAnchoMovil(cambio: () => void) {
  const mq = anchoMovil();
  mq?.addEventListener?.("change", cambio);
  return () => mq?.removeEventListener?.("change", cambio);
}
export function useEsAnchoMovil(): boolean {
  return React.useSyncExternalStore(
    suscribirAnchoMovil,
    () => anchoMovil()?.matches ?? false,
    () => false,
  );
}

/**
 * GOZS-1408: Ranking usa los alumnos del dataset del layout y el catálogo de ejercicios que ya tiene
 * el store de Studio (no los relee en cada visita). El nombre de cada inscripto sale de esos alumnos.
 */
function Ranking(props: Props) {
  const { dataset } = useDatos();
  const alumnosStore = useCoachStudioStore((s) => s.alumnos);
  const ejerciciosStore = useCoachStudioStore((s) => s.ejercicios);
  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const hayMasAlumnosDirectorio = useCoachStudioStore((s) => s.hayMasAlumnosDirectorio);
  const alumnos = alumnosStore.length > 0 ? alumnosStore : dataset.alumnos;
  const ejercicios = ejerciciosStore.length > 0 ? ejerciciosStore : dataset.ejercicios;

  // ADR-007 T05b: reacciona también a la hidratación diferida de `StudioDatosProvider` en carga fría.
  React.useEffect(() => {
    if (!isLiveDatabase) return;
    if (alumnosStore.length === 0 || hayMasAlumnosDirectorio) {
      void useCoachStudioStore.getState().asegurarAlumnosDirectorio();
    }
  }, [isLiveDatabase, alumnosStore.length, hayMasAlumnosDirectorio]);

  const esMovil = useEsAnchoMovil();
  if (esMovil) {
    return (
      <RankingMovil
        vistaInicial={props.vistaInicial}
        initialSyncError={props.initialSyncError}
        alumnosDisponibles={alumnos}
        ejerciciosDisponibles={ejercicios}
        clasesDisponibles={props.clases}
        isLiveMode={true}
      />
    );
  }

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
    <ConDatos titulo="Ranking" sinMarcador>
      <Ranking {...props} />
    </ConDatos>
  );
}
