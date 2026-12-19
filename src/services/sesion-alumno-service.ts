import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_INACTIVIDAD_SESION_MS } from "@/lib/athlete/sesion-vigencia";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database, MotivoCambioDia, RegistroSerie } from "@/types/database.types";

/**
 * Lecturas de sesiones del alumno (Athlete App). Salieron de `alumnos-service` (GOZS-1664): Turbopack
 * deja en un módulo compartido todo export usado en alguna ruta, y estas pesaban en el JS inicial de /studio.
 */

export interface SesionFechaResumen {
  id: string;
  dia_id: string | null;
  fecha: string;
}

/**
 * Consulta no bloqueante de las últimas sesiones del alumno en `registro_sesiones`
 * para hidratar la racha semanal multi-dispositivo desde Supabase.
 * Devuelve `null` si falla la lectura o no hay conexión (preservando caché local).
 */
export async function fetchSesionesRecientesAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<SesionFechaResumen[] | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("id, dia_id, fecha")
      .eq("alumno_id", alumnoId)
      .eq("estado", "COMPLETADA")
      .order("fecha", { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return null;
    return data
      .filter(
        (r): r is { id: string; dia_id: string | null; fecha: string } =>
          Boolean(r && typeof r.id === "string" && typeof r.fecha === "string"),
      )
      .map((r) => ({ id: r.id, dia_id: r.dia_id ?? null, fecha: r.fecha }));
  } catch {
    return null;
  }
}

export interface SesionEnCursoRemota {
  id: string;
  dia_id: string | null;
  dia_sugerido_id: string | null;
  motivo_cambio_dia: MotivoCambioDia | null;
  fecha: string;
  series: RegistroSerie[];
}

/**
 * De las filas `EN_CURSO` del alumno (con `registro_series`), la más reciente con al menos 1 serie
 * completada y < 3 h de inactividad. La usan la lectura directa y el bloque `sesiones` de
 * `sync_alumno` (GOZS-1442), así la regla de vigencia vive en un solo lugar.
 */
export function elegirSesionEnCursoVigente(
  filas: readonly unknown[],
  ahoraMs: number = Date.now(),
): SesionEnCursoRemota | null {
  type FilaRemota = {
    id?: unknown;
    dia_id?: unknown;
    dia_sugerido_id?: unknown;
    motivo_cambio_dia?: unknown;
    fecha?: unknown;
    registro_series?: RegistroSerie[] | null;
  };

  for (const row of filas as FilaRemota[]) {
    if (typeof row?.id !== "string" || typeof row.fecha !== "string") continue;
    const seriesCompletadas = (row.registro_series ?? [])
      .filter((s) => s && s.completada !== false)
      .sort((a, b) => a.numero_serie - b.numero_serie);
    if (seriesCompletadas.length === 0) continue;

    let ultimaActividadMs = Date.parse(row.fecha);
    for (const s of seriesCompletadas) {
      const ts = Date.parse(s.updated_at || s.created_at || "");
      if (Number.isFinite(ts) && (!Number.isFinite(ultimaActividadMs) || ts > ultimaActividadMs)) {
        ultimaActividadMs = ts;
      }
    }
    if (Number.isFinite(ultimaActividadMs) && ahoraMs - ultimaActividadMs >= MAX_INACTIVIDAD_SESION_MS) {
      continue;
    }

    return {
      id: row.id,
      dia_id: typeof row.dia_id === "string" ? row.dia_id : null,
      dia_sugerido_id: typeof row.dia_sugerido_id === "string" ? row.dia_sugerido_id : null,
      motivo_cambio_dia: (row.motivo_cambio_dia as MotivoCambioDia | null) ?? null,
      fecha: row.fecha,
      series: seriesCompletadas,
    };
  }
  return null;
}

/**
 * Busca la sesión `EN_CURSO` vigente más reciente del alumno en Supabase (con al menos
 * 1 serie completada y < 3 h de inactividad) para retomarla desde un contexto limpio.
 * Devuelve `null` si no hay ninguna vigente o si falla la lectura.
 */
export async function fetchSesionEnCursoAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
  ahoraMs: number = Date.now(),
): Promise<SesionEnCursoRemota | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("id, dia_id, dia_sugerido_id, motivo_cambio_dia, fecha, registro_series(*)")
      .eq("alumno_id", alumnoId)
      .eq("estado", "EN_CURSO")
      .order("fecha", { ascending: false })
      .limit(5);
    if (error || !Array.isArray(data)) return null;
    return elegirSesionEnCursoVigente(data, ahoraMs);
  } catch {
    return null;
  }
}
