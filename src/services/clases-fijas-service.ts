import type { SupabaseClient } from "@supabase/supabase-js";
import { crearCacheFresca } from "@/lib/frescura";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database } from "@/types/database.types";

export interface HorarioFijo {
  id: string;
  actividad: string;
  dia_semana: number;
  hora_inicio: string;
}

export interface ClaseFijaAlumno {
  id: string;
  horario_id: string;
  actividad: string;
  dia_semana: number;
  hora_inicio: string;
}

/** Errores de negocio de las RPC (GZ00x, 42501, P0002) traen mensaje humano; el resto, genérico. */
function lanzar(error: { code?: string; message: string }, generico: string): never {
  const humano = error.code && /^(GZ\d+|42501|P0002)$/.test(error.code);
  throw new Error(humano ? error.message : generico);
}

export async function asignarClaseFijaRpc(
  horarioId: string,
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<string> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("asignar_clase_fija", {
    p_horario_id: horarioId,
    p_alumno_id: alumnoId,
  });
  if (error) lanzar(error, "No pudimos fijar la clase. Intentá de nuevo.");
  return data;
}

export interface ClaseFijaAsignada {
  id: string;
  alumno_id: string;
  horario_id: string;
  created_at: string;
  /** El horario ya era clase fija del alumno (reintento): no se creó otra fila. */
  ya_estaba: boolean;
}

export interface ResultadoClasesFijasLote {
  asignadas: ClaseFijaAsignada[];
  fallidas: Array<{ horario_id: string; code: string; message: string }>;
}

/**
 * GOZS-1656 (OPT-08): todas las clases fijas del alumno en un viaje. Éxito parcial por horario
 * (tope del plan, actividad, membresía); sin permiso sobre el alumno lanza y no asigna ninguna.
 */
export async function asignarClasesFijasRpc(
  alumnoId: string,
  horarioIds: string[],
  clientParam?: SupabaseClient<Database>,
): Promise<ResultadoClasesFijasLote> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("asignar_clases_fijas", {
    p_alumno_id: alumnoId,
    p_horario_ids: horarioIds,
  });
  if (error) lanzar(error, "No pudimos fijar las clases. Intentá de nuevo.");
  const r = (data ?? {}) as Partial<ResultadoClasesFijasLote>;
  return { asignadas: r.asignadas ?? [], fallidas: r.fallidas ?? [] };
}

export async function quitarClaseFijaRpc(
  claseFijaId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<void> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { error } = await client.rpc("quitar_clase_fija", { p_clase_fija_id: claseFijaId });
  if (error) lanzar(error, "No pudimos quitar la clase fija. Intentá de nuevo.");
}

export async function listarHorariosActivos(
  clientParam?: SupabaseClient<Database>,
): Promise<HorarioFijo[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client
    .from("clases_horario")
    .select("id, actividad, dia_semana, hora_inicio")
    .eq("activo", true)
    .order("dia_semana")
    .order("hora_inicio");
  if (error) throw new Error("No pudimos cargar los horarios.");
  return (data ?? []) as HorarioFijo[];
}

/**
 * OPT-03: los horarios activos son datos de referencia del gimnasio. La ficha los pide una vez por sesión
 * de pestaña (clave con el id del usuario), no en cada ficha. Crear horarios en la Agenda vacía la caché.
 */
const HORARIOS_FRESCURA_MS = 12 * 60 * 60 * 1000;
const horariosActivosCache = crearCacheFresca<HorarioFijo[]>(HORARIOS_FRESCURA_MS);

export async function listarHorariosActivosCacheados(userId: string | null): Promise<HorarioFijo[]> {
  const clave = userId ? `horarios:${userId}` : null;
  if (horariosActivosCache.faltaParaVencer(clave) > 0) return horariosActivosCache.leer(clave)!;
  const horarios = await listarHorariosActivos();
  horariosActivosCache.guardar(clave, horarios);
  return horarios;
}

/** Lo llama quien crea o cambia horarios (Agenda). */
export function invalidarHorariosActivos(): void {
  horariosActivosCache.vaciar();
}

/** GOZS-1494: cupo mensual (sin días fijos) o asistencias (pase libre) del ciclo de cobro vigente. */
export interface CupoClasesAlumno {
  actividad: "FUNCIONAL" | "BOXEO";
  pase_libre: boolean;
  /** null en pase libre: sin cupo, solo asistencias. */
  cupo_mensual: number | null;
  clases_usadas: number;
  /** Puede quedar negativo: llegar a 0 no bloquea la asistencia. */
  clases_restantes: number | null;
  ciclo_inicio: string;
  ciclo_fin: string;
}

/** OPT-03: clases fijas y cupo del ciclo de un alumno en 1 RPC (`public.clases_fijas_alumno`). */
export async function obtenerClasesFijasAlumno(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<{ fijas: ClaseFijaAlumno[]; cupo: CupoClasesAlumno[] }> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("clases_fijas_alumno", { p_alumno_id: alumnoId });
  if (error) throw new Error("No pudimos cargar las clases fijas.");
  const r = (data ?? {}) as { fijas?: ClaseFijaAlumno[] | null; cupo?: CupoClasesAlumno[] | null };
  return {
    fijas: Array.isArray(r.fijas) ? r.fijas : [],
    cupo: Array.isArray(r.cupo) ? r.cupo : [],
  };
}
