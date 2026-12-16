// URL y clave anon publicable: compartidas por el cliente de navegador, el de servidor y el middleware.
// No se permite fallback por defecto para evitar conectar producción a otro entorno por error.
// ADR-007 T07 (GOZS-1545): viven aparte de `browser.ts` para que leerlas no arrastre el SDK de
// Supabase al bundle inicial de `/studio`.
const envSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const envSupabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

if (!envSupabaseUrl) {
  throw new Error(
    "Falta la variable de entorno NEXT_PUBLIC_SUPABASE_URL. Configurala antes de compilar o ejecutar la aplicación.",
  );
}

if (!envSupabaseAnonKey) {
  throw new Error(
    "Falta la variable de entorno NEXT_PUBLIC_SUPABASE_ANON_KEY. Configurala antes de compilar o ejecutar la aplicación.",
  );
}

export const SUPABASE_URL: string = envSupabaseUrl;
export const SUPABASE_ANON_KEY: string = envSupabaseAnonKey;
