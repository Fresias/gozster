/*
 * Registro de los paneles de la ficha del alumno y sus conversiones puras entre lo guardado y lo que se dibuja.
 * Vive en `src/lib/` (sin React) para que lo puedan leer el hook de la ficha (`use-canvas-ficha.ts`) y los specs
 * de base de datos sin arrastrar componentes.
 */
import type { CanvasLayoutV3 } from "@/lib/canvas-layout-entrenador";
import {
  type AnchoPanel,
  type PanelFicha,
  anchosDe,
  armarDisposicion,
  columnasDe,
  reconciliarColumnas,
} from "@/lib/canvas-paneles-ficha";

export interface LayoutColumns {
  left: string[];
  right: string[];
}

/*
 * PANEL NUEVO EN LA FICHA: se registra acá (`src/lib/ficha-paneles-registro.ts`), en las cuatro tablas que siguen, y se dibuja en dos lugares.
 *  1. `DEFAULT_LAYOUT_COLUMNS_V2`: su columna y su lugar por defecto. A quien ya personalizó su ficha le entra
 *     ahí (`reconciliarColumnas`).
 *  2. `DEFAULT_ISLAND_ORDER`: su lugar en el orden de lectura; de acá sale también el contador de
 *     «Personalizar paneles».
 *  3. `NOMBRE_PANEL`: cómo se llama en la pantalla y en los anuncios.
 *  4. `ANCHO_PANEL_POR_DEFECTO`: `medio` (ocupa su columna) o `entero` (ocupa las dos). Sin línea, `medio`.
 *  Y se dibuja en el `case` de `renderIsland` (`student-detail.tsx`) y en su fila de `configurar-islas-dialog.tsx`.
 */
export const DEFAULT_LAYOUT_COLUMNS_V2: LayoutColumns = {
  left: ["routine_workbench", "metricas_1rm", "ejercicios_por_dia"],
  right: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
};

export const DEFAULT_ISLAND_ORDER = [
  "timeline",
  "routine_workbench",
  "metricas_1rm",
  "ejercicios_por_dia",
  "puesta_a_punto",
  "salud_anamnesis",
  "administracion",
  "activity_feed",
];

/** Todos los paneles de la ficha: los que cuenta y lista «Personalizar paneles». */
export const PANELES_FICHA: readonly string[] = DEFAULT_ISLAND_ORDER;

/** El mismo valor para cada panel: nada plegado (`false`) o todo a la vista (`true`). */
export const paraTodos = (valor: boolean): Record<string, boolean> =>
  Object.fromEntries(DEFAULT_ISLAND_ORDER.map((id) => [id, valor]));

/** Cómo se llama cada panel en la pantalla. */
export const NOMBRE_PANEL: Readonly<Record<string, string>> = {
  timeline: "Sesiones",
  activity_feed: "Actividad",
  routine_workbench: "Rutina",
  metricas_1rm: "Cargas y 1RM",
  ejercicios_por_dia: "Ejercicios por día",
  puesta_a_punto: "Puesta a punto",
  salud_anamnesis: "Salud y molestias",
  administracion: "Gestión administrativa",
};

/**
 * Ancho con el que nace cada panel de la grilla: `medio` ocupa su columna, `entero` las dos. Vale para quien
 * nunca lo cambió y para un layout guardado sin anchos (el de antes, o el que pisó un cliente viejo). Un panel
 * sin línea nace `medio`. «Sesiones» no está: vive en la pestaña Registros, no en la grilla.
 */
export const ANCHO_PANEL_POR_DEFECTO: Readonly<Record<string, AnchoPanel>> = {
  routine_workbench: "medio",
  metricas_1rm: "medio",
  ejercicios_por_dia: "medio",
  puesta_a_punto: "medio",
  salud_anamnesis: "medio",
  administracion: "medio",
  activity_feed: "medio",
};

export const nombreDe = (id: string) => NOMBRE_PANEL[id] ?? "";

/** La ficha de quien nunca tocó nada. */
export const disposicionPorDefecto = (): PanelFicha[] =>
  armarDisposicion(DEFAULT_LAYOUT_COLUMNS_V2, ANCHO_PANEL_POR_DEFECTO, DEFAULT_ISLAND_ORDER);

/**
 * De lo guardado (v2 o v3, ya validado por `parsearCanvasLayout`) a la disposición de la ficha.
 *
 * - Lo guardado puede ser anterior a un panel: lo nuevo entra en su lugar por defecto (`reconciliarColumnas`).
 * - Paso de v2 a v3: sin ancho guardado, cada panel toma el suyo por defecto; columnas, orden y lo oculto
 *   quedan como estaban.
 */
export function disposicionDesdeLayout(layout: CanvasLayoutV3): PanelFicha[] {
  const columnas = reconciliarColumnas({ left: layout.leftColumn, right: layout.rightColumn }, DEFAULT_LAYOUT_COLUMNS_V2);
  const anchos = Object.fromEntries(
    [...columnas.left, ...columnas.right].map((id) => [id, layout.widths?.[id] ?? ANCHO_PANEL_POR_DEFECTO[id] ?? "medio"]),
  );
  return armarDisposicion(columnas, anchos, layout.order ?? DEFAULT_ISLAND_ORDER);
}

/**
 * Lo que se guarda (forma v3). Las dos columnas y lo oculto van como siempre, así que un cliente v2 lo lee
 * sin perder paneles; `widths` y el orden de lectura son lo nuevo.
 */
export function layoutDeDisposicion(
  paneles: readonly PanelFicha[],
  collapsed: Record<string, boolean>,
  feedRail: boolean,
  visible: Record<string, boolean>,
): CanvasLayoutV3 {
  const columnas = columnasDe(paneles);
  return {
    version: 3,
    leftColumn: columnas.left,
    rightColumn: columnas.right,
    order: ["timeline", ...paneles.map((p) => p.id)],
    widths: anchosDe(paneles),
    collapsed,
    feedRail,
    visible,
  };
}
