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

/** Programa la conexión diferida y devuelve el cleanup (idempotente). */
export function programarRealtimeResync(opciones: OpcionesRealtimeLazy): () => void {
  const { conectar, timeoutMs = 2500, fallbackDelayMs = 1200 } = opciones;

  let cancelado = false;
  let canalActivo: CanalDesuscribible | null = null;
  let idleId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const cerrar = (canal: CanalDesuscribible | null | undefined) => {
    if (!canal) return;
    try {
      void Promise.resolve(canal.desuscribir()).catch(() => {});
    } catch {
      // Cerrar un canal nunca rompe el unmount.
    }
  };

  const ejecutar = () => {
    idleId = null;
    timerId = null;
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

  if (typeof globalThis.requestIdleCallback === "function") {
    idleId = globalThis.requestIdleCallback(ejecutar, { timeout: timeoutMs });
  } else {
    timerId = setTimeout(ejecutar, fallbackDelayMs);
  }

  return () => {
    if (cancelado) return;
    cancelado = true;
    if (idleId !== null && typeof globalThis.cancelIdleCallback === "function") {
      globalThis.cancelIdleCallback(idleId);
    }
    idleId = null;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    const aCerrar = canalActivo;
    canalActivo = null;
    cerrar(aCerrar);
  };
}
