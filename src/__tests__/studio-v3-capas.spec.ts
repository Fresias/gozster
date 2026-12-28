import { describe, expect, it } from "vitest";
import { CAPA_LITERAL, CAPA_LITERAL_PERMITIDA, medirCapasLiterales } from "./helpers/studio-v3-deuda";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/** Studio v3 · Capas: el orden de apilado vive en los tokens `--s-z-*` de v3/01-tokens-base.css. */
const css = leerCssStudioV3().replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = new Map([...css.matchAll(/(--s-z-[\w-]+):\s*(-?\d+);/g)].map((m) => [m[1]!, Number(m[2])]));

describe("Studio v3 · capas (z-index)", () => {
  it("ninguna regla escribe el número: la capa sale de un token", () => {
    // Los pseudo-elementos de transición de vista cuelgan de <html>, fuera del ámbito: ahí los tokens no llegan.
    const literales = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector, cuerpo]) => /z-index:\s*-?\d/.test(cuerpo!) && !selector!.includes("::view-transition"))
      .map(([, selector]) => selector!.trim());
    expect(literales, "Usar un token --s-z-* (o agregarlo en 01-tokens-base.css)").toEqual([]);
  });

  it("todo token usado existe y todo token definido se usa", () => {
    const usados = new Set([...css.matchAll(/z-index:\s*var\((--s-z-[\w-]+)\)/g)].map((m) => m[1]!));
    expect([...usados].filter((t) => !tokens.has(t))).toEqual([]);
    // Estos dos los usan las pantallas, con `z-[var(--s-z-…)]`.
    expect([...tokens.keys()].filter((t) => !usados.has(t)).sort()).toEqual(["--s-z-abierta", "--s-z-ayuda"]);
  });

  it("el orden es el de siempre: página, encabezado, barras, ventanas, menús, ayudas, avisos", () => {
    const orden = ["fondo", "encima", "dato", "pegado", "acciones", "cab", "lado", "nav", "ayuda", "capas", "menu", "tip", "avisos"];
    const valores = orden.map((n) => tokens.get(`--s-z-${n}`)!);
    expect(valores).toEqual([-1, 1, 2, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  });

  it("las pantallas tampoco: ninguna suma una capa con número", () => {
    const contar = (s: string) => s.match(CAPA_LITERAL)?.length ?? 0;
    expect(contar('"z-20 md:z-[5] -z-10"; style={{ zIndex: 3 }}')).toBe(4);
    expect(contar('"z-[var(--s-z-cab)] z-auto s-z-10"')).toBe(0);
    expect(medirCapasLiterales(), "Usar z-[var(--s-z-…)]. Si bajó, bajar CAPA_LITERAL_PERMITIDA").toEqual(CAPA_LITERAL_PERMITIDA);
  });
});
