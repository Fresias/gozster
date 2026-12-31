import * as React from "react";
import {
  type CanvasLayoutV2,
  guardarCanvasLayoutEntrenador,
  leerCanvasLayoutEntrenador,
  parsearCanvasLayout,
} from "@/lib/canvas-layout-entrenador";
import { reconciliarColumnas } from "@/lib/canvas-paneles-ficha";

const CANVAS_LAYOUT_DEBOUNCE_MS = 800;

interface LayoutColumns {
  left: string[];
  right: string[];
}

const DEFAULT_LAYOUT_COLUMNS_V2: LayoutColumns = {
  left: ["routine_workbench", "metricas_1rm"],
  right: ["puesta_a_punto", "salud_anamnesis", "administracion", "activity_feed"],
};

const DEFAULT_ISLAND_ORDER = [
  "timeline",
  "routine_workbench",
  "metricas_1rm",
  "puesta_a_punto",
  "salud_anamnesis",
  "administracion",
  "activity_feed",
];

/** Todos los paneles de la ficha: los que cuenta y lista «Personalizar paneles». */
export const PANELES_FICHA: readonly string[] = DEFAULT_ISLAND_ORDER;

/** El mismo valor para cada panel: nada plegado (`false`) o todo a la vista (`true`). */
const paraTodos = (valor: boolean): Record<string, boolean> =>
  Object.fromEntries(DEFAULT_ISLAND_ORDER.map((id) => [id, valor]));

/** Cómo se llama cada panel en la pantalla. */
export const NOMBRE_PANEL: Readonly<Record<string, string>> = {
  timeline: "Sesiones",
  activity_feed: "Actividad",
  routine_workbench: "Rutina",
  metricas_1rm: "Cargas y 1RM",
  puesta_a_punto: "Puesta a punto",
  salud_anamnesis: "Salud y molestias",
  administracion: "Gestión administrativa",
};

/** Disposición, orden y visibilidad de las islas de la ficha, con su persistencia. */
export function useCanvasFicha(viewerId: string | null) {
  "use no memo"; // Igual que la ficha antes de partirla: sin React Compiler.

  // Canvas State & Persistence v2 (GOZS-395 / Issue #355 / Página 5 PDF)
  // La disposición es de quien mira la ficha, no del entrenador del alumno: con otra clave, dos personas en el
  // mismo navegador se veían (y se subían) el orden de la otra. Sin sesión (demo) queda en «default».
  const duenio = viewerId ?? "default";
  const storageKeyV1 = `gozster_canvas_layout_${duenio}`;
  const storageKeyV2 = `gozster_canvas_layout_v2_${duenio}`;

  const [isPersonalizing, setIsPersonalizing] = React.useState(false);

  const [liveAnnouncement, setLiveAnnouncement] = React.useState("");
  const announce = React.useCallback((message: string) => {
    setLiveAnnouncement(message);
  }, []);

  const [layoutColumns, setLayoutColumns] = React.useState<LayoutColumns>(DEFAULT_LAYOUT_COLUMNS_V2);

  const [collapsedIslands, setCollapsedIslands] = React.useState<Record<string, boolean>>(() => paraTodos(false));
  const [visibleIslands, setVisibleIslands] = React.useState<Record<string, boolean>>(() => paraTodos(true));
  const [isConfigModalOpen, setIsConfigModalOpen] = React.useState(false);

  // GOZS-1590: el layout persiste por entrenador en la DB (debounce); localStorage es solo caché.
  const guardadoPendienteRef = React.useRef<CanvasLayoutV2 | null>(null);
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
    (payload: CanvasLayoutV2) => {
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
      cols: LayoutColumns,
      collapsed: Record<string, boolean>,
      feedRail: boolean,
      visible?: Record<string, boolean>
    ) => {
      const payload: CanvasLayoutV2 = {
        version: 2,
        leftColumn: cols.left,
        rightColumn: cols.right,
        order: ["timeline", ...cols.left, ...cols.right],
        collapsed,
        feedRail,
        visible: visible ?? visibleIslands,
      };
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

  const resetLayout = () => {
    setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
    setCollapsedIslands(paraTodos(false));
    setVisibleIslands(paraTodos(true));
    setIsFeedRailCollapsed(false);
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        localStorage.removeItem(storageKeyV2);
        localStorage.removeItem(storageKeyV1);
      } catch {}
    }
    // GOZS-1590: el default también se guarda en la DB; si no, la próxima carga traería el anterior.
    programarGuardadoRemoto({
      version: 2,
      leftColumn: DEFAULT_LAYOUT_COLUMNS_V2.left,
      rightColumn: DEFAULT_LAYOUT_COLUMNS_V2.right,
      order: DEFAULT_ISLAND_ORDER,
      collapsed: paraTodos(false),
      visible: paraTodos(true),
      feedRail: false,
    });
    announce("Orden de los paneles restablecido");
  };

  const [isFeedRailCollapsed, setIsFeedRailCollapsed] = React.useState(false);
  const [draggedIslandId, setDraggedIslandId] = React.useState<string | null>(null);
  const [dropTargetIslandId, setDropTargetIslandId] = React.useState<string | null>(null);

  // Carga inicial y migración v1 -> v2 (GOZS-395)
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.localStorage) return;

    try {
      // 1. Intentar cargar versión v2
      const savedV2 = localStorage.getItem(storageKeyV2);
      if (savedV2) {
        const parsed = JSON.parse(savedV2);
        if (parsed && typeof parsed === "object") {
          if (Array.isArray(parsed.leftColumn) && Array.isArray(parsed.rightColumn)) {
            // Lo guardado puede ser anterior a un panel: lo nuevo entra en su lugar por defecto.
            setLayoutColumns(
              reconciliarColumnas({ left: parsed.leftColumn, right: parsed.rightColumn }, DEFAULT_LAYOUT_COLUMNS_V2),
            );
          }
          if (parsed.collapsed && typeof parsed.collapsed === "object") {
            setCollapsedIslands((prev) => ({ ...prev, ...parsed.collapsed }));
          }
          if (parsed.visible && typeof parsed.visible === "object") {
            setVisibleIslands((prev) => ({ ...prev, ...parsed.visible }));
          }
          if (typeof parsed.feedRail === "boolean") {
            setIsFeedRailCollapsed(parsed.feedRail);
          }
          return;
        }
      }

      // 2. Si no hay v2, verificar si existe clave previa v1 en localStorage
      const savedV1 = localStorage.getItem(storageKeyV1);
      if (savedV1) {
        // Descartar de forma segura la configuración v1 y aplicar layout default v2
        try {
          localStorage.removeItem(storageKeyV1);
        } catch {}
        setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
        try {
          localStorage.setItem(
            storageKeyV2,
            JSON.stringify({
              version: 2,
              leftColumn: DEFAULT_LAYOUT_COLUMNS_V2.left,
              rightColumn: DEFAULT_LAYOUT_COLUMNS_V2.right,
              order: DEFAULT_ISLAND_ORDER,
              collapsed: paraTodos(false),
              visible: paraTodos(true),
              feedRail: false,
            })
          );
        } catch {}
      } else {
        // Inicialización fresca default v2
        setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
      }
    } catch {
      // Fallback seguro ante fallos de parseo
      setLayoutColumns(DEFAULT_LAYOUT_COLUMNS_V2);
    }
  }, [storageKeyV1, storageKeyV2]);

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
        setLayoutColumns(
          reconciliarColumnas({ left: remoto.leftColumn, right: remoto.rightColumn }, DEFAULT_LAYOUT_COLUMNS_V2),
        );
        if (remoto.collapsed) setCollapsedIslands((prev) => ({ ...prev, ...remoto.collapsed }));
        if (remoto.visible) setVisibleIslands((prev) => ({ ...prev, ...remoto.visible }));
        if (typeof remoto.feedRail === "boolean") setIsFeedRailCollapsed(remoto.feedRail);
        try {
          localStorage.setItem(storageKeyV2, JSON.stringify(remoto));
        } catch {}
        return;
      }
      let local: CanvasLayoutV2 | null = null;
      try {
        local = parsearCanvasLayout(JSON.parse(localStorage.getItem(storageKeyV2) ?? "null"));
      } catch {}
      if (local) void guardarCanvasLayoutEntrenador(local);
    });
    return () => {
      cancelado = true;
    };
  }, [storageKeyV2]);

  const moveIslandUp = (id: string) => {
    if (id === "timeline") return;
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const idx = prev.left.indexOf(id);
        if (idx > 0) {
          const nextLeft = [...prev.left];
          const temp = nextLeft[idx - 1]!;
          nextLeft[idx - 1] = nextLeft[idx]!;
          nextLeft[idx] = temp;
          const next = { ...prev, left: nextLeft };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido hacia arriba`);
          return next;
        }
        return prev;
      }
      if (prev.right.includes(id)) {
        const idx = prev.right.indexOf(id);
        if (idx > 0) {
          const nextRight = [...prev.right];
          const temp = nextRight[idx - 1]!;
          nextRight[idx - 1] = nextRight[idx]!;
          nextRight[idx] = temp;
          const next = { ...prev, right: nextRight };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido hacia arriba`);
          return next;
        }
        return prev;
      }
      return prev;
    });
  };

  const moveIslandDown = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const idx = prev.left.indexOf(id);
        if (idx < prev.left.length - 1) {
          const nextLeft = [...prev.left];
          const temp = nextLeft[idx + 1]!;
          nextLeft[idx + 1] = nextLeft[idx]!;
          nextLeft[idx] = temp;
          const next = { ...prev, left: nextLeft };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido hacia abajo`);
          return next;
        }
        return prev;
      }
      if (prev.right.includes(id)) {
        const idx = prev.right.indexOf(id);
        if (idx < prev.right.length - 1) {
          const nextRight = [...prev.right];
          const temp = nextRight[idx + 1]!;
          nextRight[idx + 1] = nextRight[idx]!;
          nextRight[idx] = temp;
          const next = { ...prev, right: nextRight };
          saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
          announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido hacia abajo`);
          return next;
        }
        return prev;
      }
      return prev;
    });
  };

  const moveIslandLeft = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.right.includes(id)) {
        const nextRight = prev.right.filter((it) => it !== id);
        const nextLeft = [...prev.left, id];
        const next = { left: nextLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido a la columna izquierda`);
        return next;
      }
      return prev;
    });
  };

  const moveIslandRight = (id: string) => {
    setLayoutColumns((prev) => {
      if (prev.left.includes(id)) {
        const nextLeft = prev.left.filter((it) => it !== id);
        const nextRight = [...prev.right, id];
        const next = { left: nextLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Panel ${NOMBRE_PANEL[id] ?? ""} movido a la columna derecha`);
        return next;
      }
      return prev;
    });
  };

  const separateIslandToOwnRow = (id: string) => {
    announce(`Panel ${NOMBRE_PANEL[id] ?? ""} expandido a ancho completo`);
  };

  const resizeIslandWidth = (id: string, delta: number) => {
    // Soporte para fractional units / minmax en filas adaptables
  };

  const toggleIslandVisibility = (id: string) => {
    setVisibleIslands((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveLayoutToStorage(layoutColumns, collapsedIslands, isFeedRailCollapsed, next);
      announce(`Panel ${NOMBRE_PANEL[id] ?? ""} ${next[id] ? "visible" : "oculto"}`);
      return next;
    });
  };

  const toggleCollapseIsland = (id: string) => {
    setCollapsedIslands((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveLayoutToStorage(layoutColumns, next, isFeedRailCollapsed);
      announce(`Panel ${NOMBRE_PANEL[id] ?? ""} ${next[id] ? "colapsado" : "expandido"}`);
      return next;
    });
  };

  const toggleFeedRail = () => {
    setIsFeedRailCollapsed((prev) => {
      const next = !prev;
      saveLayoutToStorage(layoutColumns, collapsedIslands, next);
      announce(`Panel Actividad ${next ? "plegado al costado" : "expandido"}`);
      return next;
    });
  };

  const handleDragStart = (id: string) => (e: React.DragEvent) => {
    setDraggedIslandId(id);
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
    if (!sourceId || sourceId === targetId) {
      setDraggedIslandId(null);
      setDropTargetIslandId(null);
      return;
    }

    setLayoutColumns((prev) => {
      const cleanLeft = prev.left.filter((it) => it !== sourceId);
      const cleanRight = prev.right.filter((it) => it !== sourceId);

      if (cleanLeft.includes(targetId)) {
        const tIdx = cleanLeft.indexOf(targetId);
        const nextLeft = [...cleanLeft];
        nextLeft.splice(tIdx + 1, 0, sourceId);
        const next = { left: nextLeft, right: cleanRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Panel ${NOMBRE_PANEL[sourceId] ?? ""} movido en columna izquierda`);
        return next;
      }

      if (cleanRight.includes(targetId)) {
        const tIdx = cleanRight.indexOf(targetId);
        const nextRight = [...cleanRight];
        nextRight.splice(tIdx + 1, 0, sourceId);
        const next = { left: cleanLeft, right: nextRight };
        saveLayoutToStorage(next, collapsedIslands, isFeedRailCollapsed);
        announce(`Panel ${NOMBRE_PANEL[sourceId] ?? ""} movido en columna derecha`);
        return next;
      }

      return prev;
    });

    setDraggedIslandId(null);
    setDropTargetIslandId(null);
  };

  const mostrarTodas = () => {
    // Lo que guardó una versión más nueva (un panel que acá no existe) queda como estaba.
    const allVisible = { ...visibleIslands, ...paraTodos(true) };
    setVisibleIslands(allVisible);
    saveLayoutToStorage(layoutColumns, collapsedIslands, isFeedRailCollapsed, allVisible);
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

    const isLeft = layoutColumns.left.includes(islandId);
    const isRight = layoutColumns.right.includes(islandId);
    const colList = isLeft ? layoutColumns.left : isRight ? layoutColumns.right : [];
    const colIndex = colList.indexOf(islandId);

    const isSharedRow = false;
    const currentWidth = isLeft ? 67 : isRight ? 33 : 100;

    const canMoveUp = colIndex > 0;
    const canMoveDown = colIndex < colList.length - 1;
    const canMoveLeft = isRight;
    const canMoveRight = isLeft;

    const onMoveUp = () => moveIslandUp(islandId);
    const onMoveDown = () => moveIslandDown(islandId);
    const onMoveLeft = () => moveIslandLeft(islandId);
    const onMoveRight = () => moveIslandRight(islandId);
    const onSeparateRow = () => separateIslandToOwnRow(islandId);
    const onResizeWidth = (delta: number) => resizeIslandWidth(islandId, delta);
    const onHide = () => toggleIslandVisibility(islandId);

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

  return {
    isPersonalizing,
    setIsPersonalizing,
    liveAnnouncement,
    announce,
    layoutColumns,
    collapsedIslands,
    visibleIslands,
    isConfigModalOpen,
    setIsConfigModalOpen,
    isFeedRailCollapsed,
    toggleFeedRail,
    toggleCollapseIsland,
    toggleIslandVisibility,
    mostrarTodas,
    resetLayout,
    propsIsla,
    panelALaVista,
    irAPanel,
  };
}

export type CanvasFicha = ReturnType<typeof useCanvasFicha>;
