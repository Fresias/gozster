import * as React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StudentDetail } from "@/components/coach/student-detail";
import {
  IslaTimelineRibbon,
  IslaActivityFeed,
  IslaRoutineWorkbench,
  IslaMetricas1RM,
  IslaSaludAnamnesis,
  IslaAdministrativa,
  IslaCardShell,
} from "@/components/coach/student-detail/islas";
import { DEMO_ALUMNOS } from "@/__tests__/fixtures/coach-demo-dataset";
import type { Perfil } from "@/types/database.types";

/**
 * SUITE DE QA EXHAUSTIVA: MATRIZ DE INTERACCIONES Y POSIBILIDADES DEL USUARIO
 * Gobernanza: PM-GOZster & @qa-eng
 *
 * Cobertura de todos los flujos posibles que un entrenador puede ejecutar en el Canvas de Islas:
 * 1. Mover elementos (arriba, abajo, izquierda, derecha, separar a fila propia, límites de fila)
 * 2. Drag & Drop (dragstart, dragover con drop zone indicator, dragleave, drop en destino, self-drop seguro)
 * 3. Modificar elementos (ancho del panel: medio, su columna, o entero, las dos; un botón que conmuta)
 * 4. Activar/Desactivar (Modo Canvas ON/OFF, switches de visibilidad de las 6 islas, reset layout)
 * 5. Tocar elementos (colapso [-]/[+] sin desmontar estado, resumen compacto)
 * 6. Flujo clínico & bitácora (segmented control de dolor, auto-guardado onBlur en bitácora, anamnesis)
 * 7. Flujo administrativo (tabs internos de cuota, contratación, staff y configuración)
 * 8. Persistencia y resiliencia (localStorage, hidratación, fallback ante JSON corrupto)
 */

describe("QA Matrix: Todas las Interacciones y Posibilidades del Usuario en el Canvas Modular", () => {
  const alumnoLucas: Perfil = {
    ...DEMO_ALUMNOS[0]!,
    id: "demo-alumno-lucas",
    nombre_completo: "Lucas Giménez",
    email: "lucas.gimenez@demo.gozster.com",
    estado_membresia: "ACTIVA",
  };

  const mockHistoricalLoads = [
    {
      sesion: {
        id: "ses-1",
        alumno_id: alumnoLucas.id,
        plan_id: "plan-1",
        dia_id: "dia-1",
        fecha: "2026-10-15T10:00:00Z",
        duracion_minutos: 45,
        rpe_promedio: 8,
        volumen_total_kg: 3450,
      },
      series: [
        {
          id: "s-1",
          sesion_id: "ses-1",
          ejercicio_id: "ej-1",
          ejercicioNombre: "Sentadilla Trasera",
          peso_kg: 100,
          reps_hechas: 8,
          rpe_real: 8,
        },
      ],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderDefaultStudentDetail = (extraProps = {}) => {
    return renderToStaticMarkup(
      <StudentDetail
        alumno={alumnoLucas}
        activeTab="rutina_actual"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        historialCargas={mockHistoricalLoads as any}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
        {...extraProps}
      />
    );
  };

  // =========================================================================
  // 1. FLUJO DE MOVER ELEMENTOS (POSICIONAMIENTO RELATIVO Y MATRIZ DE FILAS)
  // =========================================================================
  describe("1. Mover Elementos (Reordenamiento por Asa y Matriz de Filas)", () => {
    it("1.1 Fuera de Personalizar no se renderizan asas ni flechas visibles en las 6 islas", () => {
      const html = renderDefaultStudentDetail({ activeTab: "registros_sesiones" });

      expect(html).toContain('data-testid="isla-timeline-ribbon"');
      expect(html).toContain('data-testid="isla-activity-feed"');
      expect(html).toContain('data-testid="isla-routine-workbench"');
      expect(html).toContain('data-testid="isla-metricas-1rm"');
      expect(html).toContain('data-testid="isla-salud-anamnesis"');
      expect(html).toContain('data-testid="isla-administrativa"');
      expect(html).not.toContain('data-testid="move-up-timeline"');
      expect(html).not.toContain("⠿");
    });

    it("1.2 En modo Personalizar (isCanvasMode=true), cada isla expone el botón size-8 con grip-vertical", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="timeline"
          title="Últimas sesiones"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          canMoveUp={false}
          onMoveUp={vi.fn()}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).toContain('data-testid="drag-handle-timeline"');
      expect(html).toContain("s-icon-btn s-icon-btn--sm");
      expect(html).toContain("border-dashed border-input");
    });

    it("1.3 La última isla en modo Personalizar expone su drag-handle sin flechas visibles", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="administracion"
          title="Membresía"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          canMoveDown={false}
          onMoveDown={vi.fn()}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).toContain('data-testid="drag-handle-administracion"');
      expect(html).not.toContain("⬇️");
    });

    it("1.4 Una isla compartida en modo Personalizar exhibe asa grip-vertical sin flechas visibles (⬅️/➡️)", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="shared-left"
          title="Isla Izquierda"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          isSharedRow={true}
          currentWidth={50}
          onResizeWidth={vi.fn()}
          onSeparateRow={vi.fn()}
          onMoveLeft={vi.fn()}
          onMoveRight={vi.fn()}
          canMoveLeft={true}
          canMoveRight={true}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).toContain('data-testid="drag-handle-shared-left"');
      expect(html).not.toContain("⬅️");
      expect(html).not.toContain("➡️");
    });

    // Reescrito con «Ficha · personalizar paneles»: el botón «⤢» de la fila compartida (que la ficha nunca
    // llegó a mostrar) es ahora el botón de ancho del panel, que lo pasa a ocupar las dos columnas.
    it("1.5 Un panel medio en Personalizar exhibe el botón de ancho para pasar a ocupar las dos columnas (100%)", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="shared-elem"
          title="Isla Compartida"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          isSharedRow={true}
          currentWidth={67}
          onResizeWidth={vi.fn()}
          onSeparateRow={vi.fn()}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      const boton = html.match(/<button[^>]*data-testid="ancho-shared-elem"[^>]*>/);
      expect(boton).not.toBeNull();
      expect(boton![0]).toContain('aria-label="Panel Isla Compartida a lo ancho"');
      expect(boton![0]).toContain('aria-pressed="false"');
      expect(boton![0]).toContain('title="Ocupar las dos columnas"');
    });
  });

  // =========================================================================
  // 2. FLUJO DE DRAG & DROP ENTRE ISLAS
  // =========================================================================
  describe("2. Drag & Drop de Islas Autónomas", () => {
    it("2.1 En modo Personalizar (isCanvasMode=true), cada isla cuenta con su drag handle grip-vertical con testid", () => {
      const ids = [
        "timeline",
        "activity_feed",
        "routine_workbench",
        "metricas_1rm",
        "salud_anamnesis",
        "administracion",
      ];
      for (const id of ids) {
        const html = renderToStaticMarkup(
          <IslaCardShell
            id={id}
            title={id}
            isCollapsed={false}
            onToggleCollapse={vi.fn()}
            isCanvasMode={true}
          >
            <div>Contenido</div>
          </IslaCardShell>
        );
        expect(html).toContain(`data-testid="drag-handle-${id}"`);
      }
    });

    it("2.2 Cuando una isla es destino de arrastre (isDragTarget=true), renderiza la zona visual de drop", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="drop-target-sample"
          title="Target Sample"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          isDragTarget={true}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).toContain('data-testid="isla-drop-zone-drop-target-sample"');
      expect(html).not.toContain("animate-pulse");
      expect(html).toContain("border-2 border-primary bg-accent");
    });

    it("2.3 En reposo (isDragTarget=false), la zona visual de drop no se renderiza en el DOM", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="idle-sample"
          title="Idle Sample"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={false}
          isDragTarget={false}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).not.toContain('data-testid="isla-drop-zone-idle-sample"');
    });
  });

  // =========================================================================
  // 3. FLUJO DE MODIFICAR ELEMENTOS (ANCHO DEL PANEL: MEDIO O ENTERO)
  // Reescrito con «Ficha · personalizar paneles»: los botones −/+ con porcentaje y límites de 25 % y 75 %
  // (que la ficha nunca llegó a mostrar: `isSharedRow` era siempre `false`) dejan su lugar a un solo botón que
  // conmuta entre los dos anchos que existen. Los clics y el teclado se prueban en ficha-paneles-ancho.spec.tsx.
  // =========================================================================
  describe("3. Modificar Elementos (Ancho del panel: medio o entero)", () => {
    const panel = (currentWidth: number, extra: Partial<React.ComponentProps<typeof IslaCardShell>> = {}) =>
      renderToStaticMarkup(
        <IslaCardShell
          id="resize-sample"
          title="Resize Sample"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          isSharedRow={currentWidth < 100}
          currentWidth={currentWidth}
          onResizeWidth={vi.fn()}
          onSeparateRow={vi.fn()}
          {...extra}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );
    const botonAncho = (html: string) => html.match(/<button[^>]*data-testid="ancho-resize-sample"[^>]*>/)?.[0];

    it("3.1 Un panel medio (Personalizar activo) expone un solo botón de ancho, sin presionar, y ya no hay −/+ ni porcentaje", () => {
      for (const ancho of [67, 33]) {
        const html = panel(ancho);
        expect(botonAncho(html)).toContain('aria-pressed="false"');
        expect(botonAncho(html)).toContain('title="Ocupar las dos columnas"');
        expect(html).not.toContain('data-testid="resize-dec-resize-sample"');
        expect(html).not.toContain('data-testid="resize-inc-resize-sample"');
        expect(html).not.toContain('data-testid="separate-row-resize-sample"');
        expect(html).not.toMatch(/\d+ %/);
      }
    });

    it("3.2 Un panel entero (100) expone el mismo botón presionado, para volver a su columna", () => {
      const html = panel(100);
      expect(botonAncho(html)).toContain('aria-pressed="true"');
      expect(botonAncho(html)).toContain('title="Volver a su columna"');
      // El nombre no cambia con el estado: lo que cambia es `aria-pressed`.
      expect(botonAncho(html)).toContain('aria-label="Panel Resize Sample a lo ancho"');
    });

    it("3.3 Sin Personalizar, o sin quien cambie el ancho, el botón no está", () => {
      expect(botonAncho(panel(67, { isCanvasMode: false }))).toBeUndefined();
      expect(botonAncho(panel(67, { onResizeWidth: undefined }))).toBeUndefined();
    });
  });

  // =========================================================================
  // 4. FLUJO DE ACTIVAR / DESACTIVAR (MODO CANVAS, VISIBILIDAD Y RESET)
  // =========================================================================
  describe("4. Activar / Desactivar (Modo Canvas, Visibilidad y Reset de Layout)", () => {
    it("4.1 El botón 'Personalizar' permite alternar entre vista Zen y modo de reorganización", () => {
      const html = renderDefaultStudentDetail();

      expect(html).toContain('data-testid="btn-modo-canvas"');
      expect(html).toContain("Personalizar");
    });

    it("4.2 La opción 'Personalizar paneles' del menú ⋯ exhibe el contador de visibilidad 8/8 por defecto", () => {
      const html = renderDefaultStudentDetail({ headerMenuOpen: true });

      // Ocho paneles desde que existe «Ejercicios por día» (siete con «Puesta a punto»): el total sale de la lista
      // de paneles, no de un número fijo.
      expect(html).toContain('data-testid="btn-configurar-islas"');
      expect(html).toContain("Personalizar paneles (8/8)");
    });

    it("4.3 En modo Zen normal (!isCanvasMode), no se renderiza asa ni flechas visibles", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="zen-check"
          title="Zen Check"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={false}
          onMoveUp={vi.fn()}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).not.toContain('data-testid="drag-handle-zen-check"');
      expect(html).not.toContain("⠿");
    });

    it("4.4 En Modo Canvas activo (isCanvasMode=true), el asa grip-vertical es visible y exhibe bordes punteados", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="canvas-active-check"
          title="Canvas Active Check"
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          isCanvasMode={true}
          onMoveUp={vi.fn()}
        >
          <div>Contenido</div>
        </IslaCardShell>
      );

      expect(html).toContain("border-dashed border-input");
      expect(html).toContain("cursor-grab");
      expect(html).toContain('data-testid="drag-handle-canvas-active-check"');
    });
  });

  // =========================================================================
  // 5. FLUJO DE TOCAR ELEMENTOS (COLAPSO CON MEMORIA SIN DESMONTAR ESTADO)
  // =========================================================================
  describe("5. Tocar Elementos (Colapso y Preservación de Estado)", () => {
    it("5.1 Cada isla cuenta con su botón de colapso explícito [-] / [+]", () => {
      const html = renderDefaultStudentDetail({ activeTab: "registros_sesiones" });

      expect(html).toContain('data-testid="collapse-btn-timeline"');
      expect(html).toContain('data-testid="collapse-btn-activity_feed"');
      expect(html).toContain('data-testid="collapse-btn-routine_workbench"');
      expect(html).toContain('data-testid="collapse-btn-metricas_1rm"');
      expect(html).toContain('data-testid="collapse-btn-salud_anamnesis"');
      expect(html).toContain('data-testid="collapse-btn-administracion"');
    });

    it("5.2 Cuando una isla está colapsada (isCollapsed=true), muestra el resumen compacto y oculta el cuerpo sin desmontarlo", () => {
      const html = renderToStaticMarkup(
        <IslaCardShell
          id="sample-collapse"
          title="Métricas de Carga"
          isCollapsed={true}
          onToggleCollapse={vi.fn()}
          compactSummary={<span>Resumen: 1RM Sentadilla 140kg</span>}
        >
          <div data-testid="internal-content">Texto que no debe perderse</div>
        </IslaCardShell>
      );

      // Botón muestra estado expandir
      expect(html).toContain('aria-label="Expandir panel Métricas de Carga"');
      // Resumen compacto visible
      expect(html).toContain('data-testid="isla-collapsed-summary-sample-collapse"');
      expect(html).toContain("Resumen: 1RM Sentadilla 140kg");
      // Contenido interno preservado en el DOM con clase hidden (sin desmontar)
      expect(html).toContain('data-testid="internal-content"');
      expect(html).toContain("hidden");
    });
  });

  // =========================================================================
  // 6. FLUJO CLÍNICO & BITÁCORA DEL ENTRENADOR
  // =========================================================================
  describe("6. Flujo de Clínica, Anamnesis y Bitácora del Entrenador", () => {
    it("6.1 La sección clínica incluye el Segmented Control de molestia con estados Pendiente y Atendido", () => {
      const html = renderToStaticMarkup(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          evaDolorActual={3}
          zonaDolorActual="Hombro derecho"
        />
      );

      expect(html).toContain("Pendiente");
      expect(html).toContain("Atendido");
      // P07: título del Alert "Dolor {nivel} · {zona} · EVA {n}"
      expect(html).toMatch(/Dolor leve · hombro derecho · EVA (<!-- -->)?3/);
    });

    it("6.2 La bitácora del entrenador expone auto-guardado en la ficha y botón de confirmación", () => {
      const html = renderToStaticMarkup(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          evaDolorActual={3}
          zonaDolorActual="Hombro derecho"
        />
      );

      expect(html).toContain("bitácora de intervención del entrenador");
      expect(html).toContain("Nota de intervención");
      expect(html).toContain("Se guarda al salir del campo.");
    });

    it("6.3 La anamnesis inicial expone los 4 datos clínicos clave sin inventarlos cuando faltan", () => {
      const html = renderToStaticMarkup(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          anamnesisData={{ objetivo: "Volver a correr" }}
        />
      );

      expect(html).toContain("Volver a correr");
      // Los tres que faltan se muestran como «—».
      expect(html.match(/<dd[^>]*>—<\/dd>/g)).toHaveLength(3);
      expect(html).toContain("Objetivo");
      expect(html).toContain("Frecuencia");
      expect(html).toContain("Molestia previa");
      expect(html).toContain("Cirugías");
      expect(html).not.toContain("Hipertrofia &amp; Fuerza");
      expect(html).not.toContain("4 días / semana");

      // Sin ningún dato no hay cuadro de rayas: una línea dice el estado del cuestionario.
      const vacio = renderToStaticMarkup(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          estadoCuestionario="Cuestionario inicial sin respuestas"
        />
      );
      expect(vacio).toContain("Cuestionario inicial sin respuestas");
      expect(vacio).not.toContain("<dd");
    });
  });

  // =========================================================================
  // 7. FLUJO ADMINISTRATIVO Y PESTAÑAS INTERNAS
  // =========================================================================
  describe("7. Flujo Administrativo y Pestañas Internas", () => {
    it("7.1 La isla administrativa exhibe las 4 pestañas sobrias para navegar entre módulos", () => {
      const html = renderToStaticMarkup(
        <IslaAdministrativa
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          suscripcionNode={<div>Suscripción</div>}
          historialPagosNode={<div>Historial Pagos</div>}
          contratacionNode={<div>Contratación</div>}
          chatResponsableNode={<div>Chat</div>}
          nivelVistaNode={<div>Nivel Vista</div>}
          cuestionarioNode={<div>Cuestionario</div>}
        />
      );

      expect(html).toContain("Cuota &amp; Historial");
      expect(html).toContain("Contratación &amp; Renovación");
      expect(html).toContain("Equipo y chat");
      expect(html).toContain("Nivel de vista y anamnesis");
    });
  });

  // =========================================================================
  // 8. CABECERA ZEN Y GRUPOS COMPACTOS
  // =========================================================================
  describe("8. Cabecera Zen y Clústeres de Acción Sintéticos", () => {
    it("8.1 Expone 'Enviar mensaje' como acción primaria y WhatsApp dentro del menú ⋯", () => {
      const html = renderDefaultStudentDetail({ headerMenuOpen: true });

      expect(html).toContain('data-testid="enviar-mensaje-btn"');
      expect(html).toContain('data-testid="whatsapp-direct-btn"');
      expect(html).toContain("Enviar mensaje");
      expect(html).toContain("Escribir por WhatsApp");
      expect(html).not.toContain("💬");
      expect(html).not.toContain("📱");
    });

    it("8.2 Expone Personalizar como botón de ícono y Personalizar paneles en el menú ⋯", () => {
      const html = renderDefaultStudentDetail({ headerMenuOpen: true });

      expect(html).toContain('data-testid="btn-modo-canvas"');
      expect(html).toContain('data-testid="btn-configurar-islas"');
    });

    it("8.3 Muestra el estado del alumno y score de salud de manera sobria y legible", () => {
      const html = renderDefaultStudentDetail();

      expect(html).toContain("Lucas Giménez");
      // Objetivo Ficha.html: estado en badges con texto, sin puntaje de salud en la cabecera
      expect(html).not.toContain("Salud:");
      expect(html).toContain("Al día");
    });
  });

  // =========================================================================
  // 9. AUDITORÍA MATEMÁTICA Y ALGORÍTMICA DE TRANSFORMACIÓN DE FILAS (CANVAS)
  // =========================================================================
  describe("9. Lógica Algorítmica de Manipulación y Seguridad del Canvas", () => {
    interface CanvasRow {
      id: string;
      items: string[];
      widths?: Record<string, number>;
    }

    const moveIslandUpReducer = (prev: CanvasRow[], id: string): CanvasRow[] => {
      const rIdx = prev.findIndex((r) => r.items.includes(id));
      if (rIdx === -1) return prev;
      const row = prev[rIdx]!;
      if (row.items.length > 1) {
        const remaining = row.items.filter((it) => it !== id);
        const nextRows = [...prev];
        nextRows[rIdx] = { ...row, items: remaining, widths: undefined };
        nextRows.splice(rIdx, 0, { id: `row-${id}-up`, items: [id] });
        return nextRows;
      }
      if (rIdx <= 0) return prev;
      const nextRows = [...prev];
      const temp = nextRows[rIdx - 1]!;
      nextRows[rIdx - 1] = nextRows[rIdx]!;
      nextRows[rIdx] = temp;
      return nextRows;
    };

    const moveIslandDownReducer = (prev: CanvasRow[], id: string): CanvasRow[] => {
      const rIdx = prev.findIndex((r) => r.items.includes(id));
      if (rIdx === -1) return prev;
      const row = prev[rIdx]!;
      if (row.items.length > 1) {
        const remaining = row.items.filter((it) => it !== id);
        const nextRows = [...prev];
        nextRows[rIdx] = { ...row, items: remaining, widths: undefined };
        nextRows.splice(rIdx + 1, 0, { id: `row-${id}-down`, items: [id] });
        return nextRows;
      }
      if (rIdx >= prev.length - 1) return prev;
      const nextRows = [...prev];
      const temp = nextRows[rIdx + 1]!;
      nextRows[rIdx + 1] = nextRows[rIdx]!;
      nextRows[rIdx] = temp;
      return nextRows;
    };

    const resizeIslandReducer = (prev: CanvasRow[], id: string, delta: number): CanvasRow[] => {
      const rIdx = prev.findIndex((r) => r.items.includes(id));
      if (rIdx === -1) return prev;
      const row = prev[rIdx]!;
      if (row.items.length !== 2) return prev;
      const otherId = row.items.find((it) => it !== id)!;
      const currentW = row.widths?.[id] ?? 50;
      const nextW = Math.max(25, Math.min(75, currentW + delta));
      const otherW = 100 - nextW;
      const nextRows = [...prev];
      nextRows[rIdx] = {
        ...row,
        widths: {
          [id]: nextW,
          [otherId]: otherW,
        },
      };
      return nextRows;
    };

    const dropIslandReducer = (prev: CanvasRow[], sourceId: string, targetId: string): CanvasRow[] => {
      if (!sourceId || sourceId === targetId) return prev;
      const cleaned = prev
        .map((r) => ({
          ...r,
          items: r.items.filter((it) => it !== sourceId),
          widths: undefined,
        }))
        .filter((r) => r.items.length > 0);

      const targetRowIdx = cleaned.findIndex((r) => r.items.includes(targetId));
      if (targetRowIdx === -1) return prev;

      const targetRow = cleaned[targetRowIdx]!;
      const tColIdx = targetRow.items.indexOf(targetId);

      const newItems = [...targetRow.items];
      newItems.splice(tColIdx + 1, 0, sourceId);

      const nextRows = [...cleaned];
      nextRows[targetRowIdx] = { ...targetRow, items: newItems, widths: undefined };
      return nextRows;
    };

    it("9.1 moveUp en fila individual intercambia posiciones con la fila superior", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["routine_workbench"] },
      ];
      const result = moveIslandUpReducer(initial, "routine_workbench");
      expect(result[0]!.items).toEqual(["routine_workbench"]);
      expect(result[1]!.items).toEqual(["timeline"]);
    });

    it("9.2 moveUp en el tope de la grilla (index 0) no muta el orden y es seguro", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["routine_workbench"] },
      ];
      const result = moveIslandUpReducer(initial, "timeline");
      expect(result).toBe(initial);
    });

    it("9.3 moveUp en fila compartida desacopla el elemento a su propia fila inmediatamente arriba", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["routine_workbench", "metricas_1rm"] },
      ];
      const result = moveIslandUpReducer(initial, "metricas_1rm");
      expect(result.length).toBe(3);
      expect(result[1]!.items).toEqual(["metricas_1rm"]);
      expect(result[2]!.items).toEqual(["routine_workbench"]);
    });

    it("9.4 moveDown al pie de la grilla no muta el orden", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["administracion"] },
      ];
      const result = moveIslandDownReducer(initial, "administracion");
      expect(result).toBe(initial);
    });

    it("9.5 moveDown en fila compartida desacopla el elemento a una fila propia inmediatamente abajo", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline", "salud_anamnesis"] },
        { id: "r2", items: ["administracion"] },
      ];
      const result = moveIslandDownReducer(initial, "salud_anamnesis");
      expect(result.length).toBe(3);
      expect(result[0]!.items).toEqual(["timeline"]);
      expect(result[1]!.items).toEqual(["salud_anamnesis"]);
      expect(result[2]!.items).toEqual(["administracion"]);
    });

    it("9.6 resize respeta estrictamente los límites (25% - 75%) y la suma constante 100%", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["salud_anamnesis", "administracion"], widths: { salud_anamnesis: 50, administracion: 50 } },
      ];

      // Reducción reiterada hasta el límite
      let state = initial;
      for (let i = 0; i < 10; i++) {
        state = resizeIslandReducer(state, "salud_anamnesis", -10);
      }
      expect(state[0]!.widths!["salud_anamnesis"]).toBe(25);
      expect(state[0]!.widths!["administracion"]).toBe(75);
      expect(state[0]!.widths!["salud_anamnesis"]! + state[0]!.widths!["administracion"]!).toBe(100);

      // Incremento reiterado hasta el límite
      for (let i = 0; i < 10; i++) {
        state = resizeIslandReducer(state, "salud_anamnesis", +10);
      }
      expect(state[0]!.widths!["salud_anamnesis"]).toBe(75);
      expect(state[0]!.widths!["administracion"]).toBe(25);
      expect(state[0]!.widths!["salud_anamnesis"]! + state[0]!.widths!["administracion"]!).toBe(100);
    });

    it("9.7 drop reubica la isla arrastrada y elimina automáticamente las filas que queden vacías", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["salud_anamnesis"] },
        { id: "r3", items: ["administracion"] },
      ];

      // Arrastrar salud_anamnesis a la fila de timeline
      const result = dropIslandReducer(initial, "salud_anamnesis", "timeline");
      expect(result.length).toBe(2);
      expect(result[0]!.items).toEqual(["timeline", "salud_anamnesis"]);
      expect(result[1]!.items).toEqual(["administracion"]);
    });

    it("9.8 drop sobre la misma isla (self-drop) es una operación inocua", () => {
      const initial: CanvasRow[] = [
        { id: "r1", items: ["timeline"] },
        { id: "r2", items: ["routine_workbench"] },
      ];
      const result = dropIslandReducer(initial, "timeline", "timeline");
      expect(result).toBe(initial);
    });

    it("9.9 tolerancia a fallos: fallback ante JSON corrupto de layout", () => {
      const fallbackRows = [
        { id: "row-timeline", items: ["timeline"] },
        { id: "row-feed", items: ["activity_feed"] },
      ];

      const parseStoredLayout = (raw: string | null) => {
        if (!raw) return fallbackRows;
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.rows) && parsed.rows.length > 0) {
            return parsed.rows;
          }
        } catch {
          // Fallback silencioso
        }
        return fallbackRows;
      };

      expect(parseStoredLayout("{ invalid json //")).toEqual(fallbackRows);
      expect(parseStoredLayout(null)).toEqual(fallbackRows);
      expect(parseStoredLayout("")).toEqual(fallbackRows);
      expect(parseStoredLayout('{"rows":[{"id":"custom","items":["custom_island"]}]}')).toEqual([
        { id: "custom", items: ["custom_island"] },
      ]);
    });
  });
});
