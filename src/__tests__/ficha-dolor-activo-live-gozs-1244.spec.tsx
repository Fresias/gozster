import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import { IslaSaludAnamnesis } from "@/components/coach/student-detail/islas/isla-salud-anamnesis";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { dolorActivoToCriticalAlert } from "@/components/coach/critical-alerts-data";
import * as dolorModule from "@/lib/dolor";
import { seleccionarDolorActivoAlumno, type DolorActivo } from "@/lib/dolor";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import type { Perfil } from "@/types/database.types";
import {
  assertNoDemoLiteralsInLiveMode,
  fireEvent,
  render,
} from "@/test-utils/no-demo-literals";

const ALUMNA_ID = "11111111-1111-4111-8111-111111111111";
const OTRO_ALUMNO_ID = "22222222-2222-4222-8222-222222222222";

const alumnaLive: Perfil = {
  id: ALUMNA_ID,
  email: "camila.live@gozster.test",
  nombre_completo: "Camila Live",
  rol: "ALUMNO",
  telefono: "+54 9 11 5555-0001",
  profesor_asignado_id: "00000000-0000-4000-8000-000000000001",
  fecha_baja: null,
  estado_membresia: "ACTIVA",
  nivel_vista_alumno: "SIMPLE",
  created_at: "2026-08-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

const dolorRodillaPendiente: DolorActivo = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  alumno_id: ALUMNA_ID,
  alumno_nombre: "Camila Live",
  alumno_email: "camila.live@gozster.test",
  ejercicio_id: "bbbb1111-1111-4111-8111-111111111111",
  ejercicio_nombre: "Prensa 45°",
  zona_articular: "Rodilla",
  eva: 8,
  severidad: "AGUDO",
  nivel: "alto",
  estado: "PENDIENTE",
  momento_aparicion: "DURANTE_SERIE",
  es_sintoma_alarma: false,
  sintomas_alarma: [],
  notas_alumno: "Molestia patelar en flexión profunda.",
  notas_profesor: null,
  fecha_reporte: "06 dic 19:00",
  created_at: "2026-12-06T22:00:00Z",
  updated_at: "2026-12-06T22:00:00Z",
};

function crearPropsStudentDetail(overrides: Partial<StudentDetailProps> = {}): StudentDetailProps {
  return {
    alumno: alumnaLive,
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
    ...overrides,
  };
}

describe("GOZS-1244: Ficha de alumno conectada a v_dolor_activo en modo live", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useChatStore.getState().resetToDefaults();
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      selectedAlumnoId: ALUMNA_ID,
      chatAlumnoId: null,
      isChatOpen: false,
    });
  });

  describe("Selección y mapeo puro de v_dolor_activo", () => {
    it("prioriza PENDIENTE sobre ATENDIDO, síntomas de alarma y mayor EVA, excluyendo RESUELTO", () => {
      const resuelto: DolorActivo = {
        ...dolorRodillaPendiente,
        id: "r-resuelto",
        eva: 10,
        estado: "RESUELTO",
      };
      const atendido: DolorActivo = {
        ...dolorRodillaPendiente,
        id: "r-atendido",
        eva: 9,
        estado: "ATENDIDO",
      };
      const pendienteLeve: DolorActivo = {
        ...dolorRodillaPendiente,
        id: "r-pendiente-leve",
        eva: 3,
        severidad: "LEVE",
        nivel: "bajo",
        estado: "PENDIENTE",
      };
      const pendienteAlto: DolorActivo = {
        ...dolorRodillaPendiente,
        id: "r-pendiente-alto",
        eva: 8,
        estado: "PENDIENTE",
      };
      const deOtroAlumno: DolorActivo = {
        ...dolorRodillaPendiente,
        id: "r-otro",
        alumno_id: OTRO_ALUMNO_ID,
        eva: 10,
        es_sintoma_alarma: true,
      };

      const elegido = seleccionarDolorActivoAlumno(
        [resuelto, atendido, pendienteLeve, pendienteAlto, deOtroAlumno],
        ALUMNA_ID,
      );
      expect(elegido?.id).toBe("r-pendiente-alto");

      expect(seleccionarDolorActivoAlumno([resuelto], ALUMNA_ID)).toBeNull();
      expect(seleccionarDolorActivoAlumno([deOtroAlumno], ALUMNA_ID)).toBeNull();
    });

    it("dolorActivoToCriticalAlert preserva reporteDolorId, zona, severidad y ejercicio sin literales demo", () => {
      const alert = dolorActivoToCriticalAlert(dolorRodillaPendiente, alumnaLive.nombre_completo);
      expect(alert.id).toBe(dolorRodillaPendiente.id);
      expect(alert.reporteDolorId).toBe(dolorRodillaPendiente.id);
      expect(alert.alumnoId).toBe(ALUMNA_ID);
      expect(alert.zona).toBe("Rodilla");
      expect(alert.severidad).toBe("ALTA");
      expect(alert.estado).toBe("PENDIENTE");
      expect(alert.ejercicioNombre).toBe("Prensa 45°");
      expect(alert.resolved).toBe(false);
    });
  });

  describe("Criterio 1: Molestia activa en v_dolor_activo se refleja en StudentDetail e IslaSaludAnamnesis", () => {
    it("GIVEN dolor activo (EVA 8, Rodilla, PENDIENTE) WHEN se renderiza StudentDetail THEN exhibe alert-salud con nivel alto, rodilla, EVA 8 y Pendiente seleccionado", () => {
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail({
            dolorActivo: dolorRodillaPendiente,
          })}
        />,
      );

      assertNoDemoLiteralsInLiveMode(html);
      expect(html).toContain('data-testid="alert-salud"');
      expect(html).not.toContain('data-testid="alert-salud-empty"');
      expect(html).toContain("Dolor alto · rodilla · EVA 8");
      expect(html).toContain("Zona Rodilla");
      expect(html).toContain("Severidad Agudo");
      expect(html).toContain("Pendiente");
      expect(html).toContain('aria-selected="true"');
      expect(html).toContain("Prensa 45°");
    });
  });

  describe("Criterio 2: Transición a Atendida invoca actualizar_estado_dolor y actualiza Para revisar hoy", () => {
    it("GIVEN dolor PENDIENTE en la ficha WHEN el coach cambia a Atendida THEN llama actualizarEstadoDolor, dispara onDolorEstadoChange y mantiene la alerta en Atendida", async () => {
      const spyActualizar = vi.spyOn(dolorModule, "actualizarEstadoDolor").mockResolvedValue({
        ok: true,
        data: { id: dolorRodillaPendiente.id, estado: "ATENDIDO" },
      });
      const onDolorEstadoChange = vi.fn().mockResolvedValue(undefined);

      const { container, getByRole, getByTestId } = render(
        <StudentDetail
          {...crearPropsStudentDetail({
            dolorActivo: dolorRodillaPendiente,
            onDolorEstadoChange,
          })}
        />,
      );

      assertNoDemoLiteralsInLiveMode(container);

      const alertSalud = getByTestId("alert-salud");
      expect(alertSalud.textContent).toContain("Dolor alto · rodilla · EVA 8");
      expect(getByRole("tab", { name: "Pendiente" }).getAttribute("aria-selected")).toBe("true");

      await fireEvent.click(getByRole("tab", { name: "Atendida" }));

      expect(spyActualizar).toHaveBeenCalledWith({
        reporteId: dolorRodillaPendiente.id,
        nuevoEstado: "ATENDIDO",
        nota: null,
      });
      expect(onDolorEstadoChange).toHaveBeenCalledWith(dolorRodillaPendiente.id, "ATENDIDO");
      expect(getByTestId("alert-salud")).toBeTruthy();
      expect(getByRole("tab", { name: "Atendida" }).getAttribute("aria-selected")).toBe("true");
      expect(getByRole("tab", { name: "Pendiente" }).getAttribute("aria-selected")).toBe("false");
    });
  });

  describe("Criterio 3: Alumno sin molestias activas en v_dolor_activo", () => {
    it("GIVEN dolorActivo = null WHEN se renderiza StudentDetail THEN muestra alert-salud-empty sin badges espurios", () => {
      const html = renderToStaticMarkup(
        <StudentDetail
          {...crearPropsStudentDetail({
            dolorActivo: null,
          })}
        />,
      );

      assertNoDemoLiteralsInLiveMode(html);
      expect(html).toContain('data-testid="alert-salud-empty"');
      expect(html).toContain("Sin dolores activos.");
      expect(html).not.toContain('data-testid="alert-salud"');
      expect(html).not.toContain('data-testid="red-flags-alert"');
      expect(html).not.toContain('data-testid="student-pain-alert-badge"');
      expect(html).not.toContain("Dolor en rodilla");
    });
  });

  describe("Escenario trampa: Molestias ATENDIDO o RESUELTO no aparecen como pendientes ni filtran datos demo", () => {
    it("GIVEN molestias marcadas ATENDIDO o RESUELTO WHEN se renderiza ParaRevisarHoy en modo live THEN no aparecen como pendientes", () => {
      const molestiasNoPendientes: DolorActivo[] = [
        { ...dolorRodillaPendiente, id: "m-atendido", estado: "ATENDIDO" },
        { ...dolorRodillaPendiente, id: "m-resuelto", estado: "RESUELTO" },
      ];

      const { container, getByTestId } = render(
        <ParaRevisarHoy
          molestias={molestiasNoPendientes}
          cuotasVencidas={[]}
          isLiveMode={true}
        />,
      );

      assertNoDemoLiteralsInLiveMode(container);
      expect(getByTestId("para-revisar-hoy-empty")).toBeTruthy();
      expect(container.textContent).not.toContain("Camila Live");
      expect(container.querySelectorAll('[data-testid="revisar-item-molestia"]')).toHaveLength(0);
    });

    it("GIVEN un reporte live sin ejercicio_nombre ni nota y localStorage previo con otro estado THEN respeta el estado de v_dolor_activo y no inyecta literales demo", () => {
      const fakeStorage = new Map<string, string>([
        [`gozster_coach_pain_estado_${ALUMNA_ID}`, "RESUELTO"],
      ]);
      const originalStorage = globalThis.localStorage;
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          getItem: (k: string) => fakeStorage.get(k) ?? null,
          setItem: (k: string, v: string) => fakeStorage.set(k, v),
          removeItem: (k: string) => fakeStorage.delete(k),
          clear: () => fakeStorage.clear(),
        },
      });

      try {
        const { container, getByRole } = render(
          <IslaSaludAnamnesis
            isCollapsed={false}
            onToggleCollapse={vi.fn()}
            alumnoId={ALUMNA_ID}
            dolorActivo={{
              ...dolorRodillaPendiente,
              ejercicio_nombre: null,
              fecha_reporte: "06 dic 19:00",
              estado: "PENDIENTE",
            }}
          />,
        );

        assertNoDemoLiteralsInLiveMode(container);
        expect(getByRole("tab", { name: "Pendiente" }).getAttribute("aria-selected")).toBe("true");
        expect(container.textContent).not.toContain("Press de banca plano, serie 2");
        expect(container.textContent).not.toContain("ayer 18:30");
      } finally {
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          value: originalStorage,
        });
      }
    });
  });

  describe("IslaMetricas1RM: detalle Epley y Brzycki visible por defecto", () => {
    it("renderiza <details open> para que metricas-1rm-brzycki e íconos de ayuda sean visibles al abrir la ficha", () => {
      const html = renderToStaticMarkup(
        <IslaMetricas1RM
          historialCargas={[
            {
              sesion: { id: "s1", fecha: "2026-11-20T18:00:00Z" },
              series: [
                {
                  id: "ser-1",
                  ejercicioNombre: "Prensa 45°",
                  peso_kg: 160,
                  reps_hechas: 8,
                },
              ],
            } as any,
          ]}
          pesoCorporalActual={64}
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
        />,
      );

      expect(html).toContain('data-abierto="true"');
      expect(html).toContain('data-testid="metricas-1rm-epley"');
      expect(html).toContain('data-testid="metricas-1rm-brzycki"');
      expect(html).toContain('data-testid="help-icon-epley"');
      expect(html).toContain('data-testid="help-icon-brzycki"');
    });
  });
});
