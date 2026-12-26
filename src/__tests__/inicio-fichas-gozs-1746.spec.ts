import { describe, expect, it } from "vitest";
import {
  armarFichasInicio,
  avanceCobroMes,
  contarAlumnosPendientes,
  formatearAlDia,
  formatearConteoFicha,
  formatearDineroInicio,
  motivosPorAlumno,
  porcentajeSobre,
  textoConteoLista,
  textoVerTodos,
} from "@/lib/inicio-fichas";
import { armarPendientes } from "@/lib/pendientes-hoy";

/** GOZS-1746 · Inicio móvil: tope por número, dinero héroe, «Para hoy · N alumnos», «Ver todos» y motivos por alumno. */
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

describe("GOZS-1746 · dinero héroe", () => {
  it("GIVEN $75.000 cobrados y $50.000 por cobrar THEN «60% del mes» y la barra al 60 %", () => {
    expect(avanceCobroMes(75_000, 50_000)).toEqual({ porcentaje: "60%", fraccion: 0.6 });
    expect(formatearDineroInicio(75_000)).toBe("$75.000");
  });

  it("GIVEN nada esperado este mes THEN 0 % y barra vacía (sin dividir por cero)", () => {
    expect(avanceCobroMes(0, 0)).toEqual({ porcentaje: "0%", fraccion: 0 });
  });

  it("GIVEN 6 cifras THEN exacto; desde 7 cifras, compacto", () => {
    expect(formatearDineroInicio(999_999)).toBe("$999.999");
    expect(formatearDineroInicio(3_400_000)).toBe("$3,4 M");
  });
});

describe("GOZS-1746 · conteo de «Para hoy»", () => {
  it("GIVEN 1, 4 o 999 THEN «1 alumno», «4 alumnos», «999 alumnos»; desde 1.000, sin cifra", () => {
    expect(textoConteoLista(1)).toBe("1 alumno");
    expect(textoConteoLista(4)).toBe("4 alumnos");
    expect(textoConteoLista(999)).toBe("999 alumnos");
    expect(textoConteoLista(1000)).toBeNull();
  });
});

describe("GOZS-1746 · alumnos distintos y motivos", () => {
  const pendientes = armarPendientes({
    molestias: [],
    cuotas: [{ alumnoId: "ana", alumnoNombre: "Ana" }],
    sinRutina: [{ alumnoId: "ana", alumnoNombre: "Ana" }, { alumnoId: "beto", alumnoNombre: "Beto" }],
    sinEntrenar: [{ alumnoId: "ana", alumnoNombre: "Ana" }],
  });

  it("GIVEN Ana en tres fichas THEN «Para hoy» la cuenta una vez y las fichas suman más", () => {
    const f = armarFichasInicio(pendientes, []);
    expect(f.conteo.cuota + f.conteo.sin_rutina + f.conteo.sin_entrenar).toBe(4);
    expect(contarAlumnosPendientes(pendientes, f.conteo)).toBe(2);
  });

  it("GIVEN el directorio a medio leer THEN el total de «Para hoy» nunca es menor que la ficha más grande", () => {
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
