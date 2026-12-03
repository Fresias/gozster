import { describe, expect, it } from "vitest";
import {
  derivarEstadoSesionLocal,
  esEstadoSesionRetomable,
  type DerivarEstadoSesionInput,
} from "@/lib/athlete/sesion-vigencia";

// Máquina de estados explícita de la sesión local del alumno (fuente única para
// cargarPlanAlumno, loadStudentSession e InicioMisDias).

const ALUMNO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SESION = "11111111-1111-4111-8111-111111111111";
const AHORA = Date.parse("2026-12-02T16:00:00-03:00");

function sesion(opts: { id?: string; studentId?: string; completada?: boolean; hace?: number } = {}) {
  const hace = opts.hace ?? 30 * 60_000;
  return {
    id: opts.id ?? SESION,
    studentId: opts.studentId ?? ALUMNO,
    fecha: "2026-12-02",
    ejercicios: [
      {
        series: [
          {
            completada: opts.completada ?? true,
            completedAt: opts.completada === false ? null : new Date(AHORA - hace).toISOString(),
          },
        ],
      },
    ],
  };
}

const derivar = (over: Partial<DerivarEstadoSesionInput>) =>
  derivarEstadoSesionLocal({
    session: sesion(),
    sessionStartedAt: AHORA - 30 * 60_000,
    sesionesCompletadas: [],
    alumnoId: ALUMNO,
    exigirUuid: true,
    ahoraMs: AHORA,
    ...over,
  });

describe("derivarEstadoSesionLocal", () => {
  it("EN_CURSO: vigente, de este alumno y con series hechas", () => {
    expect(derivar({})).toBe("EN_CURSO");
  });

  it("PREPARADA: vigente sin series hechas", () => {
    expect(derivar({ session: sesion({ completada: false }), sessionStartedAt: null })).toBe("PREPARADA");
  });

  it("CERRADA: ya figura en sesionesCompletadas (aunque siga vigente y con series)", () => {
    expect(derivar({ sesionesCompletadas: [{ id: SESION }] })).toBe("CERRADA");
  });

  it("CADUCADA: más de 12 h desde el inicio", () => {
    const hace13h = 13 * 60 * 60 * 1000;
    expect(derivar({ session: sesion({ hace: hace13h }), sessionStartedAt: AHORA - hace13h })).toBe("CADUCADA");
  });

  it("VACIA: otro alumno, id no UUID o sin sesión", () => {
    expect(derivar({ session: sesion({ studentId: "otro" }) })).toBe("VACIA");
    expect(derivar({ session: sesion({ id: "sesion-legada" }) })).toBe("VACIA");
    expect(derivar({ session: null })).toBe("VACIA");
  });

  it("sin alumnoId ni exigirUuid no filtra identidad (uso de InicioMisDias)", () => {
    expect(
      derivar({ session: sesion({ id: "sesion-legada", studentId: "otro" }), alumnoId: undefined, exigirUuid: false }),
    ).toBe("EN_CURSO");
  });

  it("solo PREPARADA y EN_CURSO son retomables", () => {
    expect(esEstadoSesionRetomable("EN_CURSO")).toBe(true);
    expect(esEstadoSesionRetomable("PREPARADA")).toBe(true);
    expect(esEstadoSesionRetomable("CERRADA")).toBe(false);
    expect(esEstadoSesionRetomable("CADUCADA")).toBe(false);
    expect(esEstadoSesionRetomable("VACIA")).toBe(false);
  });
});
