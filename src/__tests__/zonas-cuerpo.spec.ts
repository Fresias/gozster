import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { JOINT_ZONES } from "@/components/athlete/pain-report-modal";
import { MOLESTIAS_EXCLUSION_V12, normalizarZonaMolestia } from "@/lib/catalogo-ejercicios-v12";
import { ZONAS_LESION } from "@/lib/cuestionario-inicial";
import {
  ZONAS_CUERPO,
  ZONAS_DOLOR,
  ZONA_OTRA,
  enumerar,
  listarZonas,
  zonaCuerpo,
  zonaDesdeCuestionario,
  zonaDesdeDolor,
  zonasQueCuida,
} from "@/lib/zonas-cuerpo";

/**
 * Tabla única de equivalencias de zonas del cuerpo. El spec la ata a los tres catálogos de verdad (el
 * cuestionario, el reporte de dolor y el catálogo de ejercicios) y a los CHECK de la base: si alguno cambia,
 * falla hasta que la tabla se ponga al día.
 */
const migracion = (archivo: string) => fs.readFileSync(path.resolve(process.cwd(), "supabase/migrations", archivo), "utf8");
const lista = (sql: string) => [...sql.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]!);

describe("zonas-cuerpo · una sola tabla para los tres catálogos", () => {
  it("la matriz tiene las 10 zonas del cuestionario, una vez cada una, con «Otra» al final", () => {
    expect(ZONAS_CUERPO.map((z) => z.id).sort()).toEqual(ZONAS_LESION.map((z) => z.id).sort());
    expect(new Set(ZONAS_CUERPO.map((z) => z.id)).size).toBe(ZONAS_CUERPO.length);
    expect(ZONAS_CUERPO).toHaveLength(10);
    expect(ZONAS_CUERPO.at(-1)!.id).toBe("OTRA");
    expect(ZONA_OTRA).toBe("OTRA");
    // De la cabeza a los pies, como el prototipo, más «Otra» (el prototipo fijaba 9 y la dejaba afuera).
    expect(ZONAS_CUERPO.map((z) => z.corto)).toEqual([
      "Cuello", "Hombro", "Codo", "Muñeca", "Espalda alta", "Lumbar", "Cadera", "Rodilla", "Tobillo", "Otra",
    ]);
  });

  it("el nombre completo es el del cuestionario y el rótulo corto no inventa otra zona", () => {
    for (const z of ZONAS_CUERPO) {
      expect(z.nombre).toBe(ZONAS_LESION.find((l) => l.id === z.id)!.label);
      expect(z.nombre.toLowerCase()).toContain(z.corto.toLowerCase());
    }
    expect(zonaCuerpo("MUNECA_MANO")).toMatchObject({ nombre: "Muñeca o mano", corto: "Muñeca" });
    expect(zonaCuerpo("TOBILLO_PIE")).toMatchObject({ nombre: "Tobillo o pie", corto: "Tobillo" });
    expect(zonaCuerpo("LUMBAR")).toMatchObject({ nombre: "Zona lumbar", corto: "Lumbar" });
  });

  it("las 8 zonas del dolor están todas, una vez cada una, y son las de la app del alumno", () => {
    const conDolor = ZONAS_CUERPO.flatMap((z) => (z.dolor ? [z.dolor] : []));
    expect([...conDolor].sort()).toEqual([...ZONAS_DOLOR].sort());
    expect(new Set(conDolor).size).toBe(conDolor.length);
    expect([...ZONAS_DOLOR].sort()).toEqual(JOINT_ZONES.map((z) => z.id).sort());
    // Las dos que el dolor no tiene.
    expect(ZONAS_CUERPO.filter((z) => z.dolor === null).map((z) => z.id)).toEqual(["MUNECA_MANO", "ESPALDA_ALTA"]);
  });

  it("coincide con los CHECK de la base (no cambia lo que se guarda)", () => {
    const dolor = migracion("20261017100000_alertas_historial_dolor_quick_swap.sql");
    const checkDolor = /zona_articular TEXT NOT NULL CHECK \(zona_articular IN \(([^)]+)\)\)/.exec(dolor)![1]!;
    expect(lista(checkDolor).sort()).toEqual([...ZONAS_DOLOR].sort());

    const cuestionario = migracion("20261221120000_cuestionario_inicial_obligatorio.sql");
    const checkZonas = /CHECK \(zonas_lesion <@ ARRAY\[([^\]]+)\]/.exec(cuestionario)![1]!;
    expect(lista(checkZonas).sort()).toEqual(ZONAS_CUERPO.map((z) => z.id).sort());
  });
});

describe("zonas-cuerpo · de cada catálogo a la columna", () => {
  it("cuestionario: cada clave va a su columna; lo desconocido, a «Otra»", () => {
    for (const z of ZONAS_LESION) expect(zonaDesdeCuestionario(z.id)).toBe(z.id);
    expect(zonaDesdeCuestionario(" rodilla ")).toBe("RODILLA");
    expect(zonaDesdeCuestionario("PANTORRILLA")).toBe("OTRA");
    expect(zonaDesdeCuestionario("")).toBe("OTRA");
    expect(zonaDesdeCuestionario(null)).toBe("OTRA");
    expect(zonaDesdeCuestionario(undefined)).toBe("OTRA");
  });

  it("dolor: «Tobillo» va a «Tobillo o pie» y «Otro» a «Otra»; un dolor nunca se queda sin columna", () => {
    expect(Object.fromEntries(ZONAS_DOLOR.map((d) => [d, zonaDesdeDolor(d)]))).toEqual({
      HOMBRO: "HOMBRO",
      RODILLA: "RODILLA",
      LUMBAR: "LUMBAR",
      CODO: "CODO",
      CUELLO: "CUELLO",
      CADERA: "CADERA",
      TOBILLO: "TOBILLO_PIE",
      OTRO: "OTRA",
    });
    expect(zonaDesdeDolor("otro")).toBe("OTRA");
    expect(zonaDesdeDolor("Hombro derecho")).toBe("OTRA");
    expect(zonaDesdeDolor("TOBILLO_PIE")).toBe("OTRA"); // esa es clave del cuestionario, no del dolor
    expect(zonaDesdeDolor(null)).toBe("OTRA");
    for (const d of ZONAS_DOLOR) expect(ZONAS_CUERPO.some((z) => z.id === zonaDesdeDolor(d))).toBe(true);
  });

  it("catálogo de ejercicios: cada par existe en el catálogo v1.2 y es el mismo que usa la sustitución por molestia", () => {
    for (const z of ZONAS_CUERPO) {
      if (z.molestiaCatalogo) expect(MOLESTIAS_EXCLUSION_V12).toContain(z.molestiaCatalogo);
      // La zona del dolor y la columna de la matriz llevan al mismo lugar del catálogo.
      if (z.dolor && z.dolor !== "OTRO") expect(normalizarZonaMolestia(z.dolor)).toBe(z.molestiaCatalogo);
    }
    expect(ZONAS_CUERPO.filter((z) => z.molestiaCatalogo === null).map((z) => z.id)).toEqual(["ESPALDA_ALTA", "OTRA"]);
    expect(new Set(ZONAS_CUERPO.map((z) => z.molestiaCatalogo).filter(Boolean)).size).toBe(8);
  });

  it("zonasQueCuida: cruce exacto, en el orden de la matriz y sin repetir", () => {
    expect(zonasQueCuida(["Rodilla", "Espalda baja"])).toEqual(["LUMBAR", "RODILLA"]);
    expect(zonasQueCuida(["espalda  baja", "RODILLA", "Rodilla"])).toEqual(["LUMBAR", "RODILLA"]);
    expect(zonasQueCuida(["Muñeca", "Tobillo", "Hombro", "Codo", "Cuello", "Cadera"])).toEqual([
      "CUELLO", "HOMBRO", "CODO", "MUNECA_MANO", "CADERA", "TOBILLO_PIE",
    ]);
    // «Cadera» no arrastra a sus vecinas del catálogo, ni «Tobillo» al tendón.
    expect(zonasQueCuida(["Cadera / flexores", "Ingle / aductor", "Tendón de Aquiles", "Isquiosurales", "Agarre", "Dedos"])).toEqual([]);
    expect(zonasQueCuida([])).toEqual([]);
    expect(zonasQueCuida(null)).toEqual([]);
    expect(zonasQueCuida(undefined)).toEqual([]);
  });
});

describe("zonas-cuerpo · textos", () => {
  it("listarZonas: nombres completos, en el orden de la matriz y sin repetir", () => {
    expect(listarZonas(["RODILLA"])).toBe("Rodilla");
    expect(listarZonas(["TOBILLO_PIE", "RODILLA", "RODILLA"])).toBe("Rodilla · Tobillo o pie");
    expect(listarZonas(["OTRA", "CUELLO", "MUNECA_MANO"])).toBe("Cuello · Muñeca o mano · Otra");
    expect(listarZonas([])).toBe("");
  });

  it("enumerar: «a», «a y b», «a, b y c», con «e» delante de «i»", () => {
    expect(enumerar([])).toBe("");
    expect(enumerar(["Sentadilla"])).toBe("Sentadilla");
    expect(enumerar(["Sentadilla", "Prensa"])).toBe("Sentadilla y Prensa");
    expect(enumerar(["Sentadilla", "Prensa", "Estocada"])).toBe("Sentadilla, Prensa y Estocada");
    expect(enumerar(["Press", "Isométrico de hombro"])).toBe("Press e Isométrico de hombro");
    expect(enumerar(["Press", "Hip thrust"])).toBe("Press y Hip thrust");
    expect(enumerar(["Press", "Iones"])).toBe("Press y Iones");
    expect(enumerar(["", "Prensa"])).toBe("Prensa");
  });
});
