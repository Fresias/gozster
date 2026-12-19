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

/** Cleanups de los canales programados (pendientes o abiertos), para cerrarlos al salir de la sesión. */
const programados = new Set<() => void>();

/**
 * Cancela todo Realtime diferido: lo pendiente no llega a conectar y lo abierto se cierra. Lo llaman
 * `cerrarSesion()` y el `SIGNED_OUT` de Auth (sesión vencida o cerrada en otra pestaña).
 */
export function cancelarRealtimeDiferido(): void {
  for (const cancelar of [...programados]) cancelar();
  for (const alCancelar of [...oyentesCancelacion]) {
    try {
      alCancelar();
    } catch {
      // Un oyente que falla no impide cerrar el resto.
    }
  }
}

/** Oyentes del cierre de Realtime (p. ej. el administrador de canales del alumno, OPT-18). */
const oyentesCancelacion = new Set<() => void>();

/** Registra `alCancelar` para que corra en cada `cancelarRealtimeDiferido()` (logout o `SIGNED_OUT`). */
export function alCancelarRealtimeDiferido(alCancelar: () => void): () => void {
  oyentesCancelacion.add(alCancelar);
  return () => oyentesCancelacion.delete(alCancelar);
}

interface ClienteConAuth {
  auth?: { onAuthStateChange?: (cb: (evento: string) => void) => unknown } | null;
}
const authVigiladas = new WeakSet<object>();

/** Escucha `SIGNED_OUT` en ese cliente (una vez por instancia de Auth) y cancela Realtime diferido. */
export function vigilarCierreDeSesionRealtime(cliente: ClienteConAuth | null | undefined): void {
  const auth = cliente?.auth;
  if (!auth || typeof auth.onAuthStateChange !== "function" || authVigiladas.has(auth)) return;
  authVigiladas.add(auth);
  try {
    auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") cancelarRealtimeDiferido();
    });
  } catch {
    // Sin Auth utilizable no hay sesión que vigilar.
  }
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

  const cleanup = () => {
    if (cancelado) return;
    cancelado = true;
    programados.delete(cleanup);
    cancelarIdle?.();
    cancelarIdle = null;
    const aCerrar = canalActivo;
    canalActivo = null;
    cerrar(aCerrar);
  };
  programados.add(cleanup);
  return cleanup;
}
