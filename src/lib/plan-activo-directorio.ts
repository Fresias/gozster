import type { PlanEntrenamiento } from "@/types/database.types";

type PlanActivoVista = { id: string; nombre: string } | null | undefined;

/**
 * GOZS-1561: rutina vigente de un alumno en el directorio de /studio.
 * Los planes del store se cargan diferidos (ADR-007 T05b): mientras `planesPendientes`, la fuente es
 * `plan_activo` de la fila de `vista_alumnos` (proyección `directorio_alumnos_resumen`). Con los planes
 * ya cargados manda el store, que refleja lo que el entrenador cambió en esta sesión.
 */
export function planActivoDirectorio(
  alumno: { id: string; plan_activo?: PlanActivoVista },
  planes: readonly PlanEntrenamiento[],
  planesPendientes: boolean,
): PlanEntrenamiento | { id: string; nombre: string } | null {
  const delStore = planes.find((p) => p.alumno_id === alumno.id && p.estado === "ACTIVO");
  if (delStore) return delStore;
  return planesPendientes ? (alumno.plan_activo ?? null) : null;
}
