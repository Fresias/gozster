import { obtenerSupabase } from "@/lib/supabase/perezoso";
import { resolverUsuarioSesionLocal } from "@/lib/session-scope";
import { esAnchoPanel, type AnchoPanel } from "@/lib/canvas-paneles-ficha";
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

/**
 * Forma v3: la v2 más el ancho de cada panel (`widths`). Es un agregado, no un reemplazo:
 *
 * - `leftColumn` y `rightColumn` siguen trayendo TODOS los paneles (uno entero figura en su columna de origen).
 *   Un cliente v2 (una pestaña abierta con la versión anterior) descarta lo que no las traiga y lo pisa con el
 *   orden por defecto: así lo sigue leyendo, y lo que guarda conserva los paneles, su orden y lo oculto. Lo único
 *   que ese cliente no sabe escribir es `widths`: si guarda, los anchos vuelven al valor por defecto.
 * - `order` pasa a ser el orden de lectura (antes era izquierda y después derecha): dice dónde corta cada panel
 *   entero. Un cliente v2 lo escribe pero no lo lee.
 */
export interface CanvasLayoutV3 extends Omit<CanvasLayoutV2, "version"> {
  version: 3;
  widths?: Record<string, AnchoPanel>;
}

export type LecturaCanvasLayout =
  | { estado: "ok"; layout: CanvasLayoutV3 | null }
  | { estado: "sin-datos" };

/**
 * Tope de lo que se manda a guardar, en bytes del JSON. La columna tiene un CHECK de 8 KB sobre el `jsonb`
 * (`pg_column_size(layout) <= 8192`). Un layout es listas de ids, anchos y booleanos, y eso ocupa en `jsonb`
 * hasta un tercio más que su texto: con este margen lo que el cliente manda siempre entra
 * (canvas-layout-v3-tope.db.spec.ts lo mide contra la tabla). Un layout real (siete paneles) pesa menos de 1 KB.
 */
export const TOPE_LAYOUT_BYTES = 6000;

/** Cuántos paneles se aceptan al leer: lo que pase de ahí no es un layout de la ficha. */
const TOPE_PANELES = 48;
/** Forma de un id de panel (`routine_workbench`). Vale también para los de una versión más nueva. */
const ID_PANEL = /^[a-z][a-z0-9_-]{0,39}$/;

const esObjeto = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const esListaDeTexto = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const esBooleano = (v: unknown): v is boolean => typeof v === "boolean";

/** Las entradas de un mapa cuya clave tiene forma de id y cuyo valor es de la lista cerrada. */
function mapaDe<T>(valor: unknown, vale: (v: unknown) => v is T): Record<string, T> | undefined {
  if (!esObjeto(valor)) return undefined;
  const salida: Record<string, T> = {};
  for (const [clave, v] of Object.entries(valor).slice(0, TOPE_PANELES * 2)) {
    if (ID_PANEL.test(clave) && vale(v)) salida[clave] = v;
  }
  return salida;
}

/**
 * Lee un layout guardado en cualquiera de sus dos formas (v2 o v3) y lo devuelve como v3. Cualquier otra cosa se
 * ignora para no romper el canvas.
 *
 * - Paso de v2 a v3: se conservan las columnas, el orden, lo plegado y lo oculto; sin `widths`, cada panel toma
 *   su ancho por defecto (lo resuelve la ficha).
 * - Se valida contra listas cerradas: ids con forma de id (sin repetir, hasta 48), anchos `medio` o `entero`,
 *   y booleanos donde van booleanos. Lo demás se descarta.
 * - Un id que este cliente no conoce pero tiene forma de id (lo guardó una versión más nueva) se conserva.
 */
export function parsearCanvasLayout(valor: unknown): CanvasLayoutV3 | null {
  if (!esObjeto(valor)) return null;
  if (!esListaDeTexto(valor.leftColumn) || !esListaDeTexto(valor.rightColumn)) return null;
  const vistos = new Set<string>();
  const ids = (lista: string[]) =>
    lista.filter((id) => ID_PANEL.test(id) && vistos.size < TOPE_PANELES && !vistos.has(id) && Boolean(vistos.add(id)));
  const leftColumn = ids(valor.leftColumn);
  const rightColumn = ids(valor.rightColumn);
  return {
    version: 3,
    leftColumn,
    rightColumn,
    order: esListaDeTexto(valor.order)
      ? [...new Set(valor.order.filter((id) => ID_PANEL.test(id)))].slice(0, TOPE_PANELES + 1)
      : undefined,
    widths: mapaDe(valor.widths, esAnchoPanel),
    collapsed: mapaDe(valor.collapsed, esBooleano),
    visible: mapaDe(valor.visible, esBooleano),
    feedRail: esBooleano(valor.feedRail) ? valor.feedRail : undefined,
  };
}

/** ¿Entra en la fila de la base? Lo que no entra no se manda (la base lo rechazaría). */
export function layoutDentroDelTope(layout: unknown): boolean {
  return new TextEncoder().encode(JSON.stringify(layout)).length <= TOPE_LAYOUT_BYTES;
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

/**
 * Upsert del layout del entrenador logueado. Devuelve false si no se pudo guardar. Un layout que pasa el tope de
 * la fila no se manda.
 */
export async function guardarCanvasLayoutEntrenador(layout: CanvasLayoutV2 | CanvasLayoutV3): Promise<boolean> {
  try {
    if (!layoutDentroDelTope(layout)) return false;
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
