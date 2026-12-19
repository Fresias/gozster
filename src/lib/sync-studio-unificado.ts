/**
 * GOZS-1664: un solo viaje a `sync_studio` por ráfaga. Al cargar `/studio` salían 15 llamadas casi
 * seguidas (montaje, cambio de ruta, foco de la pestaña, secciones): cada una cuesta ~37 ms de BD
 * para devolver casi nada. Todos los pedidos pasan por acá:
 *
 * - Con un pedido en vuelo con las mismas versiones, el siguiente reutiliza esa promesa.
 * - Hasta `VENTANA_UNIFICACION_MS` después de una respuesta buena, un pedido con las mismas
 *   versiones recibe esa respuesta sin otro viaje (cambio de ruta o foco dentro de la ventana).
 * - `fresco` (tras una escritura o `forzar`) nunca reutiliza: si hay uno en vuelo con las mismas
 *   versiones, lo espera y sale después, así trae lo que la escritura cambió.
 * - Con otras versiones sale un viaje propio: la respuesta depende de lo que el que pide ya tiene.
 * - Un error no se guarda: el próximo pedido vuelve a intentar.
 * - El estado es por instancia de cliente (en la app hay uno solo).
 */

export const VENTANA_UNIFICACION_MS = 2_000;

export interface RespuestaRpcSyncStudio {
  data: unknown;
  error: { message: string } | null;
}

interface ClienteRpcSyncStudio {
  rpc: (nombre: "sync_studio", args: { p_versiones: never }) => PromiseLike<RespuestaRpcSyncStudio>;
}

interface Entrada {
  promesa: Promise<RespuestaRpcSyncStudio>;
  /** `null` mientras está en vuelo; después, cuándo llegó la respuesta buena. */
  resueltaEn: number | null;
}

let entradasPorCliente = new WeakMap<object, Map<string, Entrada>>();
let generacion = 0;

function entradasDe(cliente: object): Map<string, Entrada> {
  let entradas = entradasPorCliente.get(cliente);
  if (!entradas) {
    entradas = new Map();
    entradasPorCliente.set(cliente, entradas);
  }
  return entradas;
}

function claveVersiones(versiones: Record<string, unknown> | null | undefined): string {
  if (!versiones) return "null";
  return JSON.stringify(Object.keys(versiones).sort().map((k) => [k, versiones[k] ?? null]));
}

/** Olvida pedidos en vuelo y respuestas recientes (cambio de cuenta, cierre de sesión, tests). */
export function olvidarSyncStudioUnificado(): void {
  generacion += 1;
  entradasPorCliente = new WeakMap();
}

export function pedirSyncStudio(
  cliente: ClienteRpcSyncStudio,
  versiones: Record<string, unknown> | null | undefined,
  opciones?: { fresco?: boolean },
): Promise<RespuestaRpcSyncStudio> {
  const entradas = entradasDe(cliente);
  const clave = claveVersiones(versiones);
  const previa = entradas.get(clave);
  const ahora = Date.now();

  if (previa && !opciones?.fresco) {
    if (previa.resueltaEn === null) return previa.promesa;
    if (ahora - previa.resueltaEn < VENTANA_UNIFICACION_MS) return previa.promesa;
  }

  const miGeneracion = generacion;
  const esperar = previa && previa.resueltaEn === null ? previa.promesa.catch(() => undefined) : null;
  const entrada: Entrada = { promesa: null as unknown as Promise<RespuestaRpcSyncStudio>, resueltaEn: null };
  entrada.promesa = (async () => {
    if (esperar) await esperar;
    return cliente.rpc("sync_studio", { p_versiones: (versiones ?? null) as never });
  })().then(
    (res) => {
      if (miGeneracion === generacion && entradas.get(clave) === entrada) {
        if (res.error || !res.data) entradas.delete(clave);
        else entrada.resueltaEn = Date.now();
      }
      return res;
    },
    (err: unknown) => {
      if (miGeneracion === generacion && entradas.get(clave) === entrada) entradas.delete(clave);
      throw err;
    },
  );
  entradas.set(clave, entrada);
  return entrada.promesa;
}
