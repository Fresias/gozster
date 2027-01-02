import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// GOZS-1911: el chip de racha del inicio y su desplegable resuelven la misma categoría
// (color, nivel, llenado y semana del ciclo) a partir de un único `especificacionRacha`.

vi.mock("next/navigation", () => ({
  usePathname: () => "/athlete",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }) },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

import { IndicadorRachaSemanas } from "@/components/athlete/inicio-mis-dias";
import { especificacionRacha } from "@/lib/racha-flama";
import { render } from "@/test-utils/no-demo-literals";
import { leerCssAthleteV7 } from "./helpers/athlete-v7-css";

const ATRIBUTOS = ["data-category", "data-level", "data-fill-pct", "data-bars", "data-cycle-week"] as const;

/** Lee la flama del chip y la del desplegable abierto. */
function flamas(semanas: number, extra: { sinConexion?: boolean } = {}) {
  const ui = render(<IndicadorRachaSemanas semanas={semanas} initialPopoverOpen {...extra} />);
  const chip = ui.getByTestId("racha-semanas-chip");
  const popover = ui.getByTestId("racha-popover");
  return {
    ui,
    chip,
    flamaChip: chip.querySelector("svg")!,
    flamaPopover: popover.querySelector(".a-racha-llama svg")!,
    popover,
  };
}

// Un caso por categoría y por borde entre categorías, más el vacío y el ciclo dual (≥ 53).
const CASOS: Array<[number, string]> = [
  [0, "hierro"],
  [1, "hierro"],
  [4, "hierro"],
  [5, "bronce"],
  [24, "bronce"],
  [25, "oro"],
  [48, "oro"],
  [49, "diamante"],
  [52, "diamante"],
  [53, "hierro"],
  [77, "oro"],
];

describe("GOZS-1911 · chip de racha y desplegable coinciden", () => {
  it.each(CASOS)("%i semanas: chip y desplegable resuelven la categoría %s", (semanas, categoria) => {
    const { chip, flamaChip, flamaPopover, popover } = flamas(semanas);
    expect(flamaChip).toBeTruthy();
    expect(flamaPopover).toBeTruthy();

    expect(chip.getAttribute("data-category")).toBe(categoria);
    for (const attr of ATRIBUTOS) {
      expect(flamaPopover.getAttribute(attr), attr).toBe(flamaChip.getAttribute(attr));
    }
    expect(flamaChip.getAttribute("data-category")).toBe(categoria);

    // Semanas: el chip muestra la semana del ciclo; la flama del desplegable dibuja la misma semana.
    const spec = especificacionRacha(semanas);
    expect(chip.textContent).toContain(`${spec.semanaCiclo} SEM`);
    expect(flamaPopover.getAttribute("data-cycle-week")).toBe(String(spec.semanaCiclo));

    // La etiqueta de categoría del desplegable es la del chip.
    if (semanas >= 1) {
      expect(popover.textContent).toContain(`Categoría ${spec.etiquetaCategoria}`);
      expect(chip.getAttribute("aria-label")).toContain(`Categoría ${spec.etiquetaCategoria}`);
    }
  });

  it("cambio de categoría tras una sesión (4 → 5 semanas): chip y desplegable pasan a Bronce a la vez, también sin conexión", () => {
    const antes = flamas(4, { sinConexion: true });
    expect(antes.flamaChip.getAttribute("data-category")).toBe("hierro");
    expect(antes.flamaPopover.getAttribute("data-category")).toBe("hierro");

    const despues = flamas(5, { sinConexion: true });
    expect(despues.ui.getByTestId("racha-offline")).toBeTruthy();
    expect(despues.chip.getAttribute("data-category")).toBe("bronce");
    expect(despues.flamaChip.getAttribute("data-category")).toBe("bronce");
    expect(despues.flamaPopover.getAttribute("data-category")).toBe("bronce");
    expect(despues.popover.textContent).toContain("Categoría Bronce");
  });
});

describe("GOZS-1911 · el color de la flama sale de su categoría en cualquier contenedor", () => {
  /** Reglas CSS (selector → cuerpo) de Athlete v7, sin comentarios. */
  function reglas(): Array<{ selectores: string[]; cuerpo: string }> {
    const css = leerCssAthleteV7().replace(/\/\*[\s\S]*?\*\//g, "");
    return [...css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({
      selectores: m[1]!.split(",").map((s) => s.trim()),
      cuerpo: m[2]!,
    }));
  }
  const colorDe = (cuerpo: string) => /(?:^|;|\s)color\s*:\s*([^;]+)/.exec(cuerpo)?.[1]?.trim();

  it("la flama toma `--a-racha-ic` (definido por su propio data-category) sin depender del contenedor", () => {
    const generica = reglas().find(
      (r) => r.selectores.includes(".theme-athlete[data-v7] .a-racha-flama") && colorDe(r.cuerpo),
    );
    expect(generica, "regla genérica de color para .a-racha-flama").toBeTruthy();
    expect(colorDe(generica!.cuerpo)).toMatch(/^var\(--a-racha-ic\b/);
  });

  it("ninguna regla pinta la flama con otro color (p. ej. el dorado de récord en el desplegable)", () => {
    const pisadas = reglas()
      .flatMap((r) => r.selectores.filter((s) => /\.a-racha-flama\b/.test(s)).map((s) => ({ s, c: colorDe(r.cuerpo) })))
      .filter(({ c }) => c && !/^var\(--a-racha-ic\b/.test(c));
    expect(pisadas).toEqual([]);

    // El contenedor de la llama del desplegable no fija un color propio que la flama herede.
    const llama = reglas().filter((r) => r.selectores.some((s) => /\.a-racha-llama$/.test(s)));
    expect(llama.map((r) => colorDe(r.cuerpo)).filter(Boolean)).toEqual([]);
  });
});
