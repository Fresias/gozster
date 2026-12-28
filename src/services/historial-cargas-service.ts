import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database, RegistroSerie, RegistroSesion } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

/**
 * Historial de cargas real de un alumno para la ficha del Coach (GOZS-1095, B1).
 * Sesiones + series (con nombre de ejercicio) desde Supabase; RLS limita a los
 * alumnos del coach. Devuelve `null` si falla la lectura (el llamador conserva lo cacheado).
 */
export async function fetchHistorialCargasAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<HistoricalLoadEntry[] | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("*, registro_series(*, ejercicios(nombre))")
      .eq("alumno_id", alumnoId)
      .order("fecha", { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) return null;
    type SerieConEjercicio = RegistroSerie & { ejercicios: { nombre: string } | null };
    return (data as unknown as (RegistroSesion & { registro_series: SerieConEjercicio[] | null })[]).map(
      ({ registro_series, ...sesion }) => ({
        sesion: sesion as RegistroSesion,
        series: (registro_series ?? [])
          .map(({ ejercicios, ...serie }) => ({ ...serie, ejercicioNombre: ejercicios?.nombre ?? "Ejercicio" }))
          .sort((a, b) => a.numero_serie - b.numero_serie),
      }),
    );
  } catch {
    return null;
  }
}
