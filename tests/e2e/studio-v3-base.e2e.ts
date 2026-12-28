import { expect, test } from "@playwright/test";
import {
  APP_URL,
  RUTAS_STUDIO,
  abrirStudio,
  animacionesVivas,
  prepararStudio,
  tokenStudio,
} from "./helpers/studio-v3";

/** El build acorta los colores (`#FFFFFF` → `#FFF`): es el mismo color, se compara en seis cifras. */
const hexLargo = (hex: string) => hex.replace(/^#([0-9A-F])([0-9A-F])([0-9A-F])$/, "#$1$1$2$2$3$3");

/**
 * Studio v3 · Fase 0 (base): ámbito, tokens, fuentes y movimiento reducido en el navegador.
 * Los valores esperados salen de 02-FUNDAMENTOS §2.2. El par unitario es
 * src/__tests__/studio-v3-base.spec.ts (misma base, leída de las hojas).
 */
test.describe("@multi-viewport Studio v3 · base", () => {
  for (const [tema, esperado] of [
    ["light", { primario: "#09090B", lienzo: "#FAFAFA", superficie: "#FFFFFF", texto: "#09090B" }],
    ["dark", { primario: "#FAFAFA", lienzo: "#09090B", superficie: "#18181B", texto: "#FAFAFA" }],
  ] as const) {
    test(`tokens del ámbito (${tema})`, async ({ page }) => {
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio");
      expect(hexLargo(await tokenStudio(page, "--s-primary"))).toBe(esperado.primario);
      expect(hexLargo(await tokenStudio(page, "--s-bg"))).toBe(esperado.lienzo);
      expect(hexLargo(await tokenStudio(page, "--s-surface"))).toBe(esperado.superficie);
      expect(hexLargo(await tokenStudio(page, "--s-fg"))).toBe(esperado.texto);
    });

    test(`las utilidades de Tailwind toman el sistema por el puente (${tema})`, async ({ page }) => {
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio");
      const hex = (rgb: string) =>
        "#" +
        (rgb.match(/\d+/g) ?? [])
          .slice(0, 3)
          .map((n) => Number(n).toString(16).padStart(2, "0"))
          .join("")
          .toUpperCase();
      const colores = await page.evaluate(() => {
        const sonda = document.createElement("div");
        sonda.className = "bg-background text-foreground";
        document.querySelector(".theme-studio[data-v3]")!.appendChild(sonda);
        const tarjeta = document.createElement("div");
        tarjeta.className = "bg-card";
        sonda.appendChild(tarjeta);
        const out = {
          lienzo: getComputedStyle(sonda).backgroundColor,
          texto: getComputedStyle(sonda).color,
          tarjeta: getComputedStyle(tarjeta).backgroundColor,
        };
        sonda.remove();
        return out;
      });
      expect(hex(colores.lienzo)).toBe(esperado.lienzo);
      expect(hex(colores.texto)).toBe(esperado.texto);
      expect(hex(colores.tarjeta)).toBe(esperado.superficie);
    });
  }

  test("las tres fuentes del sistema están declaradas y se pueden cargar", async ({ page }) => {
    await prepararStudio(page);
    await abrirStudio(page, "/studio");
    const caras = await page.evaluate(async () => {
      const raiz = getComputedStyle(document.querySelector(".theme-studio[data-v3]")!);
      const out: Record<string, number> = {};
      for (const v of ["--s-f-sans", "--s-f-mono", "--s-f-display"]) {
        const familia = raiz.getPropertyValue(v).split(",")[0]!.trim();
        out[v] = familia ? (await document.fonts.load(`600 16px ${familia}`)).length : 0;
      }
      return out;
    });
    expect(caras).toEqual({ "--s-f-sans": 1, "--s-f-mono": 1, "--s-f-display": 1 });
    // El texto corriente del armazón ya usa la fuente del sistema, no la del dispositivo.
    const familiaCuerpo = await page.evaluate(
      () => getComputedStyle(document.querySelector("main")!).fontFamily,
    );
    expect(familiaCuerpo.toLowerCase()).toContain("geist");
  });

  test("fuera de Studio no hay ámbito ni tokens --s-*", async ({ page }) => {
    await page.goto(`${APP_URL}/login`);
    await expect(page.locator(".theme-studio")).toHaveCount(0);
    const fuera = await page.evaluate(() => ({
      s: getComputedStyle(document.body).getPropertyValue("--s-bg").trim(),
      fondo: getComputedStyle(document.documentElement).getPropertyValue("--background").trim(),
    }));
    expect(fuera.s).toBe("");
    // :root sigue con el valor global (bimodal-theme-toggle.spec.ts lo fija para día y noche).
    expect(["0 0% 100%", "240 10% 3.9%"]).toContain(fuera.fondo);
  });

  test("con «reducir movimiento» no queda ninguna animación viva en ninguna ruta", async ({ page }) => {
    test.slow();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepararStudio(page);
    const vivas: Record<string, string[]> = {};
    for (const { ruta } of RUTAS_STUDIO) {
      await abrirStudio(page, ruta);
      const a = await animacionesVivas(page);
      if (a.length > 0) vivas[ruta] = a;
    }
    expect(vivas).toEqual({});
  });
});
