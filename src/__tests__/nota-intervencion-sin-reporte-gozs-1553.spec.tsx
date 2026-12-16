import * as React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToString } from "react-dom/server";
import { IslaSaludAnamnesis } from "@/components/coach/student-detail/islas/isla-salud-anamnesis";
import { ClasesHoyAtajosChat } from "@/components/coach/clases-hoy-atajos-chat";
import * as dolorModule from "@/lib/dolor";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import type { Clase } from "@/types/database.types";

const ALUMNO_ID = "8b0f3c1e-4c55-4b8e-9a39-2f6a1f0d7c11";
const REPORTE_ID = "3d6a2b90-1f4e-4a7c-8f21-6c0b9e5d4a77";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dolorActivo = (notas_profesor: string | null) => ({
  id: REPORTE_ID,
  alumno_id: ALUMNO_ID,
  eva: 6,
  zona_articular: "Rodilla derecha",
  ejercicio_nombre: "Sentadilla búlgara",
  fecha_reporte: "2026-12-15T18:30:00Z",
  estado: "PENDIENTE" as const,
  notas_profesor,
});

describe("GOZS-1553: Nota de intervención sin reporte de dolor y rollback ante fallo", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("Escenario 1: alumno sin dolor activo", () => {
    it("GIVEN un alumno sin dolor activo WHEN el coach abre la isla Salud THEN la nota está deshabilitada, se explica por qué y nunca sale actualizar_estado_dolor", async () => {
      const spy = vi.spyOn(dolorModule, "actualizarEstadoDolor").mockResolvedValue({ ok: true });

      const { getByTestId } = render(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          alumnoId={ALUMNO_ID}
          dolorActivo={null}
          evaDolorActual={0}
          zonaDolorActual="Ninguna"
        />
      );

      const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
      expect(textarea.disabled).toBe(true);
      expect(getByTestId("nota-intervencion-block").textContent).toContain(
        "Sin molestia activa: la nota se habilita cuando el alumno reporte una."
      );

      // Aunque el evento llegue (p. ej. autocompletado), no se dispara la RPC con un id sintético.
      fireEvent.change(textarea, { target: { value: "Bajar volumen de sentadilla" } });
      await fireEvent.blur(textarea);
      expect(spy).not.toHaveBeenCalled();
    });

    it("GIVEN la isla sin dolorActivo ni reporteId (props legadas) WHEN se edita la nota THEN nunca se envía un p_reporte_id que no sea UUID", async () => {
      const spy = vi.spyOn(dolorModule, "actualizarEstadoDolor").mockResolvedValue({ ok: true });

      const { getByTestId } = render(
        <IslaSaludAnamnesis isCollapsed={false} onToggleCollapse={vi.fn()} alumnoId={ALUMNO_ID} />
      );

      const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
      expect(textarea.disabled).toBe(true);
      fireEvent.change(textarea, { target: { value: "Nota huérfana" } });
      await fireEvent.blur(textarea);

      for (const [params] of spy.mock.calls) {
        expect(params.reporteId).toMatch(UUID_RE);
      }
      expect(spy).not.toHaveBeenCalled();
    });
  });

  describe("Escenario 2: alumno con dolor activo y fallo al guardar", () => {
    const casos: Array<[string, () => ReturnType<typeof vi.spyOn>]> = [
      [
        "4xx (22P02)",
        () =>
          vi
            .spyOn(dolorModule, "actualizarEstadoDolor")
            .mockResolvedValue({ ok: false, error: "invalid input syntax for type uuid" }),
      ],
      [
        "5xx",
        () =>
          vi
            .spyOn(dolorModule, "actualizarEstadoDolor")
            .mockResolvedValue({ ok: false, error: "Internal Server Error" }),
      ],
      [
        "sin red",
        () =>
          vi
            .spyOn(dolorModule, "actualizarEstadoDolor")
            .mockRejectedValue(new TypeError("Failed to fetch")),
      ],
    ];

    for (const [nombre, mockear] of casos) {
      it(`GIVEN una nota editada WHEN actualizar_estado_dolor falla (${nombre}) THEN el campo vuelve al último valor guardado y se ve un aviso claro`, async () => {
        const spy = mockear();
        const { getByTestId, queryByTestId } = render(
          <IslaSaludAnamnesis
            isCollapsed={false}
            onToggleCollapse={vi.fn()}
            alumnoId={ALUMNO_ID}
            dolorActivo={dolorActivo("Bajar carga al 70%")}
            reporteId={REPORTE_ID}
          />
        );

        const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
        expect(textarea.disabled).toBe(false);
        fireEvent.change(textarea, { target: { value: "Cambiar a prensa unilateral" } });
        await fireEvent.blur(textarea);

        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]![0].reporteId).toBe(REPORTE_ID);
        expect((getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement).value).toBe(
          "Bajar carga al 70%"
        );
        const aviso = getByTestId("nota-intervencion-error");
        expect(aviso.textContent).toContain("No se pudo guardar la nota");
        expect(queryByTestId("nota-intervencion-guardado")).toBeNull();
      });
    }
  });

  describe("Escenario 3: alumno con dolor activo y guardado con red", () => {
    it("GIVEN una nota nueva WHEN se guarda con red THEN se envía con el UUID real del reporte, se confirma y al recargar con el dato del servidor se muestra", async () => {
      const spy = vi
        .spyOn(dolorModule, "actualizarEstadoDolor")
        .mockResolvedValue({ ok: true, data: { id: REPORTE_ID } });

      const { getByTestId, queryByTestId } = render(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          alumnoId={ALUMNO_ID}
          dolorActivo={dolorActivo(null)}
          reporteId={REPORTE_ID}
        />
      );

      const textarea = getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement;
      fireEvent.change(textarea, { target: { value: "Tempo 3-1-1 y rango parcial" } });
      await fireEvent.blur(textarea);

      expect(spy).toHaveBeenCalledWith({
        reporteId: REPORTE_ID,
        nuevoEstado: "PENDIENTE",
        nota: "Tempo 3-1-1 y rango parcial",
      });
      expect(getByTestId("nota-intervencion-guardado").textContent).toContain("Guardado");
      expect(queryByTestId("nota-intervencion-error")).toBeNull();

      // Recarga: la ficha vuelve a montarse con notas_profesor del servidor.
      const recarga = render(
        <IslaSaludAnamnesis
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          alumnoId={ALUMNO_ID}
          dolorActivo={dolorActivo("Tempo 3-1-1 y rango parcial")}
          reporteId={REPORTE_ID}
        />
      );
      expect((recarga.getByTestId("nota-intervencion-textarea") as HTMLTextAreaElement).value).toBe(
        "Tempo 3-1-1 y rango parcial"
      );
    });
  });

  describe("Escenario 4: clase de hoy con cupo null", () => {
    it("GIVEN una clase de hoy sin cupo definido WHEN se pinta 'Clases de hoy' THEN no aparece 'null' y se muestran los inscriptos", () => {
      const clases = [
        {
          id: "clase-sin-cupo",
          horario_id: null,
          actividad: "FUNCIONAL",
          inicio: "2026-12-15T21:00:00Z",
          duracion_minutos: 60,
          capacidad: null,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
        {
          id: "clase-con-cupo",
          horario_id: null,
          actividad: "BOXEO",
          inicio: "2026-12-15T22:30:00Z",
          duracion_minutos: 60,
          capacidad: 12,
          estado: "PROGRAMADA",
          motivo_cancelacion: null,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
      ] as unknown as Clase[];
      const reservas = [
        { clase_id: "clase-sin-cupo", estado: "ANOTADO" },
        { clase_id: "clase-sin-cupo", estado: "ANOTADO" },
        { clase_id: "clase-con-cupo", estado: "ANOTADO" },
      ];

      const html = renderToString(
        <ClasesHoyAtajosChat clases={clases} reservas={reservas} fechaReferencia="2026-12-15T12:00:00Z" />
      );

      expect(html).toContain("Funcional");
      expect(html).not.toContain("null");
      expect(html).toContain("2 inscriptos");
      expect(html).toContain("1 / 12");
    });
  });
});
