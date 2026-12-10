import { create } from "zustand";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";

/**
 * GOZS-1299: el dataset de Studio se trae una vez en el layout y se vuelca a los stores una sola vez.
 * Volver a una sección no lo vuelve a pedir ni pisa con la foto del servidor lo que el entrenador
 * cambió mientras tanto (los stores son la fuente viva). `router.refresh()` trae un dataset nuevo
 * (otro objeto) y ese sí se vuelve a volcar.
 */
let ultimoHidratado: LiveSupabaseDataset | null = null;

/**
 * Lo que el dataset trae y el store de Studio no guarda (plantillas compartidas, staff, identidad,
 * errores): la Biblioteca lo lee y lo cambia acá, así sobrevive al cambio de sección.
 */
export const useRestoDatasetStudio = create<{ resto: LiveSupabaseDataset | null }>(() => ({ resto: null }));

/** true si este dataset ya está en los stores y el store de Studio sigue vivo (no se reinició). */
export function datasetYaHidratado(dataset: LiveSupabaseDataset | null | undefined): boolean {
  return (
    dataset != null &&
    dataset === ultimoHidratado &&
    useCoachStudioStore.getState().isLiveDatabase &&
    useRestoDatasetStudio.getState().resto !== null
  );
}

/** Vuelca el dataset a los stores; con el mismo objeto no hace nada (devuelve false). */
export function hidratarStudioUnaVez(dataset: LiveSupabaseDataset): boolean {
  if (datasetYaHidratado(dataset)) return false;
  ultimoHidratado = dataset;
  useCoachStudioStore.setState({
    alumnos: dataset.alumnos || [],
    planes: dataset.planes || [],
    dias: dataset.dias || [],
    ejerciciosEnRutina: dataset.ejerciciosEnRutina || [],
    ejercicios: dataset.ejercicios || [],
    contrataciones: dataset.contrataciones || [],
    estadosAlumno: dataset.estadosAlumno,
    alumnoActividades: dataset.alumnoActividades || [],
    historialCargas: {},
    sustituciones: [],
    isLiveDatabase: true,
    datasetError: dataset.datasetError ?? null,
    planesError: dataset.planesError ?? null,
  });
  useRestoDatasetStudio.setState({ resto: dataset });
  useCobrosStore.getState().hydrateFromLiveDataset(dataset);
  // GOZS-1276: el SSR no trae días/ejercicios; se piden una vez, después del primer render.
  if (dataset.arbolRutinasPendiente) {
    void useCoachStudioStore.getState().cargarArbolRutinas();
  }
  return true;
}
