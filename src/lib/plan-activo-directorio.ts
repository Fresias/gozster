import type { PlanEntrenamiento } from "@/types/database.types";

type PlanActivoVista = { id: string; nombre: string } | null | undefined;

/**
 * GOZS-1561: rutina vigente de un alumno en el directorio de /studio.
 * El store solo tiene algunos planes: se cargan diferidos (ADR-007 T05b) y únicamente los de la
 * primera página de alumnos y los creados por el usuario. Por eso:
 *   1. Un plan ACTIVO del alumno en el store manda (refleja lo asignado en esta sesión).
 *   2. Si no, vale `plan_activo` de la fila de `vista_alumnos` (proyección), salvo que el store tenga
 *      ese mismo plan y ya no esté ACTIVO (se finalizó o archivó en esta sesión).
 */
export function planActivoDirectorio(
  alumno: { id: string; plan_activo?: PlanActivoVista },
  planes: readonly PlanEntrenamiento[],
): PlanEntrenamiento | { id: string; nombre: string } | null {
  const delStore = planes.find((p) => p.alumno_id === alumno.id && p.estado === "ACTIVO");
  if (delStore) return delStore;
  const deLaFila = alumno.plan_activo ?? null;
  if (!deLaFila) return null;
  const conocido = planes.find((p) => p.id === deLaFila.id);
  return conocido && conocido.estado !== "ACTIVO" ? null : deLaFila;
}
