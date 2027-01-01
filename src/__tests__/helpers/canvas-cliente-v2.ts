import { reconciliarColumnas } from "@/lib/canvas-paneles-ficha";

/**
 * El cliente de la versión anterior (layout v2) de la ficha, tal como leía y guardaba: una pestaña abierta con
 * ese código sigue viva después de publicar el layout v3. Son copias literales de `parsearCanvasLayout` y de lo
 * que hacía `useCanvasFicha` antes de «Ficha · personalizar paneles» (rama `impl/tanda-1`), para probar que lo
 * que escribe el cliente nuevo no le hace perder paneles y que lo que él escribe se sigue leyendo.
 */
export interface LayoutV2Viejo {
  version: 2;
  leftColumn: string[];
  rightColumn: string[];
  order?: string[];
  collapsed?: Record<string, boolean>;
  visible?: Record<string, boolean>;
  feedRail?: boolean;
}

const esListaDeTexto = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** `parsearCanvasLayout` de la versión anterior: sin `leftColumn` y `rightColumn` descarta todo. */
export function parsearComoClienteV2(valor: unknown): LayoutV2Viejo | null {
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

/** Los paneles y el orden por defecto que conocía ese cliente. */
export const PANELES_V2 = ["timeline", "routine_workbench", "metricas_1rm", "puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"];
export const COLUMNAS_V2 = {
  left: ["routine_workbench", "metricas_1rm"],
  right: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
};

/**
 * Lo que ese cliente guardaba después de leer `remoto` y de que el coach cambiara algo (`cambio` recibe y
 * devuelve sus columnas): columnas reconciliadas, lo plegado y lo oculto encima de sus valores por defecto, y el
 * orden recalculado como izquierda y después derecha. Lo que no conocía (los anchos) no lo vuelve a escribir.
 */
export function guardarComoClienteV2(
  remoto: unknown,
  cambio: (columnas: { left: string[]; right: string[] }) => { left: string[]; right: string[] } = (c) => c,
): LayoutV2Viejo | null {
  const leido = parsearComoClienteV2(remoto);
  if (!leido) return null;
  const paraTodos = (valor: boolean) => Object.fromEntries(PANELES_V2.map((id) => [id, valor]));
  const columnas = cambio(reconciliarColumnas({ left: leido.leftColumn, right: leido.rightColumn }, COLUMNAS_V2));
  return {
    version: 2,
    leftColumn: columnas.left,
    rightColumn: columnas.right,
    order: ["timeline", ...columnas.left, ...columnas.right],
    collapsed: { ...paraTodos(false), ...leido.collapsed },
    feedRail: leido.feedRail ?? false,
    visible: { ...paraTodos(true), ...leido.visible },
  };
}
