import { createClient as createSupabaseAdminClient, type SupabaseClient } from "@supabase/supabase-js";
import { cacheLife, cacheTag } from "next/cache";
import { SUPABASE_URL } from "@/lib/supabase/env";
import { EJERCICIOS_DATASET_COLUMNS } from "@/services/ejercicios-columnas";
import type { Database, Ejercicio } from "@/types/database.types";

/**
 * ADR-007 T07 (GOZS-1545): biblioteca GLOBAL de ejercicios (`creado_por IS NULL`, ~825 filas)
 * servida desde la caché remota de Next.js 16.5 (`'use cache: remote'`).
 *
 * Solo entra a la caché lo que es igual para todos: filas sin dueño, sin datos de usuario y sin
 * filas protegidas por RLS de un entrenador. Los ejercicios propios (o en uso) los sigue leyendo el
 * navegador con su sesión y RLS, y los fusiona aparte (`fetchCatalogoEjercicios`).
 *
 * La lectura usa la clave de servicio solo en servidor y SIEMPRE filtra `creado_por IS NULL`. Sin
 * clave de servicio en el entorno devuelve null y el cliente cae a la lectura completa de siempre.
 */
export const TAG_CATALOGO_GLOBAL = "catalogo-ejercicios-global";
const PAGINA = 1000;

function clienteServicio(): SupabaseClient<Database> | null {
  const clave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!clave) return null;
  return createSupabaseAdminClient<Database>(SUPABASE_URL, clave, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Versión de la biblioteca global (cantidad + último `updated_at`, que mantiene un trigger): una
 * fila, sin caché. Es la clave de la caché remota: un cambio en el catálogo global la invalida sin
 * que el cliente pueda elegir claves arbitrarias.
 */
export async function versionCatalogoGlobal(): Promise<string | null> {
  const cliente = clienteServicio();
  if (!cliente) return null;
  const { data, count, error } = await cliente
    .from("ejercicios")
    .select("updated_at", { count: "exact" })
    .is("creado_por", null)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error || typeof count !== "number") throw new Error("versión del catálogo global ilegible");
  const ultima = (data as Array<{ updated_at?: string | null }> | null)?.[0]?.updated_at ?? "";
  return `${count}:${ultima}`;
}

/** Filas globales de la biblioteca para esa versión (lee la base solo si la versión es nueva). */
export async function leerCatalogoGlobal(version: string): Promise<Ejercicio[]> {
  "use cache: remote";
  cacheLife("days");
  cacheTag(TAG_CATALOGO_GLOBAL, `${TAG_CATALOGO_GLOBAL}:${version}`);

  const cliente = clienteServicio();
  if (!cliente) throw new Error("sin clave de servicio");
  const filas: Ejercicio[] = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await cliente
      .from("ejercicios")
      .select(EJERCICIOS_DATASET_COLUMNS)
      .is("creado_por", null)
      .order("nombre", { ascending: true })
      .range(desde, desde + PAGINA - 1);
    // Un error no se guarda en la caché: el throw descarta la entrada.
    if (error || !Array.isArray(data)) throw new Error("no se pudo leer el catálogo global");
    filas.push(...(data as unknown as Ejercicio[]));
    if (data.length < PAGINA) break;
  }
  return filas;
}
