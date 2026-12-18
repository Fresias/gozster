import { obtenerSupabase } from "@/lib/supabase/perezoso";
import { resolverUsuarioSesionLocal } from "@/lib/session-scope";
import type { Json } from "@/types/database.types";

/**
 * GOZS-1590: disposición del canvas de la ficha del alumno, una fila por entrenador en
 * `canvas_layout_entrenador` (RLS: cada usuario lee y escribe solo la suya). Vale para todos
 * sus alumnos y sigue al entrenador a otra PC. localStorage queda como caché local.
 */
export interface CanvasLayoutV2 {
  version: 2;
  leftColumn: string[];
  rightColumn: string[];
  order?: string[];
  collapsed?: Record<string, boolean>;
  visible?: Record<string, boolean>;
  feedRail?: boolean;
}

export type LecturaCanvasLayout =
  | { estado: "ok"; layout: CanvasLayoutV2 | null }
  | { estado: "sin-datos" };

const esListaDeTexto = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** Valida la forma v2; cualquier otra cosa se ignora para no romper el canvas. */
export function parsearCanvasLayout(valor: unknown): CanvasLayoutV2 | null {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  const v = valor as Record<string, unknown>;
  if (!esListaDeTexto(v.leftColumn) || !esListaDeTexto(v.rightColumn)) return null;
  const mapa = (m: unknown) =>
    m && typeof m === "object" && !Array.isArray(m) ? (m as Record<string, boolean>) : undefined;
  return {
    version: 2,
    leftColumn: v.leftColumn,
    rightColumn: v.rightColumn,
    order: esListaDeTexto(v.order) ? v.order : undefined,
    collapsed: mapa(v.collapsed),
    visible: mapa(v.visible),
    feedRail: typeof v.feedRail === "boolean" ? v.feedRail : undefined,
  };
}

/**
 * Lee el layout del entrenador logueado. `ok` con `layout: null` = la DB respondió y no hay fila;
 * `sin-datos` = sin sesión o sin red: se queda con la caché local.
 */
export async function leerCanvasLayoutEntrenador(): Promise<LecturaCanvasLayout> {
  try {
    const uid = await resolverUsuarioSesionLocal();
    if (!uid) return { estado: "sin-datos" };
    const supabase = await obtenerSupabase();
    const { data, error } = await supabase
      .from("canvas_layout_entrenador")
      .select("layout")
      .eq("entrenador_id", uid)
      .maybeSingle();
    if (error) return { estado: "sin-datos" };
    return { estado: "ok", layout: data ? parsearCanvasLayout(data.layout) : null };
  } catch {
    return { estado: "sin-datos" };
  }
}

/** Upsert del layout del entrenador logueado. Devuelve false si no se pudo guardar. */
export async function guardarCanvasLayoutEntrenador(layout: CanvasLayoutV2): Promise<boolean> {
  try {
    const uid = await resolverUsuarioSesionLocal();
    if (!uid) return false;
    const supabase = await obtenerSupabase();
    const { error } = await supabase
      .from("canvas_layout_entrenador")
      .upsert(
        { entrenador_id: uid, layout: layout as unknown as Json, updated_at: new Date().toISOString() },
        { onConflict: "entrenador_id" }
      );
    return !error;
  } catch {
    return false;
  }
}
