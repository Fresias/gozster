import { describe, expect, it } from "vitest";
import { armarPendientes, type CuotaPendiente, type MolestiaPendiente } from "@/lib/pendientes-hoy";
import { formatearDinero } from "@/lib/formato";

const haceDias = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const dolor = (alumnoId: string, eva: number, esAlarma = false): MolestiaPendiente => ({
  id: `m-${alumnoId}-${eva}`,
  alumnoId,
  alumnoNombre: alumnoId,
  zona: "HOMBRO",
  eva,
  esAlarma,
  fecha: haceDias(1),
});
const cuota = (alumnoId: string, dias: number, monto?: number | null): CuotaPendiente => ({
  alumnoId,
  alumnoNombre: alumnoId,
  monto,
  fechaVencimiento: haceDias(dias),
});
const alumno = (alumnoId: string, ultimoEntreno: string | null = null) => ({ alumnoId, alumnoNombre: alumnoId, ultimoEntreno });
const nada = { molestias: [], cuotas: [], sinRutina: [], sinEntrenar: [] };
const ids = (filas: { alumnoId: string }[]) => filas.map((f) => f.alumnoId);

describe("armarPendientes · «Para revisar hoy»", () => {
  it("un alumno con varios motivos cuenta una vez en «todo» y una en cada filtro", () => {
    const { todo, porTipo } = armarPendientes({
      molestias: [dolor("ana", 8), dolor("ana", 5)],
      cuotas: [cuota("ana", 3)],
      sinRutina: [alumno("ana"), alumno("beto")],
      sinEntrenar: [alumno("ana")],
    });

    expect(ids(todo)).toEqual(["ana", "beto"]);
    expect(todo[0]!).toMatchObject({ tipo: "dolor", insignia: "Dolor alto" });
    expect(todo[0]!.detalle).toContain("también cuota vencida y sin rutina y sin entrenar");
    expect(ids(porTipo.dolor)).toEqual(["ana"]);
    expect(ids(porTipo.cuota)).toEqual(["ana"]);
    expect(ids(porTipo.sin_rutina)).toEqual(["ana", "beto"]);
    expect(ids(porTipo.sin_entrenar)).toEqual(["ana"]);
  });

  it("ordena por motivo y, dentro de cada uno, por gravedad o antigüedad", () => {
    const { todo, porTipo } = armarPendientes({
      molestias: [dolor("medio", 5), dolor("alarma", 2, true), dolor("alto", 9)],
      cuotas: [cuota("reciente", 2), cuota("vieja", 40)],
      sinRutina: [alumno("sin-rutina")],
      sinEntrenar: [alumno("hace-8", haceDias(8)), alumno("hace-30", haceDias(30)), alumno("nunca")],
    });

    expect(ids(porTipo.dolor)).toEqual(["alto", "alarma", "medio"]);
    expect(ids(porTipo.cuota)).toEqual(["vieja", "reciente"]);
    expect(ids(porTipo.sin_entrenar)).toEqual(["nunca", "hace-30", "hace-8"]);
    expect(ids(todo)).toEqual(["alto", "alarma", "medio", "vieja", "reciente", "sin-rutina", "nunca", "hace-30", "hace-8"]);
  });

  it("escribe el monto solo si la cuota está leída", () => {
    const { porTipo } = armarPendientes({
      ...nada,
      cuotas: [cuota("leida", 5, 25_000), cuota("sin-leer", 4), cuota("nula", 3, null)],
    });

    expect(porTipo.cuota.map((f) => f.detalle)).toEqual([
      `${formatearDinero(25_000)} · venció hace 5 días`,
      "Venció hace 4 días",
      "Venció hace 3 días",
    ]);
  });

  it("sin monto ni fecha dice que hay una cuota sin pagar", () => {
    const { porTipo } = armarPendientes({ ...nada, cuotas: [{ alumnoId: "x", alumnoNombre: "x" }] });
    expect(porTipo.cuota[0]!.detalle).toBe("Tiene una cuota sin pagar");
  });
});
