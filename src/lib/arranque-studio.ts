import { programarEnIdle } from "@/lib/realtime-lazy";

/**
 * ADR-007 T07 (GOZS-1545, alcance ampliado): el arranque de `/studio` hace UN solo viaje,
 * `sync_studio`, en background. Las lecturas secundarias de Inicio y del armazón (molestias, KPIs,
 * estancados, clases de hoy, badges del chat, «también entrena», catálogo) esperan a que ese viaje
 * termine y se piden después, cuando el navegador queda ocioso: no compiten con él.
 *
 * - `StudioLocalFirstProvider` arma la puerta en su primer render y la abre cuando el primer
 *   `sync_studio` termina (bien, con error o sin sesión). Un tope de seguridad la abre igual.
 * - Sin el proveedor (otras rutas, tests) la puerta está abierta: las tareas corren en el acto.
 * - Una vez abierta queda abierta: volver a Inicio no vuelve a esperar.
 */
const TOPE_SEGURIDAD_MS = 8_000;

let abierta = true;
let tope: ReturnType<typeof setTimeout> | null = null;
let cancelarIdle: (() => void) | null = null;
const pendientes = new Set<() => void>();

function correrPendientes(): void {
  cancelarIdle = null;
  const tareas = [...pendientes];
  pendientes.clear();
  for (const tarea of tareas) {
    try {
      tarea();
    } catch {
      // Una lectura secundaria que falla no frena a las demás.
    }
  }
}

/** La cierra hasta que termine el primer `sync_studio` (idempotente). */
export function armarArranqueStudio(): void {
  if (!abierta) return;
  abierta = false;
  tope = setTimeout(abrirArranqueStudio, TOPE_SEGURIDAD_MS);
}

/** Abre la puerta: lo pendiente corre en el próximo idle. */
export function abrirArranqueStudio(): void {
  if (tope) clearTimeout(tope);
  tope = null;
  if (abierta) return;
  abierta = true;
  if (pendientes.size > 0) cancelarIdle = programarEnIdle(correrPendientes);
}

/** true mientras el arranque sigue esperando a `sync_studio`. */
export function arranqueStudioEnCurso(): boolean {
  return !abierta;
}

/**
 * Corre `tarea` ya si el arranque terminó; si no, después de `sync_studio` y en idle. Devuelve la
 * cancelación (unmount antes de que corra).
 */
export function despuesDelArranqueStudio(tarea: () => void): () => void {
  if (abierta && !cancelarIdle) {
    tarea();
    return () => {};
  }
  pendientes.add(tarea);
  return () => {
    pendientes.delete(tarea);
  };
}

/** Solo para tests y cambio de cuenta: vuelve al estado inicial (abierta, sin pendientes). */
export function reiniciarArranqueStudio(): void {
  if (tope) clearTimeout(tope);
  tope = null;
  cancelarIdle?.();
  cancelarIdle = null;
  pendientes.clear();
  abierta = true;
}
