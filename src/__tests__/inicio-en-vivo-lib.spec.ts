import { describe, expect, it } from "vitest";
import { MAX_INACTIVIDAD_SESION_MS } from "@/lib/athlete/sesion-vigencia";
import {
  AVISOS_VISIBLES,
  UMBRAL_SIN_DATOS_MS,
  avisosVisibles,
  esperaRespuesta,
  estadoEjercicio,
  frescuraSesion,
  leerActividad,
  leerEntrenandoAhora,
  leerSeriesSesion,
  rotuloDia,
  sesionesVigentes,
  textoAvance,
  textoAviso,
  textoCuentaAvisos,
  textoCuentaEntrenando,
  textoSerie,
  textoSeriesEjercicio,
  tipoDescarte,
} from "@/lib/inicio-en-vivo";

/**
 * Inicio · «Entrenando ahora» y «Actividad»: la parte pura. Lee los bloques de `sync_studio` tal como llegan
 * (o como quedaron en la copia local), decide qué sesión sigue vigente con la regla de 3 horas, qué aviso ve
 * cada rol y arma los textos. Ninguna función lee un reloj: la hora entra por parámetro.
 */

const AHORA = Date.parse("2026-12-30T15:00:00.000Z");
const hace = (ms: number) => new Date(AHORA - ms).toISOString();
const MIN = 60_000;

const sesionCruda = (n: number, extra: Record<string, unknown> = {}) => ({
  sesion_id: `00000000-0000-4000-8000-00000000a00${n}`,
  alumno_id: `00000000-0000-4000-8000-00000000b00${n}`,
  alumno_nombre: `Alumno ${n}`,
  dia_nombre: "Día A",
  rutina_nombre: "Fuerza",
  empezo_at: hace(40 * MIN),
  ultimo_dato_at: hace(2 * MIN),
  ejercicios_total: 6,
  ejercicios_hechos: 2,
  series_hechas: 7,
  ejercicio_actual: "Sentadilla",
  dolor: null,
  ...extra,
});

describe("leerEntrenandoAhora", () => {
  it("lee las sesiones y el total que manda la base", () => {
    const r = leerEntrenandoAhora({ total: 14, sesiones: [sesionCruda(1), sesionCruda(2)] });
    expect(r.total).toBe(14);
    expect(r.sesiones).toHaveLength(2);
    expect(r.sesiones[0]).toMatchObject({
      alumnoNombre: "Alumno 1",
      diaNombre: "Día A",
      ejerciciosTotal: 6,
      ejerciciosHechos: 2,
      seriesHechas: 7,
      ejercicioActual: "Sentadilla",
      dolor: null,
    });
  });

  it("un bloque sin forma queda vacío; una fila sin id o sin fecha se descarta", () => {
    expect(leerEntrenandoAhora(null)).toEqual({ total: 0, sesiones: [] });
    expect(leerEntrenandoAhora({ sesiones: "x" })).toEqual({ total: 0, sesiones: [] });
    const r = leerEntrenandoAhora({
      total: 1,
      sesiones: [sesionCruda(1, { ultimo_dato_at: null }), sesionCruda(2, { sesion_id: "" }), "x", sesionCruda(3)],
    });
    expect(r.sesiones.map((s) => s.alumnoNombre)).toEqual(["Alumno 3"]);
  });

  it("un alumno aparece una sola vez aunque llegue repetido", () => {
    const repetida = sesionCruda(1, { sesion_id: "00000000-0000-4000-8000-00000000a009" });
    expect(leerEntrenandoAhora({ total: 2, sesiones: [sesionCruda(1), repetida] }).sesiones).toHaveLength(1);
  });

  it("el dolor solo acepta los tres niveles; sin día asignado el total queda sin dato", () => {
    const r = leerEntrenandoAhora({
      total: 2,
      sesiones: [sesionCruda(1, { dolor: "alto" }), sesionCruda(2, { dolor: "EVA 8 lumbar", ejercicios_total: null })],
    });
    expect(r.sesiones[0]!.dolor).toBe("alto");
    expect(r.sesiones[1]!.dolor).toBeNull();
    expect(r.sesiones[1]!.ejerciciosTotal).toBeNull();
  });

  it("el total nunca es menor que lo listado", () => {
    expect(leerEntrenandoAhora({ total: 0, sesiones: [sesionCruda(1)] }).total).toBe(1);
  });
});

describe("dato viejo: la regla de 3 horas de la app del alumno", () => {
  it("al día, sin datos recientes y vencida", () => {
    expect(frescuraSesion(hace(2 * MIN), AHORA)).toBe("al_dia");
    expect(frescuraSesion(hace(UMBRAL_SIN_DATOS_MS + MIN), AHORA)).toBe("sin_datos");
    expect(frescuraSesion(hace(MAX_INACTIVIDAD_SESION_MS - MIN), AHORA)).toBe("sin_datos");
    expect(frescuraSesion(hace(MAX_INACTIVIDAD_SESION_MS + MIN), AHORA)).toBe("vencida");
    expect(frescuraSesion("no es una fecha", AHORA)).toBe("vencida");
  });

  it("una copia local de ayer no muestra a nadie entrenando", () => {
    const { sesiones } = leerEntrenandoAhora({
      total: 2,
      sesiones: [sesionCruda(1, { ultimo_dato_at: hace(20 * 60 * MIN) }), sesionCruda(2)],
    });
    expect(sesionesVigentes(sesiones, AHORA).map((s) => s.alumnoNombre)).toEqual(["Alumno 2"]);
  });
});

describe("textos de «Entrenando ahora»", () => {
  it("cuenta, avance y rótulo del día", () => {
    expect(textoCuentaEntrenando(1)).toBe("1 alumno");
    expect(textoCuentaEntrenando(12)).toBe("12 alumnos");
    expect(textoAvance({ ejerciciosTotal: 6, ejerciciosHechos: 2, seriesHechas: 7 })).toBe("2 de 6 ejercicios");
    expect(textoAvance({ ejerciciosTotal: 1, ejerciciosHechos: 3, seriesHechas: 7 })).toBe("1 de 1 ejercicio");
    expect(textoAvance({ ejerciciosTotal: null, ejerciciosHechos: 0, seriesHechas: 0 })).toBe("Sin series todavía");
    expect(textoAvance({ ejerciciosTotal: null, ejerciciosHechos: 0, seriesHechas: 1 })).toBe("1 serie");
    expect(textoAvance({ ejerciciosTotal: null, ejerciciosHechos: 0, seriesHechas: 5 })).toBe("5 series");
    expect(rotuloDia({ diaNombre: null })).toBe("Sesión libre");
    expect(rotuloDia({ diaNombre: "Día B" })).toBe("Día B");
  });
});

const pagoCrudo = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `pago:00000000-0000-4000-8000-00000000c00${n}`,
  tipo: "pago_informado",
  ref_id: `00000000-0000-4000-8000-00000000c00${n}`,
  alumno_id: `00000000-0000-4000-8000-00000000b00${n}`,
  alumno_nombre: `Alumno ${n}`,
  cuando: hace(30 * MIN),
  monto: 45000,
  ...extra,
});
const sesionTerminada = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `sesion:00000000-0000-4000-8000-00000000d00${n}`,
  tipo: "sesion_terminada",
  ref_id: `00000000-0000-4000-8000-00000000d00${n}`,
  alumno_id: `00000000-0000-4000-8000-00000000b00${n}`,
  alumno_nombre: `Alumno ${n}`,
  cuando: hace(50 * MIN),
  dia_nombre: "Día A",
  duracion_min: 62,
  cierre_automatico: false,
  ...extra,
});

describe("leerActividad", () => {
  it("solo los dos tipos de esta sección: dolor, alta y sesión en curso viven en otra parte de Inicio", () => {
    const avisos = leerActividad({
      avisos: [
        pagoCrudo(1),
        sesionTerminada(2),
        { ...sesionTerminada(3), tipo: "ALERTA_DOLOR" },
        { ...sesionTerminada(4), tipo: "ALTA_ALUMNO" },
        { ...sesionTerminada(5), tipo: "sesion_en_curso" },
      ],
    });
    expect(avisos.map((a) => a.tipo)).toEqual(["pago_informado", "sesion_terminada"]);
  });

  it("un aviso repetido sale una vez; sin forma, lista vacía", () => {
    expect(leerActividad({ avisos: [pagoCrudo(1), pagoCrudo(1)] })).toHaveLength(1);
    expect(leerActividad(undefined)).toEqual([]);
    expect(leerActividad({ avisos: [{ tipo: "pago_informado" }, 3, null] })).toEqual([]);
  });

  it("el monto oculto llega null y queda null; una sesión nunca lleva monto", () => {
    const [pago, sesion] = leerActividad({
      avisos: [pagoCrudo(1, { monto: null }), sesionTerminada(2, { monto: 99999 })],
    });
    expect(pago!.monto).toBeNull();
    expect(sesion!.monto).toBeNull();
  });
});

describe("qué ve cada rol y qué se descarta", () => {
  const avisos = leerActividad({ avisos: [pagoCrudo(1), sesionTerminada(2)] });

  it("sin acceso a finanzas el pago informado no se dibuja, aunque llegara", () => {
    expect(avisosVisibles(avisos, { finanzas: "ninguno" }).map((a) => a.tipo)).toEqual(["sesion_terminada"]);
    expect(avisosVisibles(avisos, { finanzas: "lectura" })).toHaveLength(2);
    expect(avisosVisibles(avisos, { finanzas: "completo" })).toHaveLength(2);
  });

  it("lo descartado no se ve", () => {
    const descartados = new Set([avisos[1]!.id]);
    expect(avisosVisibles(avisos, { finanzas: "completo", descartados }).map((a) => a.tipo)).toEqual(["pago_informado"]);
  });

  it("solo al head coach le espera respuesta un pago; una sesión terminada no espera nada", () => {
    expect(esperaRespuesta(avisos[0]!, "completo")).toBe(true);
    expect(esperaRespuesta(avisos[0]!, "lectura")).toBe(false);
    expect(esperaRespuesta(avisos[1]!, "completo")).toBe(false);
  });

  it("el tipo de descarte sale de una lista cerrada", () => {
    expect(tipoDescarte("pago_informado")).toBe("PAGO_INFORMADO");
    expect(tipoDescarte("sesion_terminada")).toBe("SESION_TERMINADA");
  });
});

describe("textos de «Actividad»", () => {
  it("pago con monto y sin monto", () => {
    const [con, sin] = leerActividad({ avisos: [pagoCrudo(1), pagoCrudo(2, { monto: null })] });
    expect(textoAviso(con!)).toMatch(/^Informó un pago de \$\s?45\.000/);
    expect(textoAviso(sin!)).toBe("Informó un pago");
  });

  it("sesión terminada, con y sin día, y la que se cerró sola", () => {
    const [a, b, c] = leerActividad({
      avisos: [
        sesionTerminada(1),
        sesionTerminada(2, { dia_nombre: null, duracion_min: null }),
        sesionTerminada(3, { cierre_automatico: true }),
      ],
    });
    expect(textoAviso(a!)).toBe("Terminó Día A · 62 min");
    expect(textoAviso(b!)).toBe("Terminó una sesión");
    expect(textoAviso(c!)).toBe("Su sesión de Día A se cerró sola tras 3 horas sin actividad");
  });

  it("cuenta de avisos y tope a la vista", () => {
    expect(textoCuentaAvisos(1)).toBe("1 aviso");
    expect(textoCuentaAvisos(7)).toBe("7 avisos");
    expect(AVISOS_VISIBLES).toBeGreaterThan(0);
  });
});

describe("series de una sesión (bajo demanda)", () => {
  const cruda = {
    sesion_id: "00000000-0000-4000-8000-00000000a001",
    ejercicios: [
      {
        ejercicio_id: "e1",
        nombre: "Sentadilla",
        series_previstas: 4,
        series_hechas: 4,
        es_actual: false,
        series: [{ numero: 1, peso_kg: 82.5, reps: 8, rpe: 8 }],
      },
      { ejercicio_id: "e2", nombre: "Press", series_previstas: 4, series_hechas: 2, es_actual: true, series: [] },
      { ejercicio_id: "e3", nombre: "Remo", series_previstas: 3, series_hechas: 0, es_actual: false, series: [] },
      { nombre: "sin id" },
    ],
  };

  it("lee ejercicios y series; lo que no tiene forma da null", () => {
    const r = leerSeriesSesion(cruda);
    expect(r?.ejercicios.map((e) => e.nombre)).toEqual(["Sentadilla", "Press", "Remo"]);
    expect(r?.ejercicios[0]!.series[0]).toEqual({ numero: 1, pesoKg: 82.5, reps: 8, rpe: 8 });
    expect(leerSeriesSesion(null)).toBeNull();
    expect(leerSeriesSesion({ ejercicios: [] })).toBeNull();
  });

  it("estado y textos de cada ejercicio", () => {
    const e = leerSeriesSesion(cruda)!.ejercicios;
    expect(e.map(estadoEjercicio)).toEqual(["hecho", "curso", "pendiente"]);
    expect(e.map(textoSeriesEjercicio)).toEqual(["4 series", "2 de 4 series", "Sin empezar"]);
    expect(textoSeriesEjercicio({ seriesPrevistas: null, seriesHechas: 1 })).toBe("1 serie");
  });

  it("la serie se escribe con coma decimal; sin carga, solo repeticiones", () => {
    expect(textoSerie({ numero: 2, pesoKg: 82.5, reps: 8, rpe: 8 })).toBe("Serie 2 · 82,5 kg × 8 · RPE 8");
    expect(textoSerie({ numero: 1, pesoKg: 0, reps: 12, rpe: null })).toBe("Serie 1 · 12 reps");
    expect(textoSerie({ numero: 1, pesoKg: 0, reps: 1, rpe: null })).toBe("Serie 1 · 1 rep");
  });
});
