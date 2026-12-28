import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fuentesConClases } from "./helpers/studio-v3-deuda";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/** `docs/DESIGN_SYSTEM.md` nombra piezas del código: lo que nombra tiene que existir. */
const doc = fs.readFileSync(path.resolve(process.cwd(), "docs/DESIGN_SYSTEM.md"), "utf8");
const codigos = [...new Set([...doc.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!))];
const existe = (rel: string) => fs.existsSync(path.resolve(process.cwd(), rel));

describe("docs/DESIGN_SYSTEM.md contra el código", () => {
  it("los archivos que nombra existen", () => {
    const rutas = codigos.filter((c) => /^(?:src|tests|docs)\/.*\.\w+$/.test(c));
    const pruebas = codigos.filter((c) => /^[\w-]+\.spec\.tsx?$/.test(c)).map((c) => `src/__tests__/${c}`);
    const hojas = codigos.filter((c) => /^v3\/.*\.css$/.test(c)).map((c) => `src/app/(coach)/studio/${c}`);
    expect(rutas.length + pruebas.length + hojas.length).toBeGreaterThan(25);
    expect([...rutas, ...pruebas, ...hojas].filter((r) => !existe(r))).toEqual([]);
  });

  it("los tokens y las clases que nombra están en las hojas de Studio", () => {
    const css = leerCssStudioV3();
    const tokens = codigos.filter((c) => /^--s-[\w-]*\w$/.test(c));
    const clases = codigos.filter((c) => /^s-[\w-]*\w$/.test(c));
    expect(tokens.length).toBeGreaterThan(25);
    expect(clases.length).toBeGreaterThan(10);
    expect(tokens.filter((t) => !new RegExp(`${t}\\s*:`).test(css))).toEqual([]);
    expect(clases.filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(css))).toEqual([]);
  });

  it("los componentes que nombra están exportados", () => {
    const fuente = [...fuentesConClases()].filter(([a]) => a.startsWith("src/components/")).map(([, s]) => s).join("\n");
    const piezas = codigos.filter((c) => /^[A-Z][a-z]+(?:[A-Z][a-zA-Z]*)?$/.test(c) && c !== "Intl");
    expect(piezas.length).toBeGreaterThan(25);
    expect(piezas.filter((p) => !new RegExp(`export (?:const|function) ${p}\\b`).test(fuente))).toEqual([]);
  });
});
