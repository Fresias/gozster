import { describe, expect, it } from "vitest";
import {
  armarFichasInicio,
  armarHeroeInicio,
  contarAlumnosPendientes,
  formatearAlDia,
  formatearConteoFicha,
  motivosPorAlumno,
  porcentajeSobre,
  textoVerTodos,
} from "@/lib/inicio-fichas";
import { armarPendientes } from "@/lib/pendientes-hoy";

/** GOZS-1746 · Inicio B1: héroe, tope por número, «Ver todos» y motivos por alumno. */
const conteo = (c: Partial<Record<"cuota" | "sin_rutina" | "sin_entrenar" | "al_dia", number>>) => ({
  cuota: 0,
  sin_rutina: 0,
  sin_entrenar: 0,
  al_dia: 0,
  ...c,
});

describe("GOZS-1746 · porcentaje", () => {
  it("GIVEN 1.250 de 2.000 (empate exacto en 62,5) THEN «62%», como la lámina de tope", () => {
    expect(porcentajeSobre(1250, 2000)).toBe("62%");
  });

  it("THEN fuera del empate redondea al más cercano, sin cambiar la regla vigente", () => {
    expect(formatearAlDia(2, 7)).toBe("29%");
    expect(formatearConteoFicha(1000, 1500)).toBe("67%");
    expect(porcentajeSobre(1251, 2000)).toBe("63%");
    expect(porcentajeSobre(1249, 2000)).toBe("62%");
    expect(porcentajeSobre(1, 200)).toBe("0%"); // 0,5 → par (0)
    expect(porcentajeSobre(3, 200)).toBe("2%"); // 1,5 → par (2)
    expect(porcentajeSobre(5000, 2000)).toBe("100%");
  });
});

describe("GOZS-1746 · héroe", () => {
  it("GIVEN sin filtro THEN cuenta alumnos distintos, en singular o plural", () => {
    expect(armarHeroeInicio({ alumnosPendientes: 4, conteo: conteo({ cuota: 2, sin_rutina: 2, sin_entrenar: 1 }), activos: 150, activa: null })).toEqual({
      valor: "4",
      texto: "alumnos necesitan algo",
    });
    expect(armarHeroeInicio({ alumnosPendientes: 1, conteo: conteo({}), activos: 150, activa: null }).texto).toBe("alumno necesita algo");
  });

  it("GIVEN 1.000 o más THEN pasa a % sobre los activos con «de tus alumnos…»", () => {
    expect(armarHeroeInicio({ alumnosPendientes: 1250, conteo: conteo({}), activos: 2000, activa: null })).toEqual({
      valor: "62%",
      texto: "de tus alumnos necesitan algo",
    });
    expect(armarHeroeInicio({ alumnosPendientes: 999, conteo: conteo({}), activos: 2000, activa: null }).valor).toBe("999");
  });

  it("GIVEN una ficha activa THEN muestra su conteo con su texto; «Al día» siempre en %", () => {
    const c = conteo({ cuota: 1, sin_rutina: 1200, sin_entrenar: 9, al_dia: 58 });
    expect(armarHeroeInicio({ alumnosPendientes: 1210, conteo: c, activos: 2000, activa: "cuota" })).toEqual({ valor: "1", texto: "alumno con cuota vencida" });
    expect(armarHeroeInicio({ alumnosPendientes: 1210, conteo: c, activos: 2000, activa: "sin_rutina" })).toEqual({ valor: "60%", texto: "de tus alumnos sin rutina" });
    expect(armarHeroeInicio({ alumnosPendientes: 1210, conteo: c, activos: 2000, activa: "sin_entrenar" })).toEqual({ valor: "9", texto: "alumnos sin entrenar" });
    expect(armarHeroeInicio({ alumnosPendientes: 4, conteo: conteo({ al_dia: 2 }), activos: 7, activa: "al_dia" })).toEqual({ valor: "29%", texto: "de tus alumnos al día" });
  });
});

describe("GOZS-1746 · alumnos distintos y motivos", () => {
  const pendientes = armarPendientes({
    molestias: [],
    cuotas: [{ alumnoId: "ana", alumnoNombre: "Ana" }],
    sinRutina: [{ alumnoId: "ana", alumnoNombre: "Ana" }, { alumnoId: "beto", alumnoNombre: "Beto" }],
    sinEntrenar: [{ alumnoId: "ana", alumnoNombre: "Ana" }],
  });

  it("GIVEN Ana en tres fichas THEN el héroe la cuenta una vez y las fichas suman más", () => {
    const f = armarFichasInicio(pendientes, []);
    expect(f.conteo.cuota + f.conteo.sin_rutina + f.conteo.sin_entrenar).toBe(4);
    expect(contarAlumnosPendientes(pendientes, f.conteo)).toBe(2);
  });

  it("GIVEN el directorio a medio leer THEN el héroe nunca es menor que la ficha más grande", () => {
    const f = armarFichasInicio(pendientes, [], { sin_rutina: 40 });
    expect(contarAlumnosPendientes(pendientes, f.conteo)).toBe(40);
  });

  it("THEN los motivos de cada alumno van del más grave al menos grave (Vencida > Sin rutina > Sin entrenar)", () => {
    expect(motivosPorAlumno(pendientes).get("ana")).toEqual(["cuota", "sin_rutina", "sin_entrenar"]);
    expect(motivosPorAlumno(pendientes).get("beto")).toEqual(["sin_rutina"]);
  });
});

describe("GOZS-1746 · «Ver todos»", () => {
  it("GIVEN menos de 1.000 THEN «Ver todos (N)»; desde 1.000, sin cifra", () => {
    expect(textoVerTodos(20)).toBe("Ver todos (20)");
    expect(textoVerTodos(999)).toBe("Ver todos (999)");
    expect(textoVerTodos(1000)).toBe("Ver todos");
  });
});
