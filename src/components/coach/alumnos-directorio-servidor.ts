import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FILTRO_INICIAL_DIRECTORIO,
  fetchConteoAlumnos,
  fetchVistaAlumnos,
  type ConteoDirectorio,
  type FiltroDirectorio,
  type PaginaVistaAlumnos,
  type SemillaDirectorio,
} from "@/services/vista-alumnos-service";
import type { Database } from "@/types/database.types";

/**
 * ADR-007 T01 (GOZS-1538): ensambla `SemillaDirectorio` a partir de los bloques `directorio_p1` y
 * `contadores` ya consolidados por la única RPC `bootstrap_studio` (evita las 2 conexiones HTTPS
 * paralelas extra de `vista_alumnos` + `contar_alumnos` en el arranque de `/studio`).
 * Devuelve `null` si falta alguno de los bloques (p. ej. rol `ALUMNO` o respuesta incompleta).
 */
export function armarSemillaDirectorio(
  userId: string | null,
  pagina: PaginaVistaAlumnos | null | undefined,
  conteo: ConteoDirectorio | null | undefined,
  filtro: FiltroDirectorio = FILTRO_INICIAL_DIRECTORIO,
): SemillaDirectorio | null {
  if (!userId || !pagina || !Array.isArray(pagina.filas) || !conteo || typeof conteo.todos !== "number") {
    return null;
  }
  return {
    userId,
    filtro,
    pagina: { filas: pagina.filas, siguiente: pagina.siguiente ?? null },
    conteo,
  };
}

/**
 * GOZS-1445 (T-21a) / ADR-007 T01 (GOZS-1538): lectura aislada de la primera página del directorio
 * y sus contadores mediante 2 llamadas HTTPS separadas (`vista_alumnos` + `contar_alumnos`).
 * Ya NO se invoca en el arranque de `/studio` — que consolidó las 4 conexiones HTTPS previas en la
 * única RPC `bootstrap_studio` para no saturar Supabase Nano — pero se conserva para lecturas
 * puntuales fuera del arranque. Si falla, el navegador la vuelve a pedir (`null` = sin semilla).
 */
export async function cargarPrimeraPaginaAlumnos(
  supabase: SupabaseClient<Database>,
  userId: string | null,
): Promise<SemillaDirectorio | null> {
  if (!userId) return null;
  try {
    const filtro = FILTRO_INICIAL_DIRECTORIO;
    const [pagina, conteo] = await Promise.all([
      fetchVistaAlumnos(supabase, { filtro }),
      fetchConteoAlumnos(supabase, filtro),
    ]);
    return { userId, filtro, pagina, conteo };
  } catch {
    return null;
  }
}
