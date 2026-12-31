import type { SupabaseClient } from "@supabase/supabase-js";
import type { FiltroActividad } from "@/lib/alumno-actividades";
import { normalizarCohortes, type CohortePermanencia } from "@/lib/permanencia-cohorte";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database } from "@/types/database.types";

export const ERROR_PERMANENCIA = "No pudimos cargar los alumnos que siguen.";

/**
 * La RPC nace con la migración 20261231264000 y todavía no figura en `types/database.types.ts`, que se
 * genera con `supabase gen types` al aplicarla. Hasta entonces se la llama con esta firma mínima y la
 * respuesta se valida en `normalizarCohortes`.
 */
interface ClientePermanencia {
  rpc(
    nombre: "obtener_permanencia_cohortes",
    args: { p_actividad?: string },
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Métricas · «Alumnos que siguen»: las cohortes de los 12 últimos meses cerrados para la cartera de quien
 * consulta (head coach: su organización; coach: sus asignados), con el filtro de actividad de la página.
 * Se pide al entrar a Métricas, nunca en el arranque de Studio (ADR-007).
 */
export async function obtenerPermanenciaCohortes(
  actividad: FiltroActividad,
  clientParam?: SupabaseClient<Database>,
): Promise<CohortePermanencia[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await (client as unknown as ClientePermanencia).rpc(
    "obtener_permanencia_cohortes",
    actividad === "TODAS" ? {} : { p_actividad: actividad },
  );
  if (error) throw new Error(ERROR_PERMANENCIA);
  try {
    return normalizarCohortes(data);
  } catch {
    throw new Error(ERROR_PERMANENCIA);
  }
}
