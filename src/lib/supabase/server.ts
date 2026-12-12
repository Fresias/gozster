import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { io } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase/browser";
import { crearFetchMedido } from "@/lib/perf-supabase";

/**
 * Cliente de Supabase para Server Components, Server Actions y Route Handlers.
 * Lee la sesión desde las cookies de la request, de modo que PostgREST recibe el
 * JWT del usuario autenticado y aplica Row Level Security sobre sus propios datos.
 * GOZS-1436: con `medir`, cada llamada a Supabase deja una línea `[perf]` con su duración.
 */
export async function createClient(opciones?: { medir?: string }): Promise<SupabaseClient<Database>> {
  const cookieStore = await cookies();
  // GOZS-1444: supabase-js lee la hora (`Date.now()`) al validar la sesión. Con cacheComponents esa
  // lectura tiene que ocurrir en el render del pedido, no en el prerender: `io()` lo marca.
  await io();

  return createServerClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    ...(opciones?.medir ? { global: { fetch: crearFetchMedido(opciones.medir) } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Invocado desde un Server Component (cookies de solo lectura):
          // el refresco de sesión lo resuelve el middleware en cada request.
        }
      },
    },
  });
}
