import * as React from "react";
import {
  type CanvasLayoutV3,
  guardarCanvasLayoutEntrenador,
  leerCanvasLayoutEntrenador,
  parsearCanvasLayout,
} from "@/lib/canvas-layout-entrenador";
import {
  type AnchoPanel,
  type DireccionPanel,
  type PanelFicha,
  cambiarAnchoPanel,
  columnasDe,
  moverPanel,
  soltarDebajoDe,
  tramosDe,
} from "@/lib/canvas-paneles-ficha";
import {
  type LayoutColumns,
  PANELES_FICHA,
  disposicionDesdeLayout,
  disposicionPorDefecto,
  layoutDeDisposicion,
  nombreDe,
  paraTodos,
} from "@/lib/ficha-paneles-registro";
import type { LienzoFicha } from "@/components/coach/student-detail/lienzo-ficha-contexto";

const CANVAS_LAYOUT_DEBOUNCE_MS = 800;
/** Desde este ancho la ficha tiene dos columnas (la grilla usa `min-[960px]`). Más angosta, el ancho no aplica. */
const DOS_COLUMNAS = "(min-width: 960px)";

/*
 * PANEL NUEVO EN LA FICHA: las tablas (`DEFAULT_LAYOUT_COLUMNS_V2`, `DEFAULT_ISLAND_ORDER`, `NOMBRE_PANEL`,
 * `ANCHO_PANEL_POR_DEFECTO`) viven en `src/lib/ficha-paneles-registro.ts`; acá se vuelven a exportar para las
 * pantallas que ya las importaban de este archivo.
 */
export {
  ANCHO_PANEL_POR_DEFECTO,
  NOMBRE_PANEL,
  PANELES_FICHA,
  disposicionDesdeLayout,
  layoutDeDisposicion,
} from "@/lib/ficha-paneles-registro";

/** Disposición, orden, ancho y visibilidad de las islas de la ficha, con su persistencia. */
export function useCanvasFicha(viewerId: string | null) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  // Canvas State & Persistence v2 (GOZS-395 / Issue #355 / Página 5 PDF)
  // La disposición es de quien mira la ficha, no del entrenador del alumno: con otra clave, dos personas en el
  // mismo navegador se veían (y se subían) el orden de la otra. Sin sesión (demo) queda en «default».
  // La caché sigue en la clave v2: ahí la busca también una pestaña abierta con la versión anterior.
  const duenio = viewerId ?? "default";
  const storageKeyV1 = `gozster_canvas_layout_${duenio}`;
  const storageKeyV2 = `gozster_canvas_layout_v2_${duenio}`;

  const [isPersonalizing, setIsPersonalizingState] = React.useState(false);

  // Una sola región viva para toda la personalización. El mismo texto dos veces seguidas (subir dos lugares)
  // no cambiaría el nodo y no se volvería a leer: la repetición lleva un espacio duro al final.
  const [liveAnnouncement, setLiveAnnouncement] = React.useState("");
  const announce = React.useCallback((message: string) => {
    setLiveAnnouncement((previo) => (previo === message ? `${message}\u00A0` : message));
  }, []);

  // Layout v3: los paneles en orden de lectura, cada uno con su columna y su ancho.
  const [disposicion, setDisposicion] = React.useState<PanelFicha[]>(disposicionPorDefecto);
  const layoutColumns: LayoutColumns = columnasDe(disposicion);

  const [collapsedIslands, setCollapsedIslands] = React.useState<Record<string, boolean>>(() => paraTodos(false));
  const [visibleIslands, setVisibleIslands] = React.useState<Record<string, boolean>>(() => paraTodos(true));
  const [isConfigModalOpen, setIsConfigModalOpen] = React.useState(false);
  const [isFeedRailCollapsed, setIsFeedRailCollapsed] = React.useState(false);
  const [draggedIslandId, setDraggedIslandId] = React.useState<string | null>(null);
  const [dropTargetIslandId, setDropTargetIslandId] = React.useState<string | null>(null);
  /** Panel levantado con el asa: el próximo toque en otra asa lo deja debajo de ese panel. */
  const [levantadoId, setLevantadoId] = React.useState<string | null>(null);

  /** Se dibuja: lo eligió quien mira y este cliente lo conoce (un id de una versión más nueva no deja hueco). */
  const seDibuja = (id: string) => visibleIslands[id] !== false && PANELES_FICHA.includes(id);
  /** Bloques de dos columnas y paneles a lo ancho, en el orden en que se leen (y en que van al DOM). */
  const tramos = tramosDe(disposicion, seDibuja);

  // GOZS-1590: el layout persiste por entrenador en la DB (debounce); localStorage es solo caché.
  const guardadoPendienteRef = React.useRef<CanvasLayoutV3 | null>(null);
  const guardadoTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const layoutTocadoRef = React.useRef(false);
  const enviarGuardadoPendiente = React.useCallback(() => {
    if (guardadoTimerRef.current) clearTimeout(guardadoTimerRef.current);
    guardadoTimerRef.current = null;
    const pendiente = guardadoPendienteRef.current;
    guardadoPendienteRef.current = null;
    if (pendiente) void guardarCanvasLayoutEntrenador(pendiente);
  }, []);
  const programarGuardadoRemoto = React.useCallback(
    (payload: CanvasLayoutV3) => {
      layoutTocadoRef.current = true;
      guardadoPendienteRef.current = payload;
      if (guardadoTimerRef.current) clearTimeout(guardadoTimerRef.current);
      guardadoTimerRef.current = setTimeout(enviarGuardadoPendiente, CANVAS_LAYOUT_DEBOUNCE_MS);
    },
    [enviarGuardadoPendiente]
  );
  // Al salir de la ficha, lo pendiente se envía en el momento.
  React.useEffect(() => enviarGuardadoPendiente, [enviarGuardadoPendiente]);

  const saveLayoutToStorage = React.useCallback(
    (
      paneles: readonly PanelFicha[],
      collapsed: Record<string, boolean>,
      feedRail: boolean,
      visible?: Record<string, boolean>
    ) => {
      const payload = layoutDeDisposicion(paneles, collapsed, feedRail, visible ?? visibleIslands);
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem(storageKeyV2, JSON.stringify(payload));
        } catch {
          // Fallback silencioso
        }
      }
      programarGuardadoRemoto(payload);
    },
    [storageKeyV2, visibleIslands, programarGuardadoRemoto]
  );

  /** Lo guardado (caché o base) pasa a ser la ficha. No escribe nada. */
  const aplicarLayout = React.useCallback((layout: CanvasLayoutV3) => {
    setDisposicion(disposicionDesdeLayout(layout));
    if (layout.collapsed) setCollapsedIslands((prev) => ({ ...prev, ...layout.collapsed }));
    if (layout.visible) setVisibleIslands((prev) => ({ ...prev, ...layout.visible }));
    if (typeof layout.feedRail === "boolean") setIsFeedRailCollapsed(layout.feedRail);
  }, []);

  const resetLayout = () => {
    const porDefecto = disposicionPorDefecto();
    setDisposicion(porDefecto);
    setCollapsedIslands(paraTodos(false));
    setVisibleIslands(paraTodos(true));
    setIsFeedRailCollapsed(false);
    setLevantadoId(null);
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        localStorage.removeItem(storageKeyV2);
        localStorage.removeItem(storageKeyV1);
      } catch {}
    }
    // GOZS-1590: el default también se guarda en la DB; si no, la próxima carga traería el anterior.
    programarGuardadoRemoto(layoutDeDisposicion(porDefecto, paraTodos(false), false, paraTodos(true)));
    announce("Orden de los paneles restablecido");
  };

  // Carga inicial y migración v1 -> v2 (GOZS-395). La caché puede traer la forma v2 o la v3.
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.localStorage) return;

    try {
      // 1. Intentar cargar la caché (clave v2)
      const savedV2 = localStorage.getItem(storageKeyV2);
      if (savedV2) {
        const parsed = JSON.parse(savedV2);
        if (parsed && typeof parsed === "object") {
          // Sin columnas válidas quedan las de por defecto, pero lo plegado y lo oculto se respetan igual.
          const cache = parsearCanvasLayout(parsed) ?? parsearCanvasLayout({ ...parsed, leftColumn: [], rightColumn: [] });
          if (cache) aplicarLayout(cache);
          return;
        }
      }

      // 2. Si no hay v2, verificar si existe clave previa v1 en localStorage
      const savedV1 = localStorage.getItem(storageKeyV1);
      if (savedV1) {
        // Descartar de forma segura la configuración v1 y aplicar el layout por defecto
        try {
          localStorage.removeItem(storageKeyV1);
        } catch {}
        setDisposicion(disposicionPorDefecto());
        try {
          localStorage.setItem(
            storageKeyV2,
            JSON.stringify(layoutDeDisposicion(disposicionPorDefecto(), paraTodos(false), false, paraTodos(true)))
          );
        } catch {}
      } else {
        // Inicialización fresca por defecto
        setDisposicion(disposicionPorDefecto());
      }
    } catch {
      // Fallback seguro ante fallos de parseo
      setDisposicion(disposicionPorDefecto());
    }
  }, [storageKeyV1, storageKeyV2, aplicarLayout]);

  // GOZS-1590: el layout del entrenador en la DB gana sobre la caché local. Si la DB no tiene fila
  // y hay caché v2, se sube esa para que nadie pierda su canvas. Sin red o sin sesión, queda la caché.
  React.useEffect(() => {
    let cancelado = false;
    void leerCanvasLayoutEntrenador().then((lectura) => {
      if (cancelado || lectura.estado !== "ok" || layoutTocadoRef.current) return;
      const remoto = lectura.layout;
      if (remoto) {
        // Igual que con la caché: un layout guardado antes de un panel nuevo lo recibe en su lugar por defecto.
        // No se escribe nada al leer: el panel queda guardado la próxima vez que el coach cambie algo.
        aplicarLayout(remoto);
        try {
          localStorage.setItem(storageKeyV2, JSON.stringify(remoto));
        } catch {}
        return;
      }
      let local: CanvasLayoutV3 | null = null;
      try {
        local = parsearCanvasLayout(JSON.parse(localStorage.getItem(storageKeyV2) ?? "null"));
      } catch {}
      if (local) void guardarCanvasLayoutEntrenador(local);
    });
    return () => {
      cancelado = true;
    };
  }, [storageKeyV2, aplicarLayout]);

  /** Aplica un cambio de disposición: lo muestra, lo guarda y lo anuncia. `false` si no había nada que cambiar. */
  const aplicarDisposicion = (siguiente: PanelFicha[] | null, mensaje: string): boolean => {
    if (!siguiente) return false;
    setDisposicion(siguiente);
    saveLayoutToStorage(siguiente, collapsedIslands, isFeedRailCollapsed);
    announce(mensaje);
    return true;
  };

  /**
   * Al mover un panel o cambiarle el ancho con el teclado, el panel puede cambiar de bloque y volver a montarse:
   * el foco vuelve al control que lo tenía (el asa o el botón de ancho), o va al que se pida.
   */
  const enfocarControl = (...candidatos: string[]) => {
    if (typeof document === "undefined" || typeof requestAnimationFrame !== "function") return;
    // El primero que exista: el foco nunca queda en un control que ya no está.
    requestAnimationFrame(() => candidatos.map((id) => document.getElementById(id)).find(Boolean)?.focus?.());
  };
  const conservarFoco = (islandId: string) => {
    if (typeof document === "undefined") return;
    const activo = document.activeElement?.id ?? "";
    if (activo.startsWith(`isla-${islandId}-`)) enfocarControl(activo);
  };

  /** Dónde quedó un panel, para el anuncio. */
  const lugarDe = (paneles: readonly PanelFicha[], id: string): string => {
    for (const tramo of tramosDe(paneles, seDibuja)) {
      if (tramo.tipo === "entero") {
        if (tramo.id === id) return "a lo ancho";
        continue;
      }
      for (const lado of ["left", "right"] as const) {
        const lugar = tramo[lado].indexOf(id);
        if (lugar >= 0) {
          return `lugar ${lugar + 1} de ${tramo[lado].length} en la columna ${lado === "left" ? "izquierda" : "derecha"}`;
        }
      }
    }
    return "";
  };

  const moverIsla = (id: string, direccion: DireccionPanel, hacia: string) => {
    const siguiente = moverPanel(disposicion, id, direccion, seDibuja);
    if (!siguiente) return;
    aplicarDisposicion(siguiente, `Panel ${nombreDe(id)} movido ${hacia}: ${lugarDe(siguiente, id)}`);
    conservarFoco(id);
  };

  const moveIslandUp = (id: string) => moverIsla(id, "arriba", "hacia arriba");
  const moveIslandDown = (id: string) => moverIsla(id, "abajo", "hacia abajo");
  const moveIslandLeft = (id: string) => moverIsla(id, "izquierda", "a la columna izquierda");
  const moveIslandRight = (id: string) => moverIsla(id, "derecha", "a la columna derecha");

  /** ¿La ficha se está viendo en dos columnas? En una sola (celular, ventana angosta) el ancho no aplica. */
  const hayDosColumnas = () =>
    typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia(DOS_COLUMNAS).matches;

  /** Ancho de un panel: `delta` positivo lo hace entero (las dos columnas); negativo, medio (su columna). */
  const resizeIslandWidth = (id: string, delta: number) => {
    if (delta === 0 || !hayDosColumnas()) return;
    const ancho: AnchoPanel = delta > 0 ? "entero" : "medio";
    const siguiente = cambiarAnchoPanel(disposicion, id, ancho, seDibuja);
    if (!siguiente) return;
    const lado = siguiente.find((p) => p.id === id)?.lado === "right" ? "derecha" : "izquierda";
    aplicarDisposicion(
      siguiente,
      ancho === "entero"
        ? `Panel ${nombreDe(id)} a lo ancho: ocupa las dos columnas`
        : `Panel ${nombreDe(id)} a medio ancho: vuelve a la columna ${lado}`,
    );
    conservarFoco(id);
  };

  /** «A lo ancho»: el panel deja de compartir la fila y ocupa las dos columnas. */
  const separateIslandToOwnRow = (id: string) => resizeIslandWidth(id, 1);

  const toggleIslandVisibility = (id: string) => {
    const next = { ...visibleIslands, [id]: visibleIslands[id] === false };
    setVisibleIslands(next);
    if (!next[id] && levantadoId === id) setLevantadoId(null);
    saveLayoutToStorage(disposicion, collapsedIslands, isFeedRailCollapsed, next);
    announce(`Panel ${nombreDe(id)} ${next[id] ? "visible" : "oculto"}`);
  };

  /** Quitar un panel desde su encabezado: se oculta y el foco pasa a su ficha de «Agregar», para deshacerlo. */
  const quitarPanel = (id: string) => {
    if (visibleIslands[id] === false) return;
    toggleIslandVisibility(id);
    enfocarControl(`agregar-panel-${id}`);
  };

  /**
   * Volver a poner un panel desde «Agregar»: vuelve a su lugar y el foco va a su asa. «Sesiones» no tiene asa
   * (vive en la pestaña Registros): el foco pasa a «Listo».
   */
  const agregarPanel = (id: string) => {
    if (visibleIslands[id] !== false) return;
    toggleIslandVisibility(id);
    enfocarControl(`isla-${id}-asa`, "paneles-listo");
  };

  const toggleCollapseIsland = (id: string) => {
    const next = { ...collapsedIslands, [id]: !collapsedIslands[id] };
    setCollapsedIslands(next);
    saveLayoutToStorage(disposicion, next, isFeedRailCollapsed);
    announce(`Panel ${nombreDe(id)} ${next[id] ? "colapsado" : "expandido"}`);
  };

  const toggleFeedRail = () => {
    const next = !isFeedRailCollapsed;
    setIsFeedRailCollapsed(next);
    saveLayoutToStorage(disposicion, collapsedIslands, next);
    announce(`Panel Actividad ${next ? "plegado al costado" : "expandido"}`);
  };

  /** Deja un panel debajo de otro (soltarlo con el mouse o apoyarlo con el asa). */
  const dejarDebajo = (sourceId: string, targetId: string): boolean =>
    aplicarDisposicion(
      soltarDebajoDe(disposicion, sourceId, targetId),
      `Panel ${nombreDe(sourceId)} quedó debajo de ${nombreDe(targetId)}`,
    );

  const apoyar = () => {
    if (!levantadoId) return;
    announce(`Panel ${nombreDe(levantadoId)} apoyado en su lugar`);
    setLevantadoId(null);
  };

  /**
   * El asa con un clic, un toque o Enter: levanta el panel; con uno levantado, el asa de otro panel lo deja
   * debajo de ese, y la propia lo apoya donde está. Es la forma de reordenar con el dedo.
   */
  const alTocarAsa = (id: string) => {
    if (!levantadoId) {
      setLevantadoId(id);
      announce(`Panel ${nombreDe(id)} levantado. Elegí el asa de otro panel para dejarlo debajo, o la suya para apoyarlo.`);
      return;
    }
    if (levantadoId === id) {
      apoyar();
      return;
    }
    const origen = levantadoId;
    setLevantadoId(null);
    if (!dejarDebajo(origen, id)) announce(`Panel ${nombreDe(origen)} apoyado en su lugar`);
  };

  const setIsPersonalizing = (activo: boolean) => {
    setIsPersonalizingState(activo);
    if (!activo) setLevantadoId(null);
  };

  const handleDragStart = (id: string) => (e: React.DragEvent) => {
    setDraggedIslandId(id);
    setLevantadoId(null);
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (id: string) => (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dropTargetIslandId !== id) {
      setDropTargetIslandId(id);
    }
  };

  const handleDragLeave = (id: string) => () => {
    if (dropTargetIslandId === id) {
      setDropTargetIslandId(null);
    }
  };

  const handleDrop = (targetId: string) => (e: React.DragEvent) => {
    e.preventDefault();
    const sourceId = draggedIslandId || e.dataTransfer.getData("text/plain");
    if (sourceId && sourceId !== targetId) dejarDebajo(sourceId, targetId);
    setDraggedIslandId(null);
    setDropTargetIslandId(null);
  };

  /** Soltar fuera de un panel (o cancelar con Esc): nada queda marcado como arrastrado. */
  const handleDragEnd = () => {
    setDraggedIslandId(null);
    setDropTargetIslandId(null);
  };

  const mostrarTodas = () => {
    // Lo que guardó una versión más nueva (un panel que acá no existe) queda como estaba.
    const allVisible = { ...visibleIslands, ...paraTodos(true) };
    setVisibleIslands(allVisible);
    saveLayoutToStorage(disposicion, collapsedIslands, isFeedRailCollapsed, allVisible);
  };

  /** ¿El panel está en la ficha de quien mira? Oculto o fuera de las columnas, no hay adónde ir. */
  const panelALaVista = (id: string) =>
    visibleIslands[id] !== false && (layoutColumns.left.includes(id) || layoutColumns.right.includes(id));

  /**
   * Lleva a un panel de la ficha sin tocar la URL: lo despliega si está plegado, lo trae a la vista (la hoja le
   * deja lugar a la cabecera pegajosa con `scroll-margin-top`) y le pasa el foco a su título.
   */
  const irAPanel = (id: string) => {
    if (!panelALaVista(id)) return;
    if (collapsedIslands[id]) toggleCollapseIsland(id);
    if (typeof requestAnimationFrame !== "function") return;
    // Con el panel ya desplegado en el DOM: plegado no tiene alto y el foco caería en algo oculto.
    requestAnimationFrame(() => {
      document.getElementById(`isla-${id}`)?.scrollIntoView?.({ block: "start" });
      document.getElementById(`isla-${id}-titulo`)?.focus?.({ preventScroll: true });
    });
  };

  /** Lo que toda isla recibe del canvas: plegado, arrastre, movimiento y ancho. */
  const propsIsla = (islandId: string) => {
    const isTarget = dropTargetIslandId === islandId && draggedIslandId !== islandId;
    const isCollapsed = !!collapsedIslands[islandId];

    const panel = disposicion.find((p) => p.id === islandId);
    const esEntero = panel?.ancho === "entero";
    const puede = (direccion: DireccionPanel) => moverPanel(disposicion, islandId, direccion, seDibuja) !== null;

    // Comparte la fila con la otra columna (medio) o la ocupa entera. El ancho va en por ciento de la ficha:
    // 67 y 33 son las columnas de siempre; 100, las dos.
    const isSharedRow = Boolean(panel) && !esEntero;
    const currentWidth = !panel || esEntero ? 100 : panel.lado === "left" ? 67 : 33;

    const canMoveUp = puede("arriba");
    const canMoveDown = puede("abajo");
    const canMoveLeft = puede("izquierda");
    const canMoveRight = puede("derecha");

    const onMoveUp = () => moveIslandUp(islandId);
    const onMoveDown = () => moveIslandDown(islandId);
    const onMoveLeft = () => moveIslandLeft(islandId);
    const onMoveRight = () => moveIslandRight(islandId);
    const onSeparateRow = () => separateIslandToOwnRow(islandId);
    const onResizeWidth = (delta: number) => resizeIslandWidth(islandId, delta);
    const onHide = () => quitarPanel(islandId);

    return {
      isCollapsed,
      onToggleCollapse: () => toggleCollapseIsland(islandId),
      isCanvasMode: isPersonalizing,
      isDragTarget: isTarget,
      onDragStart: handleDragStart(islandId),
      onDragOver: handleDragOver(islandId),
      onDragLeave: handleDragLeave(islandId),
      onDrop: handleDrop(islandId),
      onMoveUp,
      onMoveDown,
      onMoveLeft,
      onMoveRight,
      onSeparateRow,
      onResizeWidth,
      currentWidth,
      isSharedRow,
      onHide,
      canMoveUp,
      canMoveDown,
      canMoveLeft,
      canMoveRight,
    };
  };

  /** Lo que el encabezado de cada panel lee del lienzo sin pasar por las islas: qué panel está levantado. */
  const lienzo: LienzoFicha = {
    levantadoId: levantadoId ?? draggedIslandId,
    alTocarAsa,
    apoyar,
  };

  return {
    isPersonalizing,
    setIsPersonalizing,
    liveAnnouncement,
    announce,
    layoutColumns,
    tramos,
    collapsedIslands,
    visibleIslands,
    isConfigModalOpen,
    setIsConfigModalOpen,
    isFeedRailCollapsed,
    toggleFeedRail,
    toggleCollapseIsland,
    toggleIslandVisibility,
    agregarPanel,
    mostrarTodas,
    resetLayout,
    propsIsla,
    panelALaVista,
    irAPanel,
    handleDragEnd,
    lienzo,
  };
}

export type CanvasFicha = ReturnType<typeof useCanvasFicha>;
