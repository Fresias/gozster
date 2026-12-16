/**
 * ADR-007 T07 (GOZS-1545): difiere la suscripción a Realtime fuera del camino crítico de
 * hidratación usando `requestIdleCallback` (fallback `setTimeout`), con cancelación atómica en
 * unmount o `SIGNED_OUT` para no dejar WebSockets huérfanos.
 *
 * `conectar()` es quien carga el SDK (`import()` dinámico) y abre el canal: mientras no se llame,
 * ni `@supabase/realtime-js` ni el socket existen. Realtime es solo una señal de resync: un error
 * al conectar se ignora y la app sigue con su sincronización por foco/red.
 */

export interface CanalDesuscribible {
  desuscribir: () => void | Promise<void>;
}

export interface OpcionesRealtimeLazy {
  conectar: () => Promise<CanalDesuscribible> | CanalDesuscribible;
  /** Plazo máximo de `requestIdleCallback` antes de forzar el callback. */
  timeoutMs?: number;
  /** Demora del fallback cuando el navegador no ofrece `requestIdleCallback` (Safari). */
  fallbackDelayMs?: number;
}

/**
 * Corre `tarea` cuando el navegador queda ocioso (`requestIdleCallback`, fallback `setTimeout`).
 * Devuelve la cancelación: si llega antes, `tarea` no corre nunca.
 */
export function programarEnIdle(
  tarea: () => void,
  { timeoutMs = 2500, fallbackDelayMs = 1200 }: { timeoutMs?: number; fallbackDelayMs?: number } = {},
): () => void {
  if (typeof globalThis.requestIdleCallback === "function") {
    const id = globalThis.requestIdleCallback(() => tarea(), { timeout: timeoutMs });
    return () => {
      if (typeof globalThis.cancelIdleCallback === "function") globalThis.cancelIdleCallback(id);
    };
  }
  const timer = setTimeout(tarea, fallbackDelayMs);
  return () => clearTimeout(timer);
}

/** Programa la conexión diferida y devuelve el cleanup (idempotente). */
export function programarRealtimeResync(opciones: OpcionesRealtimeLazy): () => void {
  const { conectar, timeoutMs = 2500, fallbackDelayMs = 1200 } = opciones;

  let cancelado = false;
  let canalActivo: CanalDesuscribible | null = null;
  let cancelarIdle: (() => void) | null = null;

  const cerrar = (canal: CanalDesuscribible | null | undefined) => {
    if (!canal) return;
    try {
      void Promise.resolve(canal.desuscribir()).catch(() => {});
    } catch {
      // Cerrar un canal nunca rompe el unmount.
    }
  };

  const ejecutar = () => {
    cancelarIdle = null;
    if (cancelado) return;

    let pendiente: Promise<CanalDesuscribible> | CanalDesuscribible;
    try {
      pendiente = conectar();
    } catch {
      return;
    }
    void Promise.resolve(pendiente)
      .then((canal) => {
        if (cancelado) {
          cerrar(canal);
          return;
        }
        canalActivo = canal;
      })
      .catch(() => {
        // Realtime es solo señal oportunista de resync.
      });
  };

  cancelarIdle = programarEnIdle(ejecutar, { timeoutMs, fallbackDelayMs });

  return () => {
    if (cancelado) return;
    cancelado = true;
    cancelarIdle?.();
    cancelarIdle = null;
    const aCerrar = canalActivo;
    canalActivo = null;
    cerrar(aCerrar);
  };
}
