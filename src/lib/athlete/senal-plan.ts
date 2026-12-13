import { supabase } from "@/lib/supabase/client";

/**
 * GOZS-1443 (T-13, ADR-006): Realtime como señal de «tu plan cambió».
 *
 * Un solo canal por alumno sobre `planes_entrenamiento` (INSERT y UPDATE) filtrado por su `alumno_id`.
 * El evento no trae datos: solo avisa, y quien escucha resincroniza con `sync_alumno` (T-12). Cada
 * `guardar_rutina` toca la fila del plan (y su `updated_at`), así que no hace falta un canal por tabla
 * del árbol. Una edición puede disparar varios eventos seguidos (versión nueva: UPDATE de la anterior
 * e INSERT de la nueva): se agrupan en un aviso con un retardo corto.
 *
 * Usa el cliente compartido de Supabase, que multiplexa todos los canales en la conexión de Realtime
 * que Athlete ya abre (chat y clases).
 */

/** Ventana para agrupar la ráfaga de eventos de un mismo guardado en un solo aviso. */
export const SENAL_PLAN_RETARDO_MS = 800;

let cerrarActiva: (() => void) | null = null;
/**
 * realtime-js deduplica por topic: mientras el servidor no confirma el `leave` del canal anterior
 * (1 RTT, hasta 10 s con mala señal), `channel()` con el mismo nombre devuelve ese canal en `leaving`,
 * descarta los `.on()` nuevos y no hace join. Volver a Inicio en esa ventana dejaba la señal muerta:
 * cada suscripción usa un topic propio.
 */
let secuencia = 0;

/**
 * Escucha los cambios del plan de `alumnoId` y llama a `alCambiar` una vez por ráfaga. Devuelve la
 * función que cierra el canal (salir de Inicio). Sin Realtime disponible no hace nada.
 */
export function suscribirSenalPlan(
  alumnoId: string,
  alCambiar: () => void,
  retardoMs: number = SENAL_PLAN_RETARDO_MS,
): () => void {
  if (typeof supabase?.channel !== "function") return () => {};
  cerrarActiva?.();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let cerrado = false;
  const filtro = `alumno_id=eq.${alumnoId}`;
  const alEvento = (payload: unknown) => {
    if (cerrado) return;
    // El filtro lo aplica el servidor; esto solo descarta un evento ajeno si alguna vez llegara.
    const filas = payload as { new?: { alumno_id?: unknown } | null; old?: { alumno_id?: unknown } | null } | null;
    const dueno = filas?.new?.alumno_id ?? filas?.old?.alumno_id;
    if (dueno !== undefined && dueno !== alumnoId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!cerrado) alCambiar();
    }, retardoMs);
  };

  const canal = supabase
    .channel(`plan-alumno-${alumnoId}-${++secuencia}`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "planes_entrenamiento", filter: filtro }, alEvento)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "planes_entrenamiento", filter: filtro }, alEvento)
    .subscribe();

  const cerrar = () => {
    if (cerrado) return;
    cerrado = true;
    if (timer) clearTimeout(timer);
    timer = null;
    if (cerrarActiva === cerrar) cerrarActiva = null;
    if (typeof supabase?.removeChannel === "function") void supabase.removeChannel(canal);
  };
  cerrarActiva = cerrar;
  return cerrar;
}

/** Cierra el canal abierto, si lo hay (cerrar sesión). */
export function cerrarSenalPlan(): void {
  cerrarActiva?.();
}
