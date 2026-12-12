// GOZS-1436 (T-03): duración de cada llamada a Supabase desde el servidor de Studio.
// El dataset viaja en streaming (se resuelve después del primer byte), así que la duración va al log
// de la función con el prefijo fijo `[perf]`. Solo se nombra el recurso: nunca la query ni ids.

/** `rest:<tabla>`, `rpc:<función>`, `auth:<endpoint>`, `storage` u `otro`. */
export function recursoSupabase(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return "otro";
  }
  const [, servicio, , primero, segundo] = pathname.split("/");
  if (servicio === "rest") return primero === "rpc" ? `rpc:${segundo ?? ""}` : `rest:${primero ?? ""}`;
  if (servicio === "auth") return `auth:${primero ?? ""}`;
  if (servicio === "storage") return "storage";
  return "otro";
}

function urlDe(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const ms = (desde: number) => Math.round((performance.now() - desde) * 10) / 10;

/** Envuelve `fetch` y escribe `[perf] studio:<etiqueta> <recurso> <ms>ms status=<código|error>`. */
export function crearFetchMedido(etiqueta: string, base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const recurso = recursoSupabase(urlDe(input));
    const inicio = performance.now();
    try {
      const res = await base(input, init);
      console.info(`[perf] studio:${etiqueta} ${recurso} ${ms(inicio)}ms status=${res.status}`);
      return res;
    } catch (error) {
      console.info(`[perf] studio:${etiqueta} ${recurso} ${ms(inicio)}ms status=error`);
      throw error;
    }
  };
}

/** Mide una promesa (para `Server-Timing`): devuelve el resultado y la duración en ms. */
export async function medir<T>(trabajo: () => PromiseLike<T>): Promise<{ valor: T; ms: number }> {
  const inicio = performance.now();
  const valor = await trabajo();
  return { valor, ms: ms(inicio) };
}
