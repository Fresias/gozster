import { describe, expect, it } from "vitest";
import {
  MAX_SESIONES_POR_EJERCICIO,
  MINI_ALTO,
  MINI_ANCHO,
  cargasDesdeHistorial,
  lecturaDePunto,
  lecturaMini,
  minisDelDia,
  ordenarMinis,
  progresoPorEjercicio,
  puntoMasCercano,
  rangoCompartido,
  resumenDelDia,
  serieDeCargas,
  textoCambio,
  trazoMini,
  valorConUnidad,
  type CargasEjercicio,
  type EjercicioDelDia,
  type SesionCargas,
} from "@/lib/cargas-por-ejercicio";
import { calcularProgresion } from "@/lib/progresion";
import type { HistoricalLoadEntry } from "@/types/historial";

// Ficha · «Ejercicios por día»: la función pura que va de las sesiones de un ejercicio a sus puntos, su
// cambio, su orden y su trazo. Fechas fijas: nada lee el reloj.

const dia = (n: number) => new Date(Date.UTC(2026, 10, 2 + n, 15)).toISOString(); // 2 nov 2026 + n días
const sesion = (n: number, peso: number | null, reps: number, id = `s${n}`): SesionCargas => ({
  sesion_id: id,
  fecha: dia(n),
  marcas: peso === null ? [] : [{ peso_kg: peso, reps }],
  tope: reps,
});
/** Una sesión por semana, con el mismo número de repeticiones. */
const semanales = (pesos: (number | null)[], reps = 5): SesionCargas[] => pesos.map((p, i) => sesion(i * 7, p, reps));
const ejercicio = (id: string, sesiones: SesionCargas[], nombre = id): CargasEjercicio => ({
  ejercicio_id: id,
  nombre,
  bloque_num: null,
  tipo_registro: null,
  sesiones,
});
const delDia = (id: string, extra: Partial<EjercicioDelDia> = {}): EjercicioDelDia => ({
  ejercicioId: id,
  nombre: id,
  porTiempo: false,
  sinKilos: false,
  ...extra,
});

describe("serieDeCargas · de las sesiones a los puntos", () => {
  it("sin sesiones: ningún punto, nada que comparar", () => {
    for (const vacio of [undefined, null, []]) {
      expect(serieDeCargas(vacio)).toEqual({ unidad: "reps", puntos: [], diferencia: null, cambioRelativo: null });
    }
  });

  it("una sesión: un punto y ningún cambio", () => {
    const s = serieDeCargas([sesion(0, 80, 5)]);
    expect(s.unidad).toBe("kg");
    expect(s.puntos).toEqual([{ sesionId: "s0", fecha: dia(0), valor: 80, reps: 5 }]);
    expect(s.diferencia).toBeNull();
    expect(s.cambioRelativo).toBeNull();
  });

  it("de 2 a 7 sesiones: un punto por sesión y el cambio de la última sobre la primera", () => {
    for (const n of [2, 3, 7]) {
      const s = serieDeCargas(semanales(Array.from({ length: n }, (_, i) => 80 + i * 2.5)));
      expect(s.puntos).toHaveLength(n);
      expect(s.diferencia).toBe((n - 1) * 2.5);
      expect(s.cambioRelativo).toBeCloseTo(((n - 1) * 2.5) / 80, 10);
    }
  });

  it("8 sesiones: las 8; con más, quedan las 8 más nuevas", () => {
    const ocho = serieDeCargas(semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5]));
    expect(ocho.puntos.map((p) => p.valor)).toEqual([80, 82.5, 85, 85, 87.5, 90, 90, 92.5]);
    expect(ocho.diferencia).toBe(12.5);

    const diez = serieDeCargas(semanales([60, 70, 80, 82.5, 85, 85, 87.5, 90, 90, 92.5]));
    expect(diez.puntos).toHaveLength(MAX_SESIONES_POR_EJERCICIO);
    expect(diez.puntos[0]!.valor).toBe(80);
  });

  it("llegan desordenadas: quedan de la más vieja a la más nueva", () => {
    const s = serieDeCargas([sesion(14, 90, 5), sesion(0, 80, 5), sesion(7, 85, 5)]);
    expect(s.puntos.map((p) => p.sesionId)).toEqual(["s0", "s7", "s14"]);
  });

  it("la mejor carga de la sesión es la marca más pesada; a igual peso, la de más repeticiones", () => {
    const s = serieDeCargas([
      { sesion_id: "a", fecha: dia(0), marcas: [{ peso_kg: 79, reps: 8 }, { peso_kg: 99, reps: 4 }, { peso_kg: 99, reps: 5 }], tope: 8 },
    ]);
    expect(s.puntos[0]).toMatchObject({ valor: 99, reps: 5 });
  });

  it("sesiones salteadas: cada ejercicio conserva sus propias fechas", () => {
    const banca = serieDeCargas([sesion(0, 80, 5), sesion(7, 82.5, 5), sesion(21, 85, 5)]);
    const remo = serieDeCargas([sesion(3, 60, 8), sesion(30, 62.5, 8)]);
    expect(banca.puntos.map((p) => p.fecha)).toEqual([dia(0), dia(7), dia(21)]);
    expect(remo.puntos.map((p) => p.fecha)).toEqual([dia(3), dia(30)]);
  });

  describe("sin kilos", () => {
    it("peso corporal (ninguna sesión con kilos): se lee en repeticiones y no se divide por cero", () => {
      const s = serieDeCargas([sesion(0, null, 7), sesion(7, null, 9), sesion(14, null, 9)]);
      expect(s.unidad).toBe("reps");
      expect(s.puntos.map((p) => p.valor)).toEqual([7, 9, 9]);
      expect(s.diferencia).toBe(2);
      expect(Number.isFinite(s.cambioRelativo)).toBe(true);
    });

    it("por tiempo: se lee en segundos aunque la línea haya registrado kilos alguna vez", () => {
      const s = serieDeCargas([sesion(0, null, 45), sesion(7, 10, 60)], { porTiempo: true });
      expect(s.unidad).toBe("s");
      expect(s.puntos.map((p) => p.valor)).toEqual([45, 60]);
      expect(s.diferencia).toBe(15);
    });

    it("catálogo sin kilos: repeticiones", () => {
      expect(serieDeCargas([sesion(0, null, 12)], { sinKilos: true }).unidad).toBe("reps");
    });

    it("un tope en cero o que no es un número no es un punto (nunca queda una primera sesión en 0)", () => {
      const s = serieDeCargas([
        { sesion_id: "a", fecha: dia(0), marcas: [], tope: 0 },
        { sesion_id: "b", fecha: dia(7), marcas: [], tope: Number.NaN },
        { sesion_id: "c", fecha: dia(14), marcas: [], tope: 30 },
      ]);
      expect(s.puntos.map((p) => p.sesionId)).toEqual(["c"]);
      expect(s.cambioRelativo).toBeNull();
    });

    it("con kilos, la sesión que se hizo sin carga no es un punto: no se compara 0 kg con 5 kg", () => {
      const s = serieDeCargas([sesion(0, null, 7), sesion(7, 5, 6), sesion(14, 7.5, 6)]);
      expect(s.unidad).toBe("kg");
      expect(s.puntos.map((p) => p.valor)).toEqual([5, 7.5]);
      expect(s.cambioRelativo).toBeCloseTo(0.5, 10);
    });

    it("una marca con peso 0 o en texto que no es número se ignora", () => {
      const s = serieDeCargas([
        { sesion_id: "a", fecha: dia(0), marcas: [{ peso_kg: 0, reps: 10 }, { peso_kg: "x" as unknown as number, reps: 3 }], tope: 10 },
      ]);
      expect(s).toMatchObject({ unidad: "reps", puntos: [{ valor: 10 }] });
    });
  });
});

describe("progresoPorEjercicio · la regla que ya existe (60 días, 2,5 %)", () => {
  const sube = ejercicio("banca", semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5]));
  const baja = ejercicio("militar", semanales([45, 45, 45, 42.5, 42.5, 40, 40, 40]));
  const quieto = ejercicio("fondos", semanales([20, 20, 20, 20, 20, 20, 20, 20.25]));

  it("sube, baja y se mantiene con el umbral de 2,5 %", () => {
    const r = progresoPorEjercicio([sube, baja, quieto]);
    expect(r.get("banca")).toEqual({ tendencia: "sube", cambioPct: 8.82 });
    expect(r.get("militar")).toEqual({ tendencia: "baja", cambioPct: -11.11 });
    expect(r.get("fondos")!.tendencia).toBe("mantiene");
    expect(Math.abs(r.get("fondos")!.cambioPct)).toBeLessThanOrEqual(2.5);
  });

  it("es la misma cuenta que hace «Cargas y 1RM»: calcularProgresion sobre esas series, sin opciones", () => {
    const planas = sube.sesiones.flatMap((s) =>
      s.marcas.map((m) => ({ fecha: s.fecha, ejercicioNombre: "Banca", peso_kg: m.peso_kg, reps_hechas: m.reps })),
    );
    const directo = calcularProgresion(planas, 60).ejercicios[0]!;
    expect(progresoPorEjercicio([sube]).get("banca")).toEqual({ tendencia: directo.tendencia, cambioPct: directo.cambioPct });
  });

  it("no es el 10 % sobre 8 sesiones del prototipo: 5 % de mejora ya es progreso", () => {
    const r = progresoPorEjercicio([ejercicio("remo", semanales([100, 100, 100, 100, 100, 100, 105, 105]))]);
    expect(r.get("remo")).toEqual({ tendencia: "sube", cambioPct: 5 });
  });

  it("datos de una sola semana, una sola sesión o ninguna: sin veredicto", () => {
    const r = progresoPorEjercicio([
      ejercicio("semana", [sesion(0, 80, 5), sesion(2, 85, 5), sesion(4, 90, 5)]),
      ejercicio("una", [sesion(0, 80, 5)]),
      ejercicio("nada", []),
      sube,
    ]);
    expect([...r.keys()]).toEqual(["banca"]);
    expect(progresoPorEjercicio([]).size).toBe(0);
    expect(progresoPorEjercicio(null).size).toBe(0);
  });

  it("la ventana termina en la última sesión del alumno: un ejercicio que se dejó hace meses no tiene veredicto", () => {
    const viejo = ejercicio("viejo", [sesion(-200, 50, 5), sesion(-180, 60, 5)]);
    expect(progresoPorEjercicio([viejo]).get("viejo")).toMatchObject({ tendencia: "sube" });
    expect(progresoPorEjercicio([viejo, sube]).has("viejo")).toBe(false);
  });

  it("dos ejercicios con el mismo nombre no se mezclan: se agrupa por id", () => {
    const r = progresoPorEjercicio([
      ejercicio("id-1", semanales([80, 80, 80, 90, 90, 90]), "Press"),
      ejercicio("id-2", semanales([50, 50, 50, 40, 40, 40]), "Press"),
    ]);
    expect(r.get("id-1")!.tendencia).toBe("sube");
    expect(r.get("id-2")!.tendencia).toBe("baja");
  });

  it("sin kilos no entra en la regla", () => {
    const plancha = ejercicio("plancha", semanales([null, null, null, null], 45));
    expect(progresoPorEjercicio([plancha]).size).toBe(0);
  });
});

describe("minisDelDia · los ejercicios del día con su serie y su veredicto", () => {
  const cargas = {
    ejercicios: [
      ejercicio("banca", semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5])),
      ejercicio("plancha", semanales([null, null, null], 45).map((s, i) => ({ ...s, tope: 45 + i * 5 }))),
      ejercicio("una", [sesion(0, 30, 10)]),
    ],
    destacados: ["plancha", "no-esta-en-el-dia"],
  };

  it("en el orden de la rutina, sin repetir un ejercicio, con destacado y lugar", () => {
    const minis = minisDelDia([delDia("plancha", { porTiempo: true }), delDia("banca"), delDia("plancha"), delDia("remo"), delDia("una")], cargas);
    expect(minis.map((m) => [m.ejercicioId, m.lugar, m.destacado])).toEqual([
      ["plancha", 0, true],
      ["banca", 1, false],
      ["remo", 2, false],
      ["una", 3, false],
    ]);
  });

  it("con kilos y datos suficientes lleva veredicto; por tiempo, sin sesiones o con una sola, no", () => {
    const [plancha, banca, remo, una] = minisDelDia(
      [delDia("plancha", { porTiempo: true }), delDia("banca"), delDia("remo"), delDia("una")],
      cargas,
    );
    expect(banca).toMatchObject({ unidad: "kg", tendencia: "sube", cambioPct: 8.82, diferencia: 12.5 });
    expect(plancha).toMatchObject({ unidad: "s", tendencia: null, cambioPct: null, diferencia: 10 });
    expect(remo).toMatchObject({ puntos: [], tendencia: null, diferencia: null });
    expect(una).toMatchObject({ unidad: "kg", tendencia: null, diferencia: null });
    expect(una!.puntos).toHaveLength(1);
  });

  it("sin bloque (todavía no llegó o el alumno no tiene sesiones): todos sin puntos", () => {
    for (const nada of [null, undefined, { ejercicios: [], destacados: [] }]) {
      expect(minisDelDia([delDia("banca"), delDia("remo")], nada).every((m) => m.puntos.length === 0 && m.tendencia === null)).toBe(true);
    }
    expect(minisDelDia([], cargas)).toEqual([]);
  });
});

describe("ordenarMinis", () => {
  const cargas = {
    ejercicios: [
      ejercicio("banca", semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5])), // +8,82 %
      ejercicio("militar", semanales([45, 45, 45, 42.5, 42.5, 40, 40, 40])), // −11,11 %
      ejercicio("fondos", semanales([20, 20, 20, 20, 20, 20, 20, 20.25])), // se mantiene
      ejercicio("plancha", semanales([null, null], 60).map((s, i) => ({ ...s, tope: 60 + i * 60 }))), // 60 → 120 s
      ejercicio("dominada", semanales([null, null], 8).map((s, i) => ({ ...s, tope: 8 + i }))), // 8 → 9 reps
      ejercicio("curl", [sesion(0, 12, 10), sesion(2, 14, 10)]), // una sola semana: sin veredicto
      ejercicio("una", [sesion(0, 200, 5)]),
    ],
    destacados: [],
  };
  const minis = minisDelDia(
    [delDia("fondos"), delDia("plancha", { porTiempo: true }), delDia("banca"), delDia("sin-datos"), delDia("dominada"), delDia("militar"), delDia("curl"), delDia("una")],
    cargas,
  );
  const ids = (orden: Parameters<typeof ordenarMinis>[1]) => ordenarMinis(minis, orden).map((m) => m.ejercicioId);

  it("«Más cambió»: con veredicto por porcentaje sin signo, después los que solo tienen primera y última, al final los de una sesión o ninguna", () => {
    expect(ids("cambio")).toEqual(["militar", "banca", "fondos", "plancha", "curl", "dominada", "sin-datos", "una"]);
  });

  it("«A–Z»: alfabético", () => {
    expect(ids("nombre")).toEqual(["banca", "curl", "dominada", "fondos", "militar", "plancha", "sin-datos", "una"]);
  });

  it("«Más carga»: no mezcla kilos, repeticiones y segundos (los 120 s de la plancha no le ganan a nadie con kilos)", () => {
    expect(ids("carga")).toEqual(["una", "banca", "militar", "fondos", "curl", "dominada", "plancha", "sin-datos"]);
  });

  it("no cambia la lista que recibe y, a igualdad, deja el orden de la rutina", () => {
    const antes = minis.map((m) => m.ejercicioId);
    ordenarMinis(minis, "carga");
    expect(minis.map((m) => m.ejercicioId)).toEqual(antes);
    const iguales = minisDelDia([delDia("b"), delDia("a")], null);
    expect(ordenarMinis(iguales, "cambio").map((m) => m.ejercicioId)).toEqual(["b", "a"]);
    expect(ordenarMinis(iguales, "carga").map((m) => m.ejercicioId)).toEqual(["b", "a"]);
  });
});

describe("trazoMini · dónde va cada punto", () => {
  const puntos = (valores: number[]) => serieDeCargas(semanales(valores)).puntos;

  it("sin puntos no hay trazo", () => {
    expect(trazoMini([])).toBeNull();
  });

  it("un punto: sin línea, a la derecha y a media altura", () => {
    const t = trazoMini(puntos([80]))!;
    expect(t.linea).toBe("");
    expect(t.area).toBe("");
    expect(t.puntos).toEqual([{ x: MINI_ANCHO - 6, y: MINI_ALTO / 2 }]);
  });

  it("de 2 a 8 puntos: repartidos en todo el ancho, de izquierda a derecha, dentro del lienzo", () => {
    for (const n of [2, 3, 7, 8]) {
      const t = trazoMini(puntos(Array.from({ length: n }, (_, i) => 80 + i)))!;
      expect(t.puntos).toHaveLength(n);
      expect(t.puntos[0]!.x).toBe(6);
      expect(t.puntos[n - 1]!.x).toBe(MINI_ANCHO - 6);
      const xs = t.puntos.map((p) => p.x);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
      expect(t.puntos.every((p) => p.y >= 0 && p.y <= MINI_ALTO)).toBe(true);
      expect(t.linea.startsWith("M6 ")).toBe(true);
      expect(t.area.endsWith("Z")).toBe(true);
    }
  });

  it("la más alta arriba y la más baja abajo; todo igual, una línea a media altura", () => {
    const t = trazoMini(puntos([80, 90, 70]))!;
    expect(t.puntos[1]!.y).toBeLessThan(t.puntos[0]!.y);
    expect(t.puntos[2]!.y).toBeGreaterThan(t.puntos[0]!.y);
    expect(t.base).toBe(t.puntos[0]!.y);
    const plano = trazoMini(puntos([80, 80, 80]))!;
    expect(new Set(plano.puntos.map((p) => p.y))).toEqual(new Set([MINI_ALTO / 2]));
  });

  it("misma escala: el que más cambió queda más empinado; escala propia: cada uno usa todo el alto", () => {
    const mucho = puntos([100, 150]);
    const poco = puntos([100, 105]);
    const rango = rangoCompartido([{ puntos: mucho }, { puntos: poco }]);
    expect(rango).toEqual([0, 0.5]);
    const alto = (t: NonNullable<ReturnType<typeof trazoMini>>) => t.puntos[0]!.y - t.puntos[1]!.y;
    expect(alto(trazoMini(mucho, rango)!)).toBeGreaterThan(alto(trazoMini(poco, rango)!) * 5);
    expect(alto(trazoMini(poco)!)).toBe(alto(trazoMini(mucho)!));
  });

  it("el rango compartido incluye el cero aunque todos suban o todos bajen, y no falla sin datos", () => {
    const baja = rangoCompartido([{ puntos: puntos([100, 90]) }]);
    expect(baja[0]).toBeCloseTo(-0.1, 10);
    expect(baja[1]).toBe(0);
    expect(rangoCompartido([])).toEqual([0, 0]);
    expect(rangoCompartido([{ puntos: [] }])).toEqual([0, 0]);
  });

  it("ningún número del trazo es NaN ni infinito, con los datos que sean", () => {
    const casos = [puntos([80]), puntos([80, 80]), puntos([0.5, 400]), serieDeCargas(semanales([null, null], 45)).puntos];
    for (const p of casos) {
      for (const rango of [undefined, rangoCompartido([{ puntos: p }]), [0, 0] as const]) {
        const t = trazoMini(p, rango)!;
        expect(`${t.linea} ${t.area} ${t.base} ${JSON.stringify(t.puntos)}`).not.toMatch(/NaN|Infinity|null/);
      }
    }
  });

  it("puntoMasCercano: de la posición del dedo o del puntero al punto", () => {
    expect(puntoMasCercano(0, 8)).toBe(0);
    expect(puntoMasCercano(1, 8)).toBe(7);
    expect(puntoMasCercano(0.5, 3)).toBe(1);
    expect(puntoMasCercano(-3, 8)).toBe(0);
    expect(puntoMasCercano(7, 8)).toBe(7);
    expect(puntoMasCercano(0.9, 1)).toBe(0);
    expect(puntoMasCercano(Number.NaN, 5)).toBe(0);
  });
});

describe("textos: números y fechas con el formato de Studio", () => {
  const cargas = {
    ejercicios: [
      ejercicio("banca", semanales([80, 82.5, 85, 85, 87.5, 90, 90, 92.5])),
      ejercicio("militar", semanales([45, 45, 45, 42.5, 42.5, 40, 40, 40])),
      ejercicio("fondos", semanales([20, 20, 20, 20, 20, 20, 20, 20])),
      ejercicio("curl", [sesion(0, 12, 10), sesion(2, 14.5, 10)]),
      ejercicio("igual", [sesion(0, 12, 10), sesion(2, 12, 10)]),
      ejercicio("plancha", semanales([null, null], 45).map((s, i) => ({ ...s, tope: 45 + i * 15 }))),
      ejercicio("una", [sesion(0, 1250, 1)]),
    ],
    destacados: [],
  };
  const [banca, militar, fondos, curl, igual, plancha, una, nada] = minisDelDia(
    [delDia("banca", { nombre: "Press de banca" }), delDia("militar"), delDia("fondos"), delDia("curl"), delDia("igual"), delDia("plancha", { porTiempo: true, nombre: "Plancha" }), delDia("una"), delDia("nada", { nombre: "Remo" })],
    cargas,
  ) as [any, any, any, any, any, any, any, any];

  it("valorConUnidad y lecturaDePunto", () => {
    expect(valorConUnidad(92.5, "kg")).toBe("92,5 kg");
    expect(valorConUnidad(1250, "kg")).toBe("1.250 kg");
    expect(valorConUnidad(45, "s")).toBe("45 s");
    expect(valorConUnidad(12, "reps")).toBe("12 reps");
    expect(valorConUnidad(1, "reps")).toBe("1 rep");
    expect(lecturaDePunto(banca.puntos.at(-1), "kg")).toBe("92,5 kg × 5");
    expect(lecturaDePunto(plancha.puntos.at(-1), "s")).toBe("60 s");
  });

  it("textoCambio: el porcentaje de la regla con su signo; sin veredicto, la diferencia en su unidad; con una o ninguna, cuántas", () => {
    expect(textoCambio(banca)).toBe("+8,8 %");
    expect(textoCambio(militar)).toBe("\u221211,1 %");
    expect(textoCambio(fondos)).toBe("0 %");
    expect(textoCambio(curl)).toBe("+2,5 kg");
    expect(textoCambio(igual)).toBe("Sin cambio");
    expect(textoCambio(plancha)).toBe("+15 s");
    expect(textoCambio(una)).toBe("1 sesión");
    expect(textoCambio(nada)).toBe("Sin sesiones");
  });

  it("lecturaMini: el gráfico entero dicho con palabras", () => {
    expect(lecturaMini(banca)).toBe(
      "Press de banca: de 80 kg a 92,5 kg en 8 sesiones, del 2 nov al 21 dic. Sube: +8,8 % según la regla de progreso.",
    );
    expect(lecturaMini(militar)).toContain("Baja: \u221211,1 %");
    expect(lecturaMini(fondos)).toContain("Se mantiene: 0 %");
    expect(lecturaMini(plancha)).toBe("Plancha: de 45 s a 60 s en 2 sesiones, del 2 nov al 9 nov. Diferencia: +15 s.");
    expect(lecturaMini(igual)).toContain("Sin cambio.");
    expect(lecturaMini(una)).toBe("una: 1.250 kg × 1 el 2 nov, en su única sesión.");
    expect(lecturaMini(nada)).toBe("Remo: sin sesiones registradas.");
  });

  it("resumenDelDia: cuántos progresan y quiénes, con nombres", () => {
    const todo = [banca, militar, fondos, curl, igual, plancha, una, nada];
    expect(resumenDelDia(todo)).toEqual({ conVeredicto: 3, enProgresion: 1, frase: "Press de banca sube; militar baja." });
    const dosSuben = minisDelDia([delDia("a", { nombre: "Remo" }), delDia("b", { nombre: "Press" }), delDia("c", { nombre: "Curl" })], {
      ejercicios: [
        ejercicio("a", semanales([100, 100, 100, 100, 105, 105])),
        ejercicio("b", semanales([100, 100, 100, 100, 120, 120])),
        ejercicio("c", semanales([100, 100, 100, 100, 110, 110])),
      ],
      destacados: [],
    });
    expect(resumenDelDia(dosSuben).frase).toBe("Press, Curl y Remo suben.");
    expect(resumenDelDia([fondos])).toEqual({ conVeredicto: 1, enProgresion: 0, frase: "Ninguno cambió más de 2,5 % en los últimos 60 días." });
    expect(resumenDelDia([curl, una, nada])).toEqual({
      conVeredicto: 0,
      enProgresion: 0,
      frase: "Todavía no hay sesiones en más de una semana para decir si sube o baja.",
    });
    expect(resumenDelDia([nada])).toEqual({ conVeredicto: 0, enProgresion: 0, frase: "" });
    expect(resumenDelDia([])).toEqual({ conVeredicto: 0, enProgresion: 0, frase: "" });
  });
});

describe("cargasDesdeHistorial · el mismo bloque sin base en vivo", () => {
  const entrada = (id: string, n: number, series: Record<string, unknown>[]): HistoricalLoadEntry =>
    ({ sesion: { id, fecha: dia(n) }, series }) as unknown as HistoricalLoadEntry;
  const serie = (ejercicio_id: string, peso_kg: number, reps_hechas: number, extra: Record<string, unknown> = {}) => ({
    ejercicio_id,
    ejercicioNombre: `Nombre ${ejercicio_id}`,
    peso_kg,
    reps_hechas,
    completada: true,
    set_type: "NORMAL",
    ...extra,
  });

  it("agrega como el servidor: mejor peso por repeticiones entre las series efectivas, tope y fechas propias", () => {
    const historial = [
      entrada("s2", 7, [serie("banca", 85, 5), serie("plancha", 0, 60)]),
      entrada("s1", 0, [
        serie("banca", 200, 5, { set_type: "WARMUP" }),
        serie("banca", 80, 5),
        serie("banca", 75, 5),
        serie("banca", 80, 4),
        serie("banca", 60, 8),
        serie("banca", 300, 1, { completada: false }),
        serie("banca", 250, 0),
        serie("otro", 40, 10),
      ]),
    ];
    const r = cargasDesdeHistorial(historial, ["banca", "plancha"]);
    expect(r.map((e) => e.ejercicio_id)).toEqual(["banca", "plancha"]);
    expect(r[0]).toMatchObject({ nombre: "Nombre banca", bloque_num: null, tipo_registro: null });
    expect(r[0]!.sesiones).toEqual([
      { sesion_id: "s1", fecha: dia(0), marcas: [{ peso_kg: 80, reps: 5 }, { peso_kg: 80, reps: 4 }, { peso_kg: 60, reps: 8 }], tope: 8 },
      { sesion_id: "s2", fecha: dia(7), marcas: [{ peso_kg: 85, reps: 5 }], tope: 5 },
    ]);
    expect(r[1]!.sesiones).toEqual([{ sesion_id: "s2", fecha: dia(7), marcas: [], tope: 60 }]);
  });

  it("quedan las últimas 8 sesiones de cada ejercicio, y sin historial no hay nada", () => {
    const historial = Array.from({ length: 11 }, (_, i) => entrada(`s${i}`, i, [serie("banca", 50 + i, 5)]));
    const [banca] = cargasDesdeHistorial(historial, ["banca"]);
    expect(banca!.sesiones).toHaveLength(8);
    expect(banca!.sesiones[0]!.sesion_id).toBe("s3");
    expect(cargasDesdeHistorial(undefined, ["banca"])).toEqual([]);
    expect(cargasDesdeHistorial(historial, [])).toEqual([]);
  });
});
