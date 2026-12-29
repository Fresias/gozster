import { describe, expect, it } from "vitest";
import {
  calcularEstadosDias,
  calcularProgresoAlCerrar,
  calcularProgresoSemana,
  calcularTeTocaHoy,
  formatearProgresoSemana,
  type DiaRutinaItem,
} from "@/lib/athlete-dias";

// GOZS-1711: reglas de los días repetibles en la función pura.
const HOY = new Date("2026-12-16T15:00:00-03:00"); // miércoles
const LUNES = "2026-12-14T18:00:00-03:00";
const MARTES = "2026-12-15T18:00:00-03:00";
const HOY_ISO = "2026-12-16T10:00:00-03:00";
const SEMANA_PASADA = "2026-12-10T18:00:00-03:00";

const dia = (id: string, orden: number, repetible?: boolean): DiaRutinaItem => ({
  id, nombre: `Día ${orden}`, orden, repetible, ejerciciosCount: 4, duracionMinutos: 30,
});
const D1 = dia("d1", 1);
const D2 = dia("d2", 2);
const CORE = dia("core", 3, true);
const PLAN = [D1, D2, CORE];

let n = 0;
const sesion = (dia_id: string, fecha: string, id = `s${++n}`) => ({ id, dia_id, fecha });
const calcular = (dias: DiaRutinaItem[], sesionesSemana: ReturnType<typeof sesion>[], extra = {}) =>
  calcularEstadosDias({ dias, sesionesSemana, fechaReferencia: HOY, ...extra });
const estado = (r: ReturnType<typeof calcular>, id: string) => r.diasConEstado.find((d) => d.id === id)!;

describe("GOZS-1711 · secuencia y «te toca hoy»", () => {
  it("un repetible nunca es «te toca», aunque sea el primero del plan", () => {
    const primero = [dia("core", 1, true), dia("a", 2), dia("b", 3)];
    expect(calcularTeTocaHoy(primero, [])?.id).toBe("a");
    const r = calcular(primero, []);
    expect(r.diaTeTocaHoy?.id).toBe("a");
    expect(estado(r, "core")).toMatchObject({ estado: "REPEATABLE", subtitulo: "Repetible · cuando quieras", esSiguiente: false });
  });

  it("hacer el repetible hoy no bloquea: el Día 1 sigue siendo «Te toca hoy», no «Próximo»", () => {
    const r = calcular(PLAN, [sesion("core", HOY_ISO)]);
    expect(estado(r, "d1")).toMatchObject({ estado: "TODAY", subtitulo: "Te toca hoy" });
    expect(r.yaEntrenoHoy).toBe(false);
    expect(estado(r, "core").subtitulo).toBe("Repetible · 1× esta semana");
  });

  it("cuenta las repeticiones de esta semana y nunca queda DONE", () => {
    const r = calcular(PLAN, [sesion("core", LUNES), sesion("core", MARTES), sesion("core", SEMANA_PASADA)]);
    expect(estado(r, "core")).toMatchObject({ estado: "REPEATABLE", subtitulo: "Repetible · 2× esta semana", vecesSemana: 2 });
  });

  it("la misma sesión repetida por id cuenta una vez", () => {
    const r = calcular(PLAN, [sesion("core", LUNES, "x"), sesion("core", LUNES, "x")]);
    expect(estado(r, "core").vecesSemana).toBe(1);
    expect(r.progreso.sesionesRepetibles).toBe(1);
  });

  it("un elegido que es repetible se ignora (no hay cambio de día)", () => {
    const r = calcular(PLAN, [], { diaElegidoHoyId: "core" });
    expect(r.cambioDeDia).toBe(false);
    expect(r.diaActivoHoy?.id).toBe("d1");
    expect(estado(r, "d1").estado).toBe("TODAY");
  });
});

describe("GOZS-1711 · semana completa y progreso (regla A: cada sesión de un repetible suma, tope N)", () => {
  const FLEX = dia("flex", 3, true);
  const PLAN_FLEX = [D1, D2, FLEX];

  it("QA 1 · Flex×2 → X = 2 (cada repetición suma)", () => {
    const p = calcularProgresoSemana(PLAN_FLEX, [sesion("flex", LUNES), sesion("flex", MARTES)], HOY);
    expect(p).toEqual({ hechos: 2, total: 3, completa: false, soloRepetibles: false, sesionesRepetibles: 2 });
    expect(formatearProgresoSemana(p)).toBe("2/3");
  });

  it("QA 2 · trampa: D1 + Flex×2 → 3/3 y semana completa, aunque falte D2", () => {
    const r = calcular(PLAN_FLEX, [sesion("d1", LUNES), sesion("flex", LUNES), sesion("flex", MARTES)]);
    expect(r).toMatchObject({ diasHechosCount: 3, totalDias: 3, semanaCompleta: true });
    expect(formatearProgresoSemana(r.progreso)).toBe("3/3");
    // D2 sigue siendo el próximo de la secuencia, pero con la semana completa no dice «Te toca hoy».
    expect(estado(r, "d2")).toMatchObject({ estado: "NEXT", subtitulo: "Próximo día" });
    expect(r.diaProximo?.id).toBe("d2");
  });

  it("QA 3 · D1 + D2 con el repetible sin hacer → 2/3, no completa y nada dice «Te toca hoy»", () => {
    const r = calcular(PLAN, [sesion("d1", LUNES), sesion("d2", MARTES)]);
    expect(r.semanaCompleta).toBe(false);
    expect(formatearProgresoSemana(r.progreso)).toBe("2/3");
    expect(r.diaTeTocaHoy).toBeNull();
    expect(r.diaActivoHoy).toBeNull();
    expect(r.diasConEstado.some((d) => d.subtitulo === "Te toca hoy" || d.estado === "TODAY")).toBe(false);
    expect(r.diaProximo?.id).toBe("d1");
  });

  it("QA 4 · todos repetibles, A×2 con N = 2 → 2/2 y semana completa, sin «te toca»", () => {
    const r = calcular([dia("a", 1, true), dia("b", 2, true)], [sesion("a", LUNES), sesion("a", MARTES)]);
    expect(r).toMatchObject({ soloRepetibles: true, diaTeTocaHoy: null, diaActivoHoy: null, diaProximo: null, semanaCompleta: true });
    expect(formatearProgresoSemana(r.progreso)).toBe("2/2");
    expect(r.diasConEstado.every((d) => d.estado === "REPEATABLE")).toBe(true);
  });

  it("tope N: Flex×5 → 3/3, nunca más que N", () => {
    const sesiones = [LUNES, MARTES, HOY_ISO, LUNES, MARTES].map((f) => sesion("flex", f));
    const p = calcularProgresoSemana(PLAN_FLEX, sesiones, HOY);
    expect(p).toMatchObject({ hechos: 3, total: 3, completa: true, sesionesRepetibles: 5 });
  });

  it("un día de la secuencia hecho dos veces cuenta una; las sesiones de semanas viejas no suman", () => {
    const p = calcularProgresoSemana(PLAN, [sesion("d1", LUNES), sesion("d1", MARTES), sesion("core", SEMANA_PASADA)], HOY);
    expect(p).toMatchObject({ hechos: 1, completa: false, sesionesRepetibles: 0 });
  });

  it("el próximo tras completar la semana es el primero de la secuencia, no un repetible con orden 1", () => {
    const r = calcular([dia("core", 1, true), dia("a", 2)], [sesion("a", LUNES), sesion("core", LUNES)]);
    expect(r.semanaCompleta).toBe(true);
    expect(r.diaProximo?.id).toBe("a");
  });

  it("desmarcar un repetible hecho 2 veces → DONE y cuenta una vez", () => {
    const sesiones = [sesion("core", LUNES), sesion("core", MARTES)];
    const r = calcular([D1, D2, { ...CORE, repetible: false }], sesiones);
    expect(estado(r, "core").estado).toBe("DONE");
    expect(r.progreso).toMatchObject({ hechos: 1, total: 3, sesionesRepetibles: 0, completa: false });
  });

  it("sin repetibles, `false` y ausente dan el mismo resultado que siempre", () => {
    const sesiones = [sesion("d1", HOY_ISO)];
    const sinCampo = calcular([dia("d1", 1), dia("d2", 2)], sesiones);
    const conFalse = calcular([dia("d1", 1, false), dia("d2", 2, false)], sesiones);
    expect(conFalse.diasConEstado.map((d) => [d.estado, d.subtitulo])).toEqual(sinCampo.diasConEstado.map((d) => [d.estado, d.subtitulo]));
    expect(sinCampo.diasConEstado.map((d) => d.subtitulo)).toEqual(["Hecho hoy", "Próximo día"]);
    expect(sinCampo).toMatchObject({ yaEntrenoHoy: true, soloRepetibles: false, diasHechosCount: 1, totalDias: 2 });
  });
});

describe("GOZS-1711 · cierre del día usa el mismo cálculo", () => {
  it("suma la sesión que se cierra una sola vez, esté o no en la lista", () => {
    const previas = [sesion("d1", LUNES)];
    const actual = { id: "cierre", dia_id: "d2" };
    const esperado = { hechos: 2, total: 3, completa: false, soloRepetibles: false, sesionesRepetibles: 0 };
    expect(calcularProgresoAlCerrar(PLAN, previas, actual, HOY)).toEqual(esperado);
    expect(calcularProgresoAlCerrar(PLAN, [...previas, sesion("d2", HOY_ISO, "cierre")], actual, HOY)).toEqual(esperado);
  });

  it("cerrar por segunda vez un repetible suma otra vez; las semanas viejas no cuentan", () => {
    const previas = [sesion("d1", SEMANA_PASADA), sesion("core", LUNES)];
    expect(calcularProgresoAlCerrar(PLAN, previas, { id: "c", dia_id: "core" }, HOY)).toMatchObject({
      hechos: 2, total: 3, sesionesRepetibles: 2, completa: false,
    });
  });

  it("sin plan no hay cálculo", () => {
    expect(calcularProgresoAlCerrar(undefined, [], { id: "c", dia_id: "d1" }, HOY)).toBeUndefined();
  });
});
