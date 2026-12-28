import { fuentePantalla, rutasPantalla } from "@/__tests__/helpers/fuente-pantallas";
import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import { fuenteFicha } from "@/__tests__/helpers/fuente-ficha";
import { fuenteInicio } from "@/__tests__/helpers/fuente-inicio";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, beforeEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

let mockPathname = "/studio";
const mockPush = vi.fn();
const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "coach-test-id", email: "coach@gozster.test" } },
      }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

import { StudioShell } from "@/components/coach/studio-shell";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import { GestionAlumnos } from "@/components/coach/gestion-alumnos";
import type { DolorActivo } from "@/lib/dolor";
import { resolverEstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import {
  rangoPeriodo,
  mapearRpcAKpis,
  puedeVerMontos,
  type KpisNegocio,
} from "@/lib/kpis-negocio";
import {
  DEMO_ALUMNO_ACTIVIDADES,
  DEMO_GIMNASIO,
  DEMO_KPIS_NEGOCIO,
} from "@/__tests__/fixtures/coach-demo-dataset";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { Perfil } from "@/types/database.types";

/**
 * GOZS-390: Auditoría E2E de Shell, Inicio, Directorio Abierto y Layout Ficha (UX-S, UX-I, UX-D)
 * Referencia: 02-vistas.md §1, §2, §3, §4, 05-qa.md §3
 */
describe("GOZS-390: Auditoría Integral de Stage 3 (Shell, Inicio, Directorio y Ficha Base)", () => {
  // Los destinos de la navegación viven en el registro de secciones, no en el armazón.
  const secciones = fs.readFileSync(path.resolve(__dirname, "../lib/secciones-studio.ts"), "utf-8");
  const shellSource = fuentePantalla("studio-shell.tsx");
  const chatFabSource = fs.readFileSync(
    path.resolve(__dirname, "../components/coach/chat-fab.tsx"),
    "utf-8"
  );
  const studentDetailSource = fuenteFicha();

  const alumnoMock: Perfil = {
    ...MOCK_ALUMNOS[0]!,
    id: "alumno-test-390",
    nombre_completo: "Lucas Giménez",
    email: "lucas.gimenez@ficticio.ar",
    estado_membresia: "ACTIVA",
    created_at: "2026-07-01T10:00:00Z",
    updated_at: "2026-07-01T10:00:00Z",
    profesor_asignado_id: "coach-test-id",
    rol: "ALUMNO",
    fecha_baja: null,
  };

  const defaultDetailProps: StudentDetailProps = {
    alumno: alumnoMock,
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: null,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    onOpenChat: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = "/studio";
    useChatStore.getState().resetToDefaults();
    seedCobrosStore();
    useCoachStudioStore.setState({
      chatAlumnoId: null,
      isChatOpen: false,
      alumnos: DEMO_GIMNASIO.alumnos as any,
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. SHELL (UX-S)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("1. Shell de Navegación (UX-S)", () => {
    it("GIVEN cualquier ruta de Coach Studio THEN existe un único control accesible 'Cerrar sesión' en el menú de cuenta", () => {
      const routes = [
        "/studio",
        "/studio/rutinas",
        "/studio/agenda",
        "/studio/ranking-funcional",
        "/studio/cobros",
        "/studio/dashboard",
      ];

      for (const route of routes) {
        mockPathname = route;
        const html = renderToStaticMarkup(
          <StudioShell>
            <div>Vista {route}</div>
          </StudioShell>
        );

        const matches = html.match(/aria-label="Cerrar sesión"/g) || [];
        expect(matches.length).toBe(1);
        expect(html).toContain('data-testid="studio-account-menu"');
        expect(html).toContain('aria-label="Menú de cuenta"');
        expect(html).toMatch(/Cerrar\s+Sesión/i);
      }

      // No existen botones sueltos de cerrar sesión en topbar o header
      // Archivo por archivo: el armazón está partido y un encabezado no puede «cerrar» en el de otra parte.
      for (const ruta of rutasPantalla("studio-shell.tsx")) {
        expect(fs.readFileSync(ruta, "utf-8"), ruta).not.toMatch(/<header[^>]*>[\s\S]*?aria-label="Cerrar sesión"[\s\S]*?<\/header>/);
      }
    });

    it("GIVEN desktop (1440px) THEN el sidebar agrupa la navegación en Alumnos, Operación y Negocio con Tooltips", () => {
      expect(secciones).toContain('grupo: "Alumnos"');
      expect(secciones).toContain('grupo: "Operación"');
      expect(secciones).toContain('grupo: "Negocio"');

      // Rutas requeridas por sección
      expect(secciones).toContain('ruta: "/studio"');
      expect(secciones).toContain('ruta: "/studio/rutinas"');
      expect(secciones).toContain('testId: "sidebar-routine-builder-btn"');
      expect(secciones).toContain('ruta: "/studio/agenda"');
      expect(secciones).toContain('ruta: "/studio/ranking-funcional"');
      expect(secciones).toContain('ruta: "/studio/cobros"');
      expect(secciones).toContain('ruta: "/studio/dashboard"');

      // Tooltips presentes para estado colapsado
      expect(shellSource).toContain("Tooltip");
      expect(shellSource).toContain("TooltipTrigger");
      expect(shellSource).toContain("TooltipContent");
      expect(shellSource).toContain('side="right"');
    });

    it("GIVEN el buscador rápido ⌘K THEN dispone de atajo de teclado, campo de búsqueda y selector de alumno", () => {
      expect(shellSource).toContain('data-testid="studio-quick-search-input"');
      expect(shellSource).toContain("⌘K");
      expect(shellSource).toContain('key.toLowerCase() === "k"');
      expect(shellSource).toContain("e.metaKey || e.ctrlKey");
      expect(shellSource).toContain("searchInputRef.current?.focus()");
      expect(shellSource).toContain("abrirFichaEnUrl");
      expect(shellSource).toContain('e.key === "Enter"');
    });

    it("GIVEN viewport móvil 390px THEN se renderiza la barra inferior de 5 accesos y se oculta el FAB", () => {
      const html = renderToStaticMarkup(
        <StudioShell>
          <div>Contenido móvil</div>
        </StudioShell>
      );

      expect(html).toContain('data-testid="studio-mobile-bottom-nav"');
      expect(html).toContain('aria-label="Navegación inferior móvil"');
      expect(html).toContain("grid-cols-5");

      // 5 Accesos obligatorios
      expect(html).toContain('aria-label="Inicio"');
      expect(html).toContain('aria-label="Alumnos"');
      expect(html).toContain('aria-label="Agenda"');
      expect(html).toContain('aria-label="Mensajes"');
      expect(html).toContain('aria-label="Más"');

      // FAB flotante eliminado y convertido en Sheet derecho de 400px
      // Studio v3 (L10, K10): el panel de 400 px lo da Sheet lado derecho (acoplado, sin velo).
      expect(chatFabSource).toMatch(/<SheetContent[\s\S]*?side="right"[\s\S]*?modal=\{false\}/);
      expect(chatFabSource).not.toContain("Acceso flotante a mensajería");
      // Sidebar oculto en móvil (<768px)
      expect(shellSource).toContain("hidden md:flex flex-col");
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. INICIO (UX-I)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("2. Vista Inicio (UX-I)", () => {
    it("GIVEN la franja de KPIs THEN renderiza exactamente las 4 tarjetas canónicas", () => {
      const html = renderToStaticMarkup(
        <BusinessKpiStrip
          kpis={DEMO_KPIS_NEGOCIO}
          sinRutina={4}
          totalAlumnos={40}
          sinEntrenarNombres={["Lucas Giménez", "Cecilia Godoy"]}
        />
      );

      expect(html).toContain('data-testid="kpi-ingresos"');
      expect(html).toContain('data-testid="kpi-cobrado"');
      expect(html).toContain('data-testid="kpi-activos"');
      expect(html).toContain('data-testid="kpi-alumnos-al-dia"');
      expect(html).toContain('data-testid="kpi-sin-rutina"');
      expect(html).toContain('data-testid="kpi-sin-entrenar"');

      expect(html).toContain("$800.000");
      expect(html).toContain("32 de 40");
      expect(html).toContain("4");
      expect(html).toContain("Sin entrenar");
      expect(html).toContain("+7 días");
    });

    it("GIVEN el selector de período THEN rangoPeriodo calcula semana, mes y trimestre exactos en hora AR", () => {
      const fecha = new Date("2026-11-05T15:00:00Z");

      const mes = rangoPeriodo("mes", fecha);
      expect(mes.desde).toBe("2026-11-01");
      expect(mes.hasta).toBe("2026-11-30");

      const semana = rangoPeriodo("semana", fecha);
      expect(semana.desde).toBe("2026-11-02");
      expect(semana.hasta).toBe("2026-11-08");

      const trimestre = rangoPeriodo("trimestre", fecha);
      expect(trimestre.desde).toBe("2026-10-01");
      expect(trimestre.hasta).toBe("2026-12-31");
    });

    it("GIVEN el bloque 'Para revisar hoy' THEN prioriza molestias articulares sobre cuotas vencidas", () => {
      const html = renderToStaticMarkup(
        <ParaRevisarHoy
          molestias={[
            {
              id: "mol-stage3-1",
              alumno_id: "a-1",
              alumno_nombre: "Cecilia Godoy",
              zona_articular: "Rodilla",
              ejercicio_nombre: "Sentadilla",
              eva: 8,
              severidad: "CRITICA",
              fecha_reporte: "Hoy, 10:45",
            } as DolorActivo,
          ]}
          onSelectAlumno={vi.fn()}
        />
      );

      expect(html).toContain('data-testid="para-revisar-hoy-container"');
      // Contiene items de molestia y items de cuota
      expect(html).toContain('data-testid="revisar-item-molestia"');
      expect(html).toContain('data-testid="revisar-item-cuota"');

      // Las molestias aparecen antes que las cuotas en el DOM
      const indexMolestia = html.indexOf('data-testid="revisar-item-molestia"');
      const indexCuota = html.indexOf('data-testid="revisar-item-cuota"');
      expect(indexMolestia).toBeLessThan(indexCuota);
    });

    it("GIVEN el bloque 'Clases de hoy' THEN visualiza cupos de clases y «Para revisar hoy» el contacto con atletas en riesgo", () => {
      const html = renderToStaticMarkup(
        <ClasesHoyAtajosChat
          clases={[
            {
              id: "clase-stage3-1",
              horario_id: null,
              actividad: "FUNCIONAL",
              inicio: "2026-11-02T18:00:00-03:00",
              duracion_minutos: 60,
              capacidad: 10,
              estado: "PROGRAMADA",
              motivo_cancelacion: null,
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ]}
          fechaReferencia="2026-11-02T12:00:00-03:00"
        />
      );

      expect(html).toContain('data-testid="clases-hoy-container"');
      expect(html).toContain('data-testid="clase-hoy-card"');
      expect(html).toContain("0/10");

      const revisar = renderToStaticMarkup(
        <ParaRevisarHoy
          molestias={[]}
          cuotasVencidas={[]}
          sinEntrenar={[{ alumnoId: "a-1", alumnoNombre: "Juan Pérez" }]}
          onEscribirle={vi.fn()}
        />
      );
      expect(revisar).toContain('data-testid="revisar-item-sin-entrenar"');
      expect(revisar).toContain('data-testid="revisar-accion-sin_entrenar"');
      expect(revisar).toContain('aria-label="Escribirle a Juan Pérez"');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. DIRECTORIO DE ALUMNOS (UX-D)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("3. Directorio de Alumnos (UX-D)", () => {
    const dataset = {
      alumnos: DEMO_GIMNASIO.alumnos,
      planes: DEMO_GIMNASIO.planes,
      dias: DEMO_GIMNASIO.dias,
      ejerciciosEnRutina: DEMO_GIMNASIO.ejerciciosEnRutina,
      ejercicios: DEMO_GIMNASIO.ejercicios,
    };

    it("GIVEN primer ingreso THEN el directorio está abierto con 8 filas y la salida a Alumnos", () => {
      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} />);

      expect(html).toContain('data-testid="alumnos-directory"');
      expect(html).not.toContain('aria-controls="directorio-alumnos-body"');

      // Exactamente 8 filas
      const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
      expect(tbodyMatch).toBeTruthy();
      const trMatches = tbodyMatch && tbodyMatch[1] ? tbodyMatch[1].match(/<tr/g) || [] : [];
      expect(trMatches.length).toBe(8);

      // Leyenda accesible
      expect(html).toContain("Mostrando 8 de 40");
      expect(html).not.toContain("Página 1 de");
      expect(html).toContain('data-testid="directorio-ver-todos"');
    });

    it("GIVEN la toolbar unificada THEN expone búsqueda, filtros de estado y botón constructor; la modalidad se filtra en Alumnos", () => {
      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} />);

      // Búsqueda por texto
      expect(html).toContain('placeholder="Buscar alumno"');
      // Filtros de estado de cuota
      // Chips "Etiqueta {n}" con el número en gris (objetivo Inicio.html)
      // Cada cuenta sale del mismo criterio que la columna Cuota y es la del filtro aplicado (el pie).
      const enEstado = (estado: string) =>
        dataset.alumnos.filter((a) => resolverEstadoCuotaDirectorio(a, null, null) === estado).length;
      for (const [rotulo, estado, param] of [
        ["Al día", "AL_DIA", "al_dia"],
        ["Por vencer", "PENDIENTE", "pago_pendiente"],
        ["Vencida", "VENCIDA", "vencida"],
      ] as const) {
        const n = enEstado(estado);
        expect(n, rotulo).toBeGreaterThan(0);
        expect(html).toMatch(new RegExp(`${rotulo} <span[^>]*>${n}</span>`));
        const filtrado = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} initialEstado={param} />);
        expect(filtrado).toContain(`Mostrando ${Math.min(8, n)} de ${n}<`);
      }
      expect(html).toContain("Nuevos");
      // Las fichas de modalidad están en Alumnos
      const alumnos = renderToStaticMarkup(<GestionAlumnos userId={null} />);
      expect(alumnos).toContain('data-testid="gestion-modalidad-FUNCIONAL"');
      expect(alumnos).toContain('data-testid="gestion-modalidad-BOXEO"');
      expect(alumnos).toContain('data-testid="gestion-modalidad-RUTINAS"');
      // Botón constructor
      expect(html).toContain('data-testid="open-routine-builder-btn"');
    });

    it("GIVEN badges semánticos con texto THEN no existen indicadores ambiguos sin etiqueta legible", () => {
      const html = renderToStaticMarkup(
        <CoachStudioView initialDataset={{ ...dataset, alumnoActividades: DEMO_ALUMNO_ACTIVIDADES }} />
      );

      // Badges semánticos con texto
      expect(html).toContain("Funcional");
      expect(html).toContain("Al día");
      expect(html).toContain("Nuevo");
      // Columna cuota tiene atributos de estado accesibles
      expect(html).toContain('data-testid="columna-cuota-actividad"');
      expect(html).toContain('role="status"');
    });

    it("GIVEN el directorio sin plegado THEN no queda la preferencia 'gozster_directorio_alumnos_expanded'", () => {
      const viewSource = fuenteInicio();
      expect(viewSource).not.toContain("gozster_directorio_alumnos_expanded");
      expect(viewSource).not.toContain("isAlumnosExpanded");
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. FICHA DE ALUMNO Y LAYOUT (UX-FICHA BASE)
  // ─────────────────────────────────────────────────────────────────────────────
  describe("4. Ficha de Alumno y Layout Base (UX-Ficha Base)", () => {
    it("GIVEN la cabecera de la ficha THEN existe exactamente 1 botón con variante primaria ('Enviar mensaje')", () => {
      const html = renderToStaticMarkup(<StudentDetail {...defaultDetailProps} />);

      const headerSection = html.substring(
        html.indexOf('data-testid="student-detail-header"'),
        html.indexOf('data-testid="student-detail-modular-canvas"')
      );

      const primaryClass = "bg-primary text-primary-foreground";
      const matches = headerSection.match(new RegExp(primaryClass, "g")) || [];
      expect(matches.length).toBe(1);

      expect(headerSection).toContain('data-testid="enviar-mensaje-btn"');
      expect(headerSection).toContain("Enviar mensaje");
    });

    it("GIVEN las acciones secundarias THEN usan variantes outline/ghost y el menú ⋯ despliega las 3 acciones requeridas", () => {
      const htmlClosed = renderToStaticMarkup(<StudentDetail {...defaultDetailProps} />);
      expect(htmlClosed).toContain("Volver");
      expect(htmlClosed).not.toContain("←");
      expect(htmlClosed).toContain('data-testid="btn-asignar-rutina"');
      expect(htmlClosed).toContain('data-testid="student-header-menu-trigger"');

      const htmlOpen = renderToStaticMarkup(
        <StudentDetail {...defaultDetailProps} headerMenuOpen={true} />
      );
      expect(htmlOpen).toContain('data-testid="student-menu-editar-perfil"');
      expect(htmlOpen).toContain("Editar perfil");
      expect(htmlOpen).toContain('data-testid="student-menu-registrar-pago"');
      expect(htmlOpen).toContain("Registrar pago");
      expect(htmlOpen).toContain('data-testid="student-menu-exportar-ficha"');
      expect(htmlOpen).toContain("Exportar ficha");
    });

    it("GIVEN el canvas modular THEN el layout predeterminado opera en 2 columnas y persiste en localStorage", () => {
      const html = renderToStaticMarkup(<StudentDetail {...defaultDetailProps} />);

      expect(html).toContain('data-testid="student-detail-modular-canvas"');
      expect(studentDetailSource).toContain("gozster_canvas_layout_");
      expect(studentDetailSource).toContain("s-form s-form--2");
      expect(studentDetailSource).toContain("localStorage.setItem");
      expect(studentDetailSource).toContain("localStorage.getItem");
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. HIGIENE Y AUSENCIA DE ETIQUETAS TÉCNICAS DE DESARROLLO
  // ─────────────────────────────────────────────────────────────────────────────
  describe("5. Higiene de Copia y Cero Ruido Técnico", () => {
    it("GIVEN las vistas renderizadas de Shell, Inicio y Ficha THEN no contienen jerga técnica de desarrollo ni errores de render", () => {
      const htmlShell = renderToStaticMarkup(
        <StudioShell>
          <div>Contenido</div>
        </StudioShell>
      );
      const htmlInicio = renderToStaticMarkup(
        <CoachStudioView
          initialDataset={{
            alumnos: DEMO_GIMNASIO.alumnos,
            planes: DEMO_GIMNASIO.planes,
            dias: DEMO_GIMNASIO.dias,
            ejerciciosEnRutina: DEMO_GIMNASIO.ejerciciosEnRutina,
            ejercicios: DEMO_GIMNASIO.ejercicios,
          }}
        />
      );
      const htmlFicha = renderToStaticMarkup(<StudentDetail {...defaultDetailProps} />);

      const combinedText = `${htmlShell} ${htmlInicio} ${htmlFicha}`;

      // Jerga prohibida de desarrollo según especificación
      expect(combinedText).not.toContain("ADR-002");
      expect(combinedText).not.toContain("Columna Matriz");
      expect(combinedText).not.toContain("Touch targets");
      expect(combinedText).not.toContain("Cuadro 1.1");

      // Valores inválidos de JavaScript
      expect(combinedText).not.toMatch(/\bNaN\b/);
      expect(combinedText).not.toMatch(/\bundefined\b/);
      expect(combinedText).not.toContain("[object Object]");
    });
  });
});
