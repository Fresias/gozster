import type { FiltroActividad } from "@/lib/alumno-actividades";
import { crearCacheFresca, SECCION_STUDIO_FRESCURA_MS } from "@/lib/frescura";
import type { CohortePermanencia } from "@/lib/permanencia-cohorte";

/**
 * Última lectura de `obtener_permanencia_cohortes` por coach y por actividad del filtro de Métricas.
 * Volver a la sección dentro de la ventana de frescura de Studio (30 s) no repite la consulta, igual que
 * `metricasRetencionCache`. Vive en la memoria de la pestaña.
 */
export const permanenciaCohortesCache = crearCacheFresca<CohortePermanencia[]>(SECCION_STUDIO_FRESCURA_MS);

/** Clave de la caché: el coach y la actividad filtrada. Sin sesión no hay clave (no se guarda nada). */
export function clavePermanencia(userId: string | null | undefined, actividad: FiltroActividad): string | null {
  return userId ? `${userId}|${actividad}` : null;
}
