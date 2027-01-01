import { describe, expect, it } from "vitest";
import { nivelDesdeEva } from "@/lib/dolor";
import {
  anuncioDeFila,
  conteoPorZona,
  cruzarRutina,
  detalleCuestionario,
  detalleDolor,
  filasPendientes,
  insigniaDeFila,
  leerCelda,
  leerMatrizSalud,
  leerRutinaSalud,
  pendientesCompletas,
  personas,
  sumarFilas,
  zonaMasRepetida,
  zonasDeFila,
  type FilaSalud,
} from "@/lib/metricas-salud";
import { ZONAS_CUERPO } from "@/lib/zonas-cuerpo";

/**
 * Métricas · «Lesiones y molestias»: modelo puro. Entra la respuesta de la base tal cual (claves del
 * cuestionario y del dolor, snake_case) y sale lo que la tarjeta dibuja. Datos inventados.
 */

// Martes 29 dic 2026, 15:00 en Buenos Aires.
const AHORA = new Date("2026-12-29T18:00:00Z");

const cruda = (cambios: Record<string, unknown> = {}) => ({
  alumno_id: "a1",
  nombre: "Alumno Uno",
  declaradas: ["RODILLA", "TOBILLO_PIE"],
  declarado_sin_zona: false,
  cuestionario_at: "2026-08-12T14:00:00Z",
  dolores: [{ zona: "RODILLA", eva: 6, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 }],
  ...cambios,
});

const respuesta = (filas: unknown[], cambios: Record<string, unknown> = {}) => ({
  alcance: "ORGANIZACION",
  resumen: { alumnos: 40, con_datos_salud: 35, con_algo: filas.length, con_dolor_activo: 1, con_dolor_pendiente: 1 },
  filas,
  siguiente: null,
  ...cambios,
});

const fila = (cambios: Record<string, unknown> = {}): FilaSalud => leerMatrizSalud(respuesta([cruda(cambios)]))!.filas[0]!;
const celda = (f: FilaSalud, zona: string) => f.celdas.find((c) => c.zona === zona)!;

describe("leerMatrizSalud · de la base a la matriz", () => {
  it("arma una celda por zona, en el orden de la matriz, con lo declarado y el dolor", () => {
    const f = fila();
    expect(f.celdas.map((c) => c.zona)).toEqual(ZONAS_CUERPO.map((z) => z.id));
    expect(zonasDeFila(f)).toEqual(["RODILLA", "TOBILLO_PIE"]);
    expect(celda(f, "RODILLA")).toEqual({
      zona: "RODILLA",
      declarada: true,
      dolor: { eva: 6, alarma: false, nivel: "medio", estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 },
    });
    expect(celda(f, "TOBILLO_PIE")).toEqual({ zona: "TOBILLO_PIE", declarada: true, dolor: null });
    expect(celda(f, "HOMBRO")).toEqual({ zona: "HOMBRO", declarada: false, dolor: null });
    expect(f).toMatchObject({ alumnoId: "a1", nombre: "Alumno Uno", situacion: "pendiente", nivel: "medio" });
  });

  it("un dolor en «OTRO» tiene columna: va a «Otra» (el prototipo lo perdía)", () => {
    const f = fila({ declaradas: [], dolores: [{ zona: "OTRO", eva: 4, alarma: false, estado: "PENDIENTE", fecha: "2026-12-29", reportes: 1 }] });
    expect(zonasDeFila(f)).toEqual(["OTRA"]);
    expect(celda(f, "OTRA").dolor).toMatchObject({ eva: 4, nivel: "medio" });
  });

  it("«Tobillo» del dolor y «Tobillo o pie» del cuestionario son la misma columna", () => {
    const f = fila({ declaradas: ["TOBILLO_PIE"], dolores: [{ zona: "TOBILLO", eva: 3, alarma: false, estado: "ATENDIDO", fecha: "2026-12-20", reportes: 2 }] });
    expect(zonasDeFila(f)).toEqual(["TOBILLO_PIE"]);
    expect(celda(f, "TOBILLO_PIE")).toMatchObject({ declarada: true, dolor: { eva: 3, estado: "ATENDIDO", reportes: 2 } });
  });

  it("una clave que ningún catálogo conoce no desaparece: cae en «Otra», y si coincide con «OTRO» queda la que manda", () => {
    const f = fila({
      declaradas: ["PANTORRILLA"],
      dolores: [
        { zona: "ISQUIOS", eva: 3, alarma: false, estado: "ATENDIDO", fecha: "2026-12-01", reportes: 1 },
        { zona: "OTRO", eva: 5, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 },
      ],
    });
    expect(zonasDeFila(f)).toEqual(["OTRA"]);
    expect(celda(f, "OTRA")).toMatchObject({ declarada: true, dolor: { eva: 5, estado: "PENDIENTE", reportes: 1 } });
    // Dos del mismo estado en la misma columna: manda la peor y se suman los reportes.
    const g = fila({
      declaradas: [],
      dolores: [
        { zona: "ISQUIOS", eva: 8, alarma: false, estado: "PENDIENTE", fecha: "2026-12-01", reportes: 2 },
        { zona: "OTRO", eva: 5, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 },
      ],
    });
    expect(celda(g, "OTRA").dolor).toMatchObject({ eva: 8, nivel: "alto", reportes: 3 });
  });

  it("declaró una lesión sin zona (cuestionario viejo): queda declarada en «Otra»", () => {
    const f = fila({ declaradas: [], declarado_sin_zona: true, dolores: [] });
    expect(zonasDeFila(f)).toEqual(["OTRA"]);
    expect(f).toMatchObject({ situacion: "declarado", nivel: null });
  });

  it("el grado sale de nivelDesdeEva: un síntoma de alarma es siempre «alto», tenga la EVA que tenga", () => {
    const conAlarma = fila({ dolores: [{ zona: "RODILLA", eva: 2, alarma: true, estado: "PENDIENTE", fecha: "2026-12-29", reportes: 1 }] });
    expect(celda(conAlarma, "RODILLA").dolor).toMatchObject({ eva: 2, alarma: true, nivel: "alto" });
    expect(conAlarma.nivel).toBe("alto");
    for (const eva of [0, 3, 4, 6, 7, 10]) {
      const f = fila({ dolores: [{ zona: "RODILLA", eva, alarma: false, estado: "PENDIENTE", fecha: null, reportes: 1 }] });
      expect(celda(f, "RODILLA").dolor!.nivel).toBe(nivelDesdeEva(eva, false));
    }
    // El prototipo miraba solo la EVA: con EVA 2 y alarma daba «leve».
    expect(nivelDesdeEva(2, true)).toBe("alto");
  });

  it("EVA fuera de rango o ausente no rompe: se acota, y sin EVA vale 5 como en la vista", () => {
    const f = fila({
      declaradas: [],
      dolores: [
        { zona: "HOMBRO", eva: 14, alarma: false, estado: "PENDIENTE", fecha: "2026-12-29", reportes: 1 },
        { zona: "CODO", eva: null, alarma: false, estado: "PENDIENTE", fecha: "no es fecha", reportes: 0 },
        { zona: "CUELLO", eva: -3, alarma: "sí", estado: "raro", fecha: null },
      ],
    });
    expect(celda(f, "HOMBRO").dolor).toMatchObject({ eva: 10, nivel: "alto" });
    expect(celda(f, "CODO").dolor).toEqual({ eva: 5, alarma: false, nivel: "medio", estado: "PENDIENTE", fecha: null, reportes: 1 });
    expect(celda(f, "CUELLO").dolor).toMatchObject({ eva: 0, alarma: false, nivel: "bajo", estado: "PENDIENTE" });
  });

  it("la situación de la fila: sin atender manda sobre atendido, y atendido sobre lo declarado", () => {
    const mixta = fila({
      declaradas: ["CUELLO"],
      dolores: [
        { zona: "HOMBRO", eva: 9, alarma: false, estado: "ATENDIDO", fecha: "2026-12-20", reportes: 1 },
        { zona: "RODILLA", eva: 3, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1 },
      ],
    });
    // Manda el sin atender (leve), no el atendido (alto).
    expect(mixta).toMatchObject({ situacion: "pendiente", nivel: "bajo" });
    expect(fila({ dolores: [{ zona: "HOMBRO", eva: 9, alarma: false, estado: "ATENDIDO", fecha: null, reportes: 1 }] })).toMatchObject({
      situacion: "atendido",
      nivel: "alto",
    });
    expect(fila({ dolores: [] })).toMatchObject({ situacion: "declarado", nivel: null });
  });

  it("el resumen sale de la base; «sin datos de salud» es la diferencia, sin motivo", () => {
    const p = leerMatrizSalud(respuesta([cruda()]))!;
    expect(p.resumen).toEqual({ alumnos: 40, conDatosSalud: 35, sinDatosSalud: 5, conAlgo: 1, conDolorActivo: 1, conDolorPendiente: 1 });
    expect(p.alcance).toBe("ORGANIZACION");
    expect(p.siguiente).toBeNull();
    expect(leerMatrizSalud(respuesta([], { alcance: "ASIGNADOS", siguiente: 30 }))).toMatchObject({ alcance: "ASIGNADOS", siguiente: 30, filas: [] });
    expect(leerMatrizSalud(respuesta([], { alcance: "TODO" }))!.alcance).toBeNull();
  });

  it("una respuesta con otra forma es un error de carga (null), no una matriz vacía", () => {
    for (const mala of [null, undefined, [], "x", 3, {}, { filas: [] }, { resumen: {} }, { resumen: [], filas: [] }, { resumen: {}, filas: {} }]) {
      expect(leerMatrizSalud(mala)).toBeNull();
    }
  });

  it("descarta filas sin alumno o sin nada, y no confía en números raros", () => {
    const p = leerMatrizSalud(
      respuesta([cruda(), { nombre: "sin id" }, cruda({ alumno_id: "a2", declaradas: [], dolores: [] }), "basura", null], {
        resumen: { alumnos: "12", con_datos_salud: 99, con_algo: -1, con_dolor_activo: null },
        siguiente: "30",
      }),
    )!;
    expect(p.filas.map((f) => f.alumnoId)).toEqual(["a1"]);
    // con_datos_salud no puede superar al total; negativos y nulos valen 0; un «siguiente» que no es número, no hay más.
    expect(p.resumen).toEqual({ alumnos: 12, conDatosSalud: 12, sinDatosSalud: 0, conAlgo: 0, conDolorActivo: 0, conDolorPendiente: 0 });
    expect(p.siguiente).toBeNull();
    expect(fila({ nombre: "   " }).nombre).toBe("Alumno");
  });

  it("no hay dónde poner texto libre: una clave de más en la respuesta no llega a la fila", () => {
    const f = fila({
      molestias_o_lesiones_previas: "operada de meniscos",
      notas_alumno: "me pincha",
      dolores: [{ zona: "RODILLA", eva: 6, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 1, notas_alumno: "me pincha", sintomas_alarma: ["mareo"] }],
    });
    const texto = JSON.stringify(f);
    expect(texto).not.toMatch(/meniscos|pincha|mareo/);
    expect(Object.keys(f).sort()).toEqual(["alumnoId", "celdas", "cuestionarioAt", "nivel", "nombre", "situacion"]);
    expect(Object.keys(celda(f, "RODILLA").dolor!).sort()).toEqual(["alarma", "estado", "eva", "fecha", "nivel", "reportes"]);
  });
});

describe("páginas y filtro de pendientes", () => {
  const pend = fila({ alumno_id: "p1" });
  const pend2 = fila({ alumno_id: "p2" });
  const atendido = fila({ alumno_id: "t1", dolores: [{ zona: "LUMBAR", eva: 5, alarma: false, estado: "ATENDIDO", fecha: null, reportes: 1 }] });
  const declarado = fila({ alumno_id: "d1", dolores: [] });

  it("sumarFilas agrega la página sin repetir alumnos", () => {
    expect(sumarFilas([pend], [pend2, atendido]).map((f) => f.alumnoId)).toEqual(["p1", "p2", "t1"]);
    expect(sumarFilas([pend, atendido], [atendido, declarado, declarado]).map((f) => f.alumnoId)).toEqual(["p1", "t1", "d1"]);
    expect(sumarFilas([], [])).toEqual([]);
  });

  it("filasPendientes deja solo a quien tiene dolor sin atender", () => {
    expect(filasPendientes([pend, atendido, declarado, pend2]).map((f) => f.alumnoId)).toEqual(["p1", "p2"]);
  });

  it("pendientesCompletas: la base ordena lo sin atender primero, así que alcanza con mirar la última fila", () => {
    expect(pendientesCompletas([pend, pend2], null)).toBe(true); // no hay más páginas
    expect(pendientesCompletas([pend, pend2, atendido], 30)).toBe(true); // ya pasó a los atendidos
    expect(pendientesCompletas([pend, pend2], 30)).toBe(false); // la página termina en un sin atender: puede haber más
    expect(pendientesCompletas([], 30)).toBe(false);
  });
});

describe("conteos", () => {
  const filas = [
    fila({ alumno_id: "a", declaradas: ["RODILLA"], dolores: [] }),
    fila({ alumno_id: "b", declaradas: ["RODILLA", "LUMBAR"], dolores: [] }),
    fila({ alumno_id: "c", declaradas: [], dolores: [{ zona: "LUMBAR", eva: 5, alarma: false, estado: "PENDIENTE", fecha: null, reportes: 1 }] }),
    fila({ alumno_id: "d", declaradas: ["HOMBRO"], dolores: [{ zona: "HOMBRO", eva: 5, alarma: false, estado: "PENDIENTE", fecha: null, reportes: 1 }] }),
  ];

  it("conteoPorZona cuenta alumnos (declarado y dolor en la misma zona es uno)", () => {
    const c = conteoPorZona(filas);
    expect(c).toMatchObject({ RODILLA: 2, LUMBAR: 2, HOMBRO: 1, CUELLO: 0, OTRA: 0 });
    expect(Object.keys(c).sort()).toEqual(ZONAS_CUERPO.map((z) => z.id).sort());
  });

  it("zonaMasRepetida: con empate, la primera de la matriz; sin nadie, null", () => {
    expect(zonaMasRepetida(filas)).toEqual({ zona: "LUMBAR", alumnos: 2 });
    expect(zonaMasRepetida([filas[0]!])).toEqual({ zona: "RODILLA", alumnos: 1 });
    expect(zonaMasRepetida([])).toBeNull();
  });

  it("personas", () => {
    expect([personas(0), personas(1), personas(2)]).toEqual(["0 alumnos", "1 alumno", "2 alumnos"]);
  });
});

describe("textos: el grado nunca va solo por color", () => {
  it("leerCelda escribe entero lo que la marca dibuja", () => {
    const f = fila({
      declaradas: ["RODILLA", "CUELLO"],
      dolores: [
        { zona: "RODILLA", eva: 6, alarma: false, estado: "PENDIENTE", fecha: null, reportes: 1 },
        { zona: "HOMBRO", eva: 8, alarma: false, estado: "ATENDIDO", fecha: null, reportes: 1 },
        { zona: "CODO", eva: 2, alarma: true, estado: "PENDIENTE", fecha: null, reportes: 1 },
      ],
    });
    expect(leerCelda(celda(f, "RODILLA"))).toBe("Declarada en el cuestionario. Dolor moderado sin atender, EVA 6");
    expect(leerCelda(celda(f, "CUELLO"))).toBe("Declarada en el cuestionario");
    expect(leerCelda(celda(f, "HOMBRO"))).toBe("Dolor alto atendido, EVA 8");
    expect(leerCelda(celda(f, "CODO"))).toBe("Dolor alto sin atender, EVA 2 con síntoma de alarma");
    expect(leerCelda(celda(f, "LUMBAR"))).toBe("Nada");
  });

  it("insigniaDeFila: rojo y oro solo para el dolor sin atender; el texto dice el grado", () => {
    const con = (eva: number, estado = "PENDIENTE", alarma = false) =>
      insigniaDeFila(fila({ dolores: [{ zona: "RODILLA", eva, alarma, estado, fecha: null, reportes: 1 }] }));
    expect(con(8)).toEqual({ texto: "Dolor alto sin atender", tono: "danger", alerta: true });
    expect(con(5)).toEqual({ texto: "Dolor moderado sin atender", tono: "warning", alerta: true });
    expect(con(2)).toEqual({ texto: "Dolor leve sin atender", tono: "neutral", alerta: false });
    expect(con(2, "PENDIENTE", true)).toEqual({ texto: "Dolor alto sin atender", tono: "danger", alerta: true });
    expect(con(9, "ATENDIDO")).toEqual({ texto: "Dolor atendido", tono: "neutral", alerta: false });
    expect(insigniaDeFila(fila({ dolores: [] }))).toEqual({ texto: "Solo declarado", tono: "neutral", alerta: false });
  });

  it("detalleCuestionario: zonas y fecha, nunca el texto del alumno; sin zonas no afirma que respondió", () => {
    expect(detalleCuestionario(fila())).toEqual({ zonas: "Rodilla · Tobillo o pie", respondido: "Respondido 12 ago 2026" });
    expect(detalleCuestionario(fila({ cuestionario_at: null }))).toEqual({ zonas: "Rodilla · Tobillo o pie", respondido: null });
    expect(detalleCuestionario(fila({ declaradas: [], cuestionario_at: null }))).toEqual({ zonas: "Sin zonas declaradas", respondido: null });
    expect(detalleCuestionario(fila({ declaradas: [], declarado_sin_zona: true }))).toMatchObject({ zonas: "Otra" });
  });

  it("detalleDolor: una línea por zona, lo sin atender primero, con la fecha relativa al momento de la lectura", () => {
    const f = fila({
      dolores: [
        { zona: "HOMBRO", eva: 9, alarma: false, estado: "ATENDIDO", fecha: "2026-12-20", reportes: 1 },
        { zona: "RODILLA", eva: 6, alarma: false, estado: "PENDIENTE", fecha: "2026-12-28", reportes: 2 },
        { zona: "OTRO", eva: 2, alarma: true, estado: "PENDIENTE", fecha: "2026-12-29", reportes: 1 },
      ],
    });
    expect(detalleDolor(f, AHORA).map((l) => `${l.nombre}: ${l.texto}`)).toEqual([
      "Otra: Dolor alto sin atender · EVA 2 con síntoma de alarma · último reporte hoy",
      "Rodilla: Dolor moderado sin atender · EVA 6 · 2 reportes · último reporte ayer",
      "Hombro: Dolor alto atendido · EVA 9 · último reporte hace 9 días",
    ]);
    expect(detalleDolor(fila({ dolores: [] }), AHORA)).toEqual([]);
    // Sin fecha no inventa una.
    expect(detalleDolor(fila({ dolores: [{ zona: "CODO", eva: 1, alarma: false, estado: "PENDIENTE", fecha: null, reportes: 1 }] }), AHORA)[0]!.texto).toBe(
      "Dolor leve sin atender · EVA 1",
    );
  });

  it("anuncioDeFila: una oración para el único anuncio, sin texto libre", () => {
    expect(anuncioDeFila(fila())).toBe("Alumno Uno: dolor moderado sin atender. Rodilla · Tobillo o pie.");
    expect(anuncioDeFila(fila({ dolores: [] }))).toBe("Alumno Uno: solo declarado. Rodilla · Tobillo o pie.");
  });
});

describe("rutina de la fila elegida", () => {
  const rutinaCruda = {
    con_datos_salud: true,
    con_rutina: true,
    ejercicios: [
      { plan: "Fuerza", dia: "Día 1", dia_orden: 1, ejercicio: "Press de banca", cuidar: ["Hombro", "Codo"] },
      { plan: "Fuerza", dia: "Día 2", dia_orden: 2, ejercicio: "Sentadilla trasera", cuidar: ["Rodilla", "Espalda baja"] },
      { plan: "Fuerza", dia: "Día 2", dia_orden: 2, ejercicio: "Prensa", cuidar: ["Rodilla"] },
      { plan: "Fuerza", dia: "Día 2", dia_orden: 2, ejercicio: "Curl femoral", cuidar: ["Isquiosurales"] },
      { plan: "Fuerza", dia: "Día 3", dia_orden: 3, ejercicio: "Elevación de talones", cuidar: ["Tobillo", "Tendón de Aquiles"] },
    ],
  };

  it("leerRutinaSalud lleva `cuidar_molestia` a las zonas de la matriz y descarta lo que no tiene columna", () => {
    const r = leerRutinaSalud(rutinaCruda)!;
    expect(r).toMatchObject({ conDatosSalud: true, conRutina: true });
    expect(r.ejercicios.map((e) => [e.ejercicio, e.zonas])).toEqual([
      ["Press de banca", ["HOMBRO", "CODO"]],
      ["Sentadilla trasera", ["LUMBAR", "RODILLA"]],
      ["Prensa", ["RODILLA"]],
      ["Elevación de talones", ["TOBILLO_PIE"]],
    ]);
    expect(leerRutinaSalud({ con_datos_salud: false, con_rutina: false, ejercicios: [] })).toEqual({ conDatosSalud: false, conRutina: false, ejercicios: [] });
    for (const mala of [null, [], {}, { ejercicios: "x" }]) expect(leerRutinaSalud(mala)).toBeNull();
  });

  it("cruzarRutina: solo los ejercicios que tocan las zonas de la fila, agrupados por día", () => {
    const r = leerRutinaSalud(rutinaCruda)!;
    // La fila tiene rodilla (declarada y con dolor) y tobillo o pie (declarada).
    expect(cruzarRutina(fila(), r).map((d) => d.texto)).toEqual(["Día 2: Sentadilla trasera y Prensa", "Día 3: Elevación de talones"]);
    // Solo hombro.
    const hombro = fila({ declaradas: ["HOMBRO"], dolores: [] });
    expect(cruzarRutina(hombro, r).map((d) => d.texto)).toEqual(["Día 1: Press de banca"]);
    // «Otra» y «Espalda alta» no tienen par en el catálogo: ningún ejercicio.
    expect(cruzarRutina(fila({ declaradas: ["OTRA", "ESPALDA_ALTA"], dolores: [] }), r)).toEqual([]);
  });

  it("con más de una rutina activa, cada día dice de cuál es", () => {
    const r = leerRutinaSalud({
      con_datos_salud: true,
      con_rutina: true,
      ejercicios: [
        { plan: "Fuerza", dia: "Día 1", dia_orden: 1, ejercicio: "Sentadilla", cuidar: ["Rodilla"] },
        { plan: "Movilidad", dia: "Día 1", dia_orden: 1, ejercicio: "Estocada", cuidar: ["Rodilla"] },
        { plan: "Movilidad", dia: "Día 1", dia_orden: 1, ejercicio: "Estocada", cuidar: ["Rodilla"] },
      ],
    })!;
    expect(cruzarRutina(fila(), r).map((d) => d.texto)).toEqual(["Fuerza · Día 1: Sentadilla", "Movilidad · Día 1: Estocada"]);
  });
});
