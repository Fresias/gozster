import { describe, expect, it } from "vitest";
import { createQualityGovernor, DEFAULT_TUNING, QUALITY_SCALES } from "@/components/coach/glass/calidad-adaptativa";

const feed = (g: ReturnType<typeof createQualityGovernor>, ms: number, n: number) => {
  let changes = 0;
  for (let i = 0; i < n; i++) if (g.sample(ms)) changes++;
  return changes;
};

describe("Calidad adaptativa del vidrio (GOZS-1688)", () => {
  it("un equipo que sostiene 60 fps nunca baja la calidad", () => {
    const g = createQualityGovernor();
    expect(feed(g, 16.7, 5000)).toBe(0);
    expect(g.level).toBe(0);
    expect(g.scale).toBe(1);
  });

  it("un tirón aislado no degrada: decide la mediana, no el peor frame", () => {
    const g = createQualityGovernor();
    for (let i = 0; i < 2000; i++) g.sample(i % 10 === 0 ? 120 : 16.7);
    expect(g.level).toBe(0);
  });

  it("a ~28 fps baja un nivel por vez hasta el mínimo", () => {
    const g = createQualityGovernor();
    feed(g, 35, DEFAULT_TUNING.dropWindow);
    expect(g.level).toBe(1);
    expect(g.scale).toBe(QUALITY_SCALES[1]);
    feed(g, 35, DEFAULT_TUNING.settle + DEFAULT_TUNING.dropWindow);
    expect(g.level).toBe(2);
    feed(g, 35, 1000);
    expect(g.level).toBe(QUALITY_SCALES.length - 1);
  });

  it("entre los dos umbrales (zona de histéresis) no cambia de nivel", () => {
    const g = createQualityGovernor();
    feed(g, 35, DEFAULT_TUNING.dropWindow);
    expect(g.level).toBe(1);
    expect(feed(g, 21, 3000)).toBe(0);
    expect(g.level).toBe(1);
  });

  it("recupera un nivel solo tras una ventana larga por encima de ~55 fps", () => {
    const g = createQualityGovernor();
    feed(g, 35, DEFAULT_TUNING.dropWindow);
    feed(g, 16.7, DEFAULT_TUNING.settle + DEFAULT_TUNING.climbWindow - 1);
    expect(g.level).toBe(1);
    feed(g, 16.7, 1);
    expect(g.level).toBe(0);
  });

  it("no oscila: si vuelve a caer poco después de recuperar, se queda en el nivel bajo", () => {
    const g = createQualityGovernor();
    let changes = 0;
    // Carga que alterna: lento cuando está en calidad plena, fluido cuando está degradado.
    for (let i = 0; i < 20000; i++) if (g.sample(g.level === 0 ? 35 : 16.7)) changes++;
    expect(g.level).toBe(1);
    expect(changes).toBeLessThanOrEqual(3);
  });

  it("los huecos (pestaña oculta, loop en reposo) no cuentan como frames", () => {
    const g = createQualityGovernor();
    feed(g, 5000, 1000);
    feed(g, 0, 1000);
    expect(g.level).toBe(0);
  });
});
