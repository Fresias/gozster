import { describe, expect, it } from "vitest";
import {
  MAX_INACTIVIDAD_SESION_MS,
  datosCierreAutomatico,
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

  it("PARA_CERRAR: con series hechas y >= 3 h sin actividad desde la última serie", () => {
    const hace3h = MAX_INACTIVIDAD_SESION_MS;
    expect(derivar({ session: sesion({ hace: hace3h }), sessionStartedAt: AHORA - hace3h })).toBe("PARA_CERRAR");
  });

  it("EN_CURSO: 2 h 59 min sin actividad sigue viva aunque haya empezado hace más de 12 h", () => {
    const hace2h59 = (2 * 60 + 59) * 60_000;
    expect(
      derivar({ session: sesion({ hace: hace2h59 }), sessionStartedAt: AHORA - 13 * 60 * 60 * 1000 }),
    ).toBe("EN_CURSO");
  });

  it("VACIA: preparada sin series con >= 3 h se descarta en silencio", () => {
    expect(
      derivar({
        session: sesion({ completada: false }),
        sessionStartedAt: AHORA - MAX_INACTIVIDAD_SESION_MS,
      }),
    ).toBe("VACIA");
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
    expect(esEstadoSesionRetomable("PARA_CERRAR")).toBe(false);
    expect(esEstadoSesionRetomable("VACIA")).toBe(false);
  });
});

describe("datosCierreAutomatico", () => {
  const serie = (iso: string | null, completada = true) => ({ completada, completedAt: iso });

  it("finaliza en la última serie y mide la duración primera → última", () => {
    const datos = datosCierreAutomatico(
      {
        ejercicios: [
          { series: [serie("2026-12-02T10:00:00.000Z"), serie("2026-12-02T10:47:00.000Z")] },
          { series: [serie("2026-12-02T10:20:00.000Z"), serie(null, false)] },
        ],
      },
      Date.parse("2026-12-02T09:55:00.000Z"),
    );
    expect(datos).toEqual({ finalizadaAt: "2026-12-02T10:47:00.000Z", duracionMinutos: 47 });
  });

  it("con una sola serie la duración es 0", () => {
    expect(
      datosCierreAutomatico({ ejercicios: [{ series: [serie("2026-12-02T10:00:00.000Z")] }] }, null),
    ).toEqual({ finalizadaAt: "2026-12-02T10:00:00.000Z", duracionMinutos: 0 });
  });

  it("acota la duración a 360 min como guarda de cordura", () => {
    const datos = datosCierreAutomatico(
      {
        ejercicios: [
          { series: [serie("2026-12-02T08:00:00.000Z"), serie("2026-12-02T16:00:00.000Z")] },
        ],
      },
      null,
    );
    expect(datos.duracionMinutos).toBe(360);
  });
});
