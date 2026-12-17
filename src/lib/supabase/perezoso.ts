import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { vigilarCierreDeSesionRealtime } from "@/lib/realtime-lazy";

/**
 * ADR-007 T07 (GOZS-1545): acceso diferido al cliente de Supabase.
 *
 * Los módulos que se montan en el primer paint de `/studio` (armazón, stores, provider local-first)
 * no importan `@/lib/supabase/client` ni `@/lib/supabase/browser` de forma estática: piden el
 * cliente con `await obtenerSupabase()` dentro de sus funciones asíncronas. Así el SDK
 * (`@supabase/*`, ~250 KB) sale del JS inicial y se descarga en un chunk aparte la primera vez que
 * algo habla con la base. Es el mismo cliente memoizado de siempre (`client.ts`): misma sesión por
 * cookies, mismo `GoTrueClient`.
 */
export type ClienteSupabase = SupabaseClient<Database>;

type ModuloCliente = typeof import("@/lib/supabase/client");
type ModuloNavegador = typeof import("@/lib/supabase/browser");

let moduloCliente: ModuloCliente | null = null;
let cargaCliente: Promise<ModuloCliente> | null = null;
let moduloNavegador: ModuloNavegador | null = null;
let cargaNavegador: Promise<ModuloNavegador> | null = null;

/**
 * Una sola carga compartida por módulo: los `.then` corren en el orden en que se registraron (p. ej.
 * la identidad validada se publica antes de que una sección le pregunte a Auth quién es el usuario)
 * y, una vez cargado, cada pedido resuelve en una sola microtarea. Si el chunk no baja (sin señal),
 * la promesa rechaza y la próxima llamada lo reintenta.
 */
function cargar<T>(
  actual: T | null,
  enCurso: Promise<T> | null,
  importar: () => Promise<T>,
  guardar: (m: T | null, p: Promise<T> | null) => void,
): Promise<T> {
  if (actual) return Promise.resolve(actual);
  if (enCurso) return enCurso;
  const promesa = importar().then(
    (m) => {
      guardar(m, null);
      return m;
    },
    (e: unknown) => {
      guardar(null, null);
      throw e;
    },
  );
  guardar(null, promesa);
  return promesa;
}

export function obtenerSupabase(): Promise<ClienteSupabase> {
  return cargar(moduloCliente, cargaCliente, () => import("@/lib/supabase/client"), (m, p) => {
    moduloCliente = m;
    cargaCliente = p;
    // ADR-007 T07: con el SDK ya en memoria, un SIGNED_OUT cancela el Realtime diferido.
    if (m) vigilarCierreDeSesionRealtime(m.supabase);
  }).then((m) => m.supabase);
}

/**
 * El cliente si su módulo ya está cargado (cualquier pedido anterior lo trajo); null si todavía no.
 * Para escrituras «dispara y olvida» que no deben esperar un tick cuando el SDK ya está.
 */
export function supabaseSiCargado(): ClienteSupabase | null {
  return moduloCliente?.supabase ?? null;
}

/** `createClient()` de `browser.ts` si su módulo ya está cargado; null si todavía no. */
export function clienteNavegadorSiCargado(): ClienteSupabase | null {
  return moduloNavegador ? moduloNavegador.createClient() : null;
}

/** Igual que `createClient()` de `browser.ts`, cargado bajo demanda. */
export function obtenerClienteNavegador(): Promise<ClienteSupabase> {
  return cargar(moduloNavegador, cargaNavegador, () => import("@/lib/supabase/browser"), (m, p) => {
    moduloNavegador = m;
    cargaNavegador = p;
  }).then((m) => {
    const cliente = m.createClient();
    vigilarCierreDeSesionRealtime(cliente);
    return cliente;
  });
}
