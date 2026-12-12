import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Studio v3 · Fase 1 (componentes): las clases `s-*` que escriben los componentes de
 * `src/components/ui/` existen en las hojas de `src/app/(coach)/studio/v3/`.
 *
 * Por qué: una clase mal escrita no rompe nada a la vista del compilador ni de las pruebas
 * de HTML; simplemente no pinta. Esta prueba lo vuelve un error.
 */
const DIR_UI = path.join(process.cwd(), "src/components/ui");
const CLASE = /(?<![\w-])s-[a-z0-9]+(?:(?:__|--|-)[a-z0-9]+)*/g;

/**
 * Clases `s-*` definidas en las hojas (aparecen como selector `.s-…`). Un bloque cuyo nombre solo
 * agrupa a sus partes (`s-colapsa` para `s-colapsa__btn` y `s-colapsa__panel`) cuenta como definido.
 */
function clasesDefinidas(): Set<string> {
  const css = leerCssStudioV3();
  const clases = (css.match(/\.s-[a-z0-9]+(?:(?:__|--|-)[a-z0-9]+)*/g) ?? []).map((c) => c.slice(1));
  const bloques = clases.filter((c) => c.includes("__")).map((c) => c.split("__")[0]!);
  return new Set([...clases, ...bloques]);
}

/** Literales de texto de un fuente TSX (comillas dobles, simples y plantillas), sin comentarios. */
function literales(src: string): string[] {
  const limpio = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return limpio.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? [];
}

const archivos = fs
  .readdirSync(DIR_UI)
  .filter((f) => f.endsWith(".tsx"))
  .sort();

/** Fase 2 (armazón, K59): los archivos de L01 que no están en `ui/` también escriben clases `s-*`. */
const ARMAZON = [
  "src/components/coach/studio-shell.tsx",
  "src/app/(coach)/studio/cargando.tsx",
  "src/app/(coach)/studio/error.tsx",
];

describe("Studio v3 · Fase 1 · Clases s-* de los componentes", () => {
  const definidas = clasesDefinidas();

  it("las hojas definen clases s-* (la prueba no está leyendo vacío)", () => {
    expect(definidas.size).toBeGreaterThan(200);
    expect(definidas.has("s-btn")).toBe(true);
  });

  it.each(archivos)("%s solo usa clases s-* que existen en las hojas", (archivo) => {
    const src = fs.readFileSync(path.join(DIR_UI, archivo), "utf8");
    const usadas = new Set(literales(src).flatMap((l) => l.match(CLASE) ?? []));
    const faltan = [...usadas].filter((c) => !definidas.has(c)).sort();
    expect(faltan, `clases sin regla en las hojas (${archivo})`).toEqual([]);
  });

  it.each(archivos)("%s escribe sus clases s-* enteras (sin armarlas con plantillas)", (archivo) => {
    const src = fs.readFileSync(path.join(DIR_UI, archivo), "utf8");
    // `s-btn--${variante}` esconde la clase de esta prueba y del buscador: se usa una tabla de variantes.
    const armadas = src.match(/(?<![\w-])s-[a-z0-9_-]*\$\{/g) ?? [];
    expect(armadas, `clases armadas con plantilla (${archivo})`).toEqual([]);
  });

  it.each(ARMAZON)("%s (armazón) solo usa clases s-* que existen en las hojas", (archivo) => {
    const src = fs.readFileSync(path.join(process.cwd(), archivo), "utf8");
    const usadas = new Set(literales(src).flatMap((l) => l.match(CLASE) ?? []));
    expect(usadas.size, `el armazón no escribe clases s-* (${archivo})`).toBeGreaterThan(0);
    const faltan = [...usadas].filter((c) => !definidas.has(c)).sort();
    expect(faltan, `clases sin regla en las hojas (${archivo})`).toEqual([]);
  });

  it("al menos 40 componentes de ui/ ya emiten clases s-*", () => {
    const conClases = archivos.filter((a) =>
      literales(fs.readFileSync(path.join(DIR_UI, a), "utf8")).some((l) => CLASE.test(l) || (CLASE.lastIndex = 0, false)),
    );
    expect(conClases.length).toBeGreaterThanOrEqual(40);
  });
});
