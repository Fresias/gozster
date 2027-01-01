import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MESES_SEGUIMIENTO,
  UMBRAL_PORCENTAJE,
  calcularCurva,
  cohortePorDefecto,
  mesEnFrase,
  mesSiguiente,
  normalizarCohortes,
  opcionesCohorte,
  pasoFirme,
  pasoMasCercano,
  textoSinAltas,
  textosCurva,
  type CohortePermanencia,
} from "@/lib/permanencia-cohorte";

/**
 * Métricas · «Alumnos que siguen»: las reglas puras de la curva de permanencia (`src/lib/permanencia-cohorte.ts`).
 * El tramo firme, los números y los textos se calculan acá, no en el render de la tarjeta.
 */

const cohorte = (mes: string, conteos: number[]): CohortePermanencia => ({
  cohorte: mes,
  mesesCumplidos: conteos.length - 1,
  conteos,
});
const fila = (mes: string, cumplidos: number, altas: number, siguen: number[]) => ({
  cohorte: mes,
  meses_cumplidos: cumplidos,
  altas,
  siguen,
});

describe("normalizarCohortes · lo que devuelve la RPC", () => {
  it("arma los conteos con el alta primero y ordena del mes más viejo al más nuevo", () => {
    const r = normalizarCohortes([fila("2026-08-01", 3, 9, [6, 5, 5]), fila("2026-05-01", 6, 20, [17, 15, 14, 14, 13, 13])]);
    expect(r).toEqual([
      { cohorte: "2026-05-01", mesesCumplidos: 6, conteos: [20, 17, 15, 14, 14, 13, 13] },
      { cohorte: "2026-08-01", mesesCumplidos: 3, conteos: [9, 6, 5, 5] },
    ]);
  });

  it("una cohorte sin meses cerrados queda con el alta sola", () => {
    expect(normalizarCohortes([fila("2026-11-01", 0, 4, [])])).toEqual([
      { cohorte: "2026-11-01", mesesCumplidos: 0, conteos: [4] },
    ]);
  });

  it("solo toma los meses ya cerrados aunque vengan más conteos", () => {
    expect(normalizarCohortes([fila("2026-09-01", 2, 5, [4, 4, 4, 4])])[0]!.conteos).toEqual([5, 4, 4]);
  });

  it("la curva nunca sube: un conteo mayor que el anterior se achata", () => {
    expect(normalizarCohortes([fila("2026-05-01", 3, 10, [8, 9, 12])])[0]!.conteos).toEqual([10, 8, 8, 8]);
  });

  it.each([
    ["no es una lista", null],
    ["no es una lista", { cohorte: "2026-05-01" }],
    ["fila vacía", [null]],
    ["mes que no es día 1", [fila("2026-05-15", 0, 1, [])]],
    ["mes inexistente", [fila("2026-13-01", 0, 1, [])]],
    ["altas negativas", [fila("2026-05-01", 0, -1, [])]],
    ["altas con decimales", [fila("2026-05-01", 0, 1.5, [])]],
    ["más de 6 meses", [fila("2026-05-01", 7, 9, [9, 9, 9, 9, 9, 9, 9])]],
    ["faltan conteos de meses cerrados", [fila("2026-05-01", 3, 9, [8, 7])]],
    ["conteo que no es número", [{ cohorte: "2026-05-01", meses_cumplidos: 1, altas: 3, siguen: ["2"] }]],
  ])("rechaza una respuesta con otra forma (%s)", (_caso, datos) => {
    expect(() => normalizarCohortes(datos)).toThrow();
  });
});

describe("pasoFirme · la regla del prototipo", () => {
  /** El cálculo de la lámina, tal cual: firme desde el primer mes después del cual ningún mes pierde más de uno. */
  const reglaDeLaLamina = (c: number[]) => {
    let corte = c.length - 1;
    for (let i = c.length - 2; i >= 0; i--) {
      if (c[i]! - c[i + 1]! <= 1) corte = i;
      else break;
    }
    return corte;
  };

  it("firme desde el mes en que deja de perder más de un alumno", () => {
    expect(pasoFirme([20, 17, 15, 14, 14, 13, 13])).toBe(2);
    expect(pasoFirme([30, 26, 24, 21, 20, 20, 19])).toBe(3);
  });

  it("firme desde el alta cuando ningún mes pierde más de uno", () => {
    expect(pasoFirme([10, 9, 9, 8, 8, 8, 7])).toBe(0);
    expect(pasoFirme([6, 6, 6, 6, 6, 6, 6])).toBe(0);
  });

  it("sin tramo firme cuando el último mes todavía pierde más de uno", () => {
    expect(pasoFirme([20, 18, 16, 14, 12, 10, 7])).toBe(6);
  });

  it("una baja suelta en el medio corta el tramo: cuenta la última racha", () => {
    expect(pasoFirme([20, 20, 20, 17, 17, 17, 17])).toBe(3);
  });

  it("cohorte en curso: la misma regla sobre los meses cerrados", () => {
    expect(pasoFirme([9, 6, 5, 5])).toBe(1);
    expect(pasoFirme([9, 6])).toBe(1);
    expect(pasoFirme([9, 8])).toBe(0);
  });

  it("un solo punto (ningún mes cerrado) no tiene tramo", () => {
    expect(pasoFirme([9])).toBe(0);
    expect(pasoFirme([])).toBe(0);
  });

  it("una curva que llegó a cero no está firme: no queda a quién seguir", () => {
    expect(pasoFirme([3, 1, 0, 0, 0, 0, 0])).toBe(6);
    expect(pasoFirme([1, 0])).toBe(1);
  });

  it("PROPIEDAD: para toda curva que no sube ni termina en cero, da lo mismo que el cálculo de la lámina", () => {
    const curvaValida = fc
      .tuple(fc.integer({ min: 1, max: 60 }), fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 6 }))
      .map(([fin, perdidas]) => {
        // Se arma de atrás para adelante: el final es `fin` (> 0) y cada mes anterior tiene lo que se perdió después.
        const serie = [fin];
        for (const p of perdidas) serie.unshift(serie[0]! + p);
        return serie;
      });
    fc.assert(
      fc.property(curvaValida, (serie) => {
        expect(pasoFirme(serie)).toBe(reglaDeLaLamina(serie));
      }),
    );
  });
});

describe("calcularCurva · números, puntos y trazos", () => {
  const completa = cohorte("2026-05-01", [20, 17, 15, 14, 14, 13, 13]);

  it("un punto por mes cerrado, con el alta arriba a la izquierda y el eje en cero", () => {
    const c = calcularCurva(completa);
    expect(c.puntos.map((p) => p.rotulo)).toEqual(["Alta", "Mes 1", "Mes 2", "Mes 3", "Mes 4", "Mes 5", "Mes 6"]);
    expect(c.puntos[0]).toMatchObject({ x: 0, y: 0, valor: 20 });
    expect(c.puntos[6]).toMatchObject({ x: 100, y: 35, valor: 13 });
    expect(c.puntos[3]).toMatchObject({ x: 50, y: 30 });
    expect(c.completa).toBe(true);
  });

  it("parte la curva en el tramo que baja y el firme, que comparten el punto del quiebre", () => {
    const c = calcularCurva(completa);
    expect(c.corte).toBe(2);
    expect(c.firme).toBe(true);
    expect(c.lineaBaja).toBe("M0 0 L16.67 15 L33.33 25");
    expect(c.lineaFirme).toBe("M33.33 25 L50 30 L66.67 30 L83.33 35 L100 35");
    expect(c.areaBaja).toBe("M0 0 L16.67 15 L33.33 25 L33.33 100 L0 100 Z");
    expect(c.areaFirme.endsWith("L100 100 L33.33 100 Z")).toBe(true);
  });

  it("firme desde el alta: no hay tramo que baja", () => {
    const c = calcularCurva(cohorte("2026-05-01", [10, 9, 9, 8, 8, 8, 7]));
    expect(c).toMatchObject({ corte: 0, firme: true, lineaBaja: "", areaBaja: "" });
    expect(c.lineaFirme.startsWith("M0 0 ")).toBe(true);
  });

  it("sin tramo firme: toda la curva baja y no hay trazo de tinta", () => {
    const c = calcularCurva(cohorte("2026-05-01", [20, 18, 16, 14, 12, 10, 7]));
    expect(c).toMatchObject({ corte: 6, firme: false, lineaFirme: "", areaFirme: "" });
    expect(c.lineaBaja.endsWith("L100 65")).toBe(true);
  });

  it("cohorte en curso: la curva llega hasta el último mes cerrado, sobre la escala de 6 meses", () => {
    const c = calcularCurva(cohorte("2026-08-01", [9, 6, 5, 5]));
    expect(c.completa).toBe(false);
    expect(c.puntos).toHaveLength(4);
    expect(c.puntos[3]!.x).toBe(50);
    expect(c.lineaFirme).toBe("M16.67 33.33 L33.33 44.44 L50 44.44");
  });

  it("sin meses cerrados no hay trazos", () => {
    const c = calcularCurva(cohorte("2026-11-01", [4]));
    expect(c).toMatchObject({ firme: false, lineaBaja: "", lineaFirme: "", areaBaja: "", areaFirme: "" });
    expect(c.puntos).toHaveLength(1);
  });

  it("cohorte vacía: nada se divide por cero", () => {
    const c = calcularCurva(cohorte("2026-03-01", [0, 0, 0, 0, 0, 0, 0]));
    expect(c.altas).toBe(0);
    expect(c.puntos.every((p) => p.y === 100 && Number.isFinite(p.x))).toBe(true);
  });

  describe("regla de números de Inicio: personas hasta 999, porcentajes desde 1.000", () => {
    it("con 999 altas muestra personas", () => {
      const c = calcularCurva(cohorte("2026-05-01", [999, 900, 850, 800, 790, 789, 788]));
      expect(c.modo).toBe("personas");
      expect(c.puntos[0]!.texto).toBe("999 alumnos");
      expect(c.puntos[6]!.lectura).toBe("Mes 6: 788 alumnos");
    });

    it("con 1.000 altas muestra porcentajes en toda la curva, también en los puntos de menos de 1.000", () => {
      expect(UMBRAL_PORCENTAJE).toBe(1000);
      const c = calcularCurva(cohorte("2026-05-01", [1000, 900, 850, 800, 790, 789, 712]));
      expect(c.modo).toBe("porcentaje");
      expect(c.puntos.map((p) => p.texto)).toEqual(["100 %", "90 %", "85 %", "80 %", "79 %", "79 %", "71 %"]);
      expect(c.puntos[3]!.lectura).toBe("Mes 3: 80 %");
    });

    it("un solo alumno se escribe en singular", () => {
      const c = calcularCurva(cohorte("2026-05-01", [3, 2, 1, 1, 1, 1, 1]));
      expect(c.puntos[2]!.lectura).toBe("Mes 2: 1 alumno");
    });
  });
});

describe("textosCurva · lo que escribe la tarjeta", () => {
  const de = (mes: string, conteos: number[], actividad: Parameters<typeof textosCurva>[2] = "TODAS") => {
    const c = cohorte(mes, conteos);
    return textosCurva(c, calcularCurva(c), actividad);
  };

  it("cohorte completa: cifra en personas, mes del quiebre escrito y sin nombre de mes puesto a mano", () => {
    const t = de("2026-05-01", [20, 17, 15, 14, 14, 13, 13]);
    expect(t.subtitulo).toBe("Altas de mayo de 2026 · 20 alumnos");
    expect(t.cifra).toBe("13 de 20");
    expect(t.detalle).toBe("siguen después de 6 meses");
    expect(t.frase).toBe("Desde el mes 2 no se fue más de un alumno por mes.");
    expect(t.rotuloCorte).toBe("Mes 2");
    expect([t.valorInicio, t.valorFin]).toEqual(["20", "13"]);
  });

  it("concordancia: uno «sigue», varios «siguen»; «1 mes», «3 meses»", () => {
    expect(de("2026-05-01", [4, 2, 1, 1, 1, 1, 1]).detalle).toBe("sigue después de 6 meses");
    expect(de("2026-10-01", [4, 3]).detalle).toBe("siguen después de 1 mes");
    expect(de("2026-10-01", [4, 3]).frase).toBe(
      "Va 1 de 6 meses cerrados. Hasta ahora, desde el alta no se fue más de un alumno por mes.",
    );
  });

  it("firme desde el alta, sin tramo firme y sin nadie: tres frases distintas", () => {
    expect(de("2026-05-01", [10, 9, 9, 8, 8, 8, 7]).frase).toBe("Desde el alta no se fue más de un alumno por mes.");
    const baja = de("2026-05-01", [20, 18, 16, 14, 12, 10, 7]);
    expect(baja.frase).toBe("Todavía se va más de un alumno por mes.");
    expect(baja.rotuloCorte).toBeNull();
    const nadie = de("2026-05-01", [3, 1, 0, 0, 0, 0, 0]);
    expect(nadie.frase).toBe("Ya no sigue ninguno de los alumnos de este mes.");
    expect(nadie.cifra).toBe("0 de 3");
    expect(nadie.rotuloCorte).toBeNull();
  });

  it("cohorte en curso: dice cuántos meses van y habla de «hasta ahora»", () => {
    const t = de("2026-08-01", [9, 6, 5, 5]);
    expect(t.cifra).toBe("5 de 9");
    expect(t.detalle).toBe("siguen después de 3 meses");
    expect(t.frase).toBe("Van 3 de 6 meses cerrados. Hasta ahora, desde el mes 1 no se fue más de un alumno por mes.");
    expect(de("2026-08-01", [9, 6, 4, 2]).frase).toBe("Van 3 de 6 meses cerrados. Todavía se va más de un alumno por mes.");
  });

  it("sin meses cerrados no hay cifra ni frase, pero sí el subtítulo", () => {
    const t = de("2026-11-01", [4]);
    expect(t).toMatchObject({ cifra: "", detalle: "", frase: "", valorFin: "", rotuloCorte: null });
    expect(t.subtitulo).toBe("Altas de noviembre de 2026 · 4 alumnos");
  });

  it("con el filtro de la página, el subtítulo nombra la actividad", () => {
    expect(de("2026-05-01", [8, 7, 7, 7, 7, 7, 7], "BOXEO").subtitulo).toBe("Altas de mayo de 2026 · Boxeo · 8 alumnos");
    expect(de("2026-05-01", [1, 1, 1, 1, 1, 1, 1], "RUTINAS").subtitulo).toBe(
      "Altas de mayo de 2026 · Rutina online · 1 alumno",
    );
  });

  it("el nombre accesible del gráfico resume la curva: alta, quiebre y final, más la frase", () => {
    expect(de("2026-05-01", [20, 17, 15, 14, 14, 13, 13]).resumen).toBe(
      "Altas de mayo de 2026. Alta: 20 alumnos. Mes 2: 15 alumnos. Mes 6: 13 alumnos. Desde el mes 2 no se fue más de un alumno por mes.",
    );
    // Sin quiebre intermedio, el alta y el final.
    expect(de("2026-05-01", [20, 18, 16, 14, 12, 10, 7]).resumen).toBe(
      "Altas de mayo de 2026. Alta: 20 alumnos. Mes 6: 7 alumnos. Todavía se va más de un alumno por mes.",
    );
  });

  it("la tabla alternativa trae siempre los 7 puntos; los meses sin cerrar lo dicen", () => {
    expect(de("2026-05-01", [20, 17, 15, 14, 14, 13, 13]).tabla).toEqual([
      { rotulo: "Alta", texto: "20 alumnos" },
      { rotulo: "Mes 1", texto: "17 alumnos" },
      { rotulo: "Mes 2", texto: "15 alumnos" },
      { rotulo: "Mes 3", texto: "14 alumnos" },
      { rotulo: "Mes 4", texto: "14 alumnos" },
      { rotulo: "Mes 5", texto: "13 alumnos" },
      { rotulo: "Mes 6", texto: "13 alumnos" },
    ]);
    const enCurso = de("2026-08-01", [9, 6, 5, 5]).tabla;
    expect(enCurso).toHaveLength(MESES_SEGUIMIENTO + 1);
    expect(enCurso.slice(4).map((f) => f.texto)).toEqual(["Todavía no cerró", "Todavía no cerró", "Todavía no cerró"]);
  });

  it("la nota al pie dice lo mismo que se muestra: personas o porcentajes", () => {
    const personas = de("2026-05-01", [20, 17, 15, 14, 14, 13, 13]);
    expect(personas.nota).toBe(
      "Sigue quien no estaba de baja al cierre de cada mes; quien volvió después de una baja cuenta como que siguió. Se muestran personas; con 1.000 altas o más, porcentajes.",
    );
    expect(personas.cifra).not.toContain("%");

    const porcentaje = de("2026-05-01", [1200, 1100, 1000, 950, 900, 880, 852]);
    expect(porcentaje.nota).toContain("Con 1.000 altas o más se muestran porcentajes de las altas del mes.");
    expect(porcentaje.cifra).toBe("71 %");
    expect(porcentaje.detalle).toBe("siguen después de 6 meses");
    expect([porcentaje.valorInicio, porcentaje.valorFin]).toEqual(["100 %", "71 %"]);
    // Desde 1.000 el conteo no lleva cifra (misma regla que «Para hoy» en Inicio).
    expect(porcentaje.subtitulo).toBe("Altas de mayo de 2026");
    expect(porcentaje.tabla[0]!.texto).toBe("100 %");
  });

  it("vacío de una cohorte: nombra el mes y, si hay filtro, la actividad", () => {
    expect(de("2026-03-01", [0, 0, 0, 0, 0, 0, 0]).subtitulo).toBe("Altas de marzo de 2026");
    expect(textoSinAltas("2026-03-01")).toBe("Sin altas en marzo de 2026");
    expect(textoSinAltas("2026-03-01", "FUNCIONAL")).toBe("Sin altas de Funcional en marzo de 2026");
  });
});

describe("cohortes: cuál se muestra y cómo se eligen", () => {
  const doce = (altasPorMes: Record<string, number>) =>
    ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map(
      (m, i): CohortePermanencia => {
        const cumplidos = Math.min(6, 11 - i);
        const altas = altasPorMes[m] ?? 0;
        return { cohorte: `${m}-01`, mesesCumplidos: cumplidos, conteos: Array.from({ length: cumplidos + 1 }, () => altas) };
      },
    );

  it("por defecto, la más nueva que ya cumplió los 6 meses y tiene altas", () => {
    expect(cohortePorDefecto(doce({ "2026-02": 5, "2026-04": 3, "2026-09": 7 }))).toBe("2026-04-01");
  });

  it("si ninguna completa tiene altas, la más nueva con altas y algún mes cerrado", () => {
    expect(cohortePorDefecto(doce({ "2026-08": 2, "2026-11": 9 }))).toBe("2026-08-01");
  });

  it("si solo hay altas del mes pasado, esa", () => {
    expect(cohortePorDefecto(doce({ "2026-11": 9 }))).toBe("2026-11-01");
  });

  it("sin altas, la más nueva completa; sin cohortes, ninguna", () => {
    expect(cohortePorDefecto(doce({}))).toBe("2026-05-01");
    expect(cohortePorDefecto([])).toBeNull();
  });

  it("el selector lista de la más nueva a la más vieja, con el mes escrito", () => {
    const opciones = opcionesCohorte(doce({}));
    expect(opciones).toHaveLength(12);
    expect(opciones[0]).toEqual({ value: "2026-11-01", label: "Noviembre de 2026" });
    expect(opciones[11]).toEqual({ value: "2025-12-01", label: "Diciembre de 2025" });
  });

  it("los meses salen del calendario, sin correrse de día ni de año", () => {
    expect(mesEnFrase("2026-06-01")).toBe("junio de 2026");
    expect(mesEnFrase("2026-01-01")).toBe("enero de 2026");
    expect(mesSiguiente("2026-11-01")).toBe("2026-12-01");
    expect(mesSiguiente("2026-12-01")).toBe("2027-01-01");
  });
});

describe("pasoMasCercano · del puntero al mes", () => {
  it("lleva un punto del ancho al paso más cercano de la escala de 6 meses", () => {
    expect(pasoMasCercano(0, 6)).toBe(0);
    expect(pasoMasCercano(0.5, 6)).toBe(3);
    expect(pasoMasCercano(0.58, 6)).toBe(3);
    expect(pasoMasCercano(0.59, 6)).toBe(4);
    expect(pasoMasCercano(1, 6)).toBe(6);
  });

  it("no se sale de los extremos ni del último mes cerrado", () => {
    expect(pasoMasCercano(-0.4, 6)).toBe(0);
    expect(pasoMasCercano(1.7, 6)).toBe(6);
    expect(pasoMasCercano(0.9, 3)).toBe(3);
    expect(pasoMasCercano(Number.NaN, 6)).toBe(0);
  });
});
