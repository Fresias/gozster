import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/env";

// ADR-007 T07: las constantes viven en `env.ts` (sin SDK); se reexportan por compatibilidad.
export { SUPABASE_ANON_KEY, SUPABASE_URL };

let browserClient: SupabaseClient<Database> | undefined;

/**
 * Cliente de Supabase para Componentes Cliente ("use client").
 * La sesión se persiste en cookies (no en localStorage) para que el middleware
 * y los Server Components puedan leer el mismo JWT y aplicar RLS en SSR.
 * Se memoiza para no instanciar múltiples GoTrueClient en el navegador.
 */
export function createClient(): SupabaseClient<Database> {
  if (!browserClient) {
    browserClient = createBrowserClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return browserClient;
}
