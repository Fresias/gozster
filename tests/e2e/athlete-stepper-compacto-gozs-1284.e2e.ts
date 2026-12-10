// GOZS-1284: el stepper compacto (.a-mini-val) del Ciclo SS y del modo D/I separado no recorta
// ni el peso ni la unidad, y la unidad cumple 4,5:1 de contraste en tema claro.
import { expect, test, type Page } from "@playwright/test";
import { RECETAS_EJERCICIO, STUB_URL } from "./helpers/athlete-v7-recetas";

interface Medida {
  campo: string;
  valor: string;
  inputScroll: number;
  inputClient: number;
  valScroll: number;
  valClient: number;
  unidad: string;
  unidadDentro: boolean;
}

/** Mide cada stepper compacto visible: el campo (o el número) y la unidad tienen que entrar enteros. */
async function medirSteppers(page: Page): Promise<Medida[]> {
  return page.locator(".a-mini-step").evaluateAll((steps) =>
    steps
      .filter((s) => (s as HTMLElement).offsetParent !== null)
      .map((s) => {
        const input = s.querySelector<HTMLInputElement>(".a-mini-input");
        const val = s.querySelector<HTMLElement>(".a-mini-val");
        const unidad = s.querySelector<HTMLElement>(".a-mini-val small, .a-mini-unit");
        const botones = Array.from(s.querySelectorAll("button")).map((b) => b.getBoundingClientRect());
        const r = unidad?.getBoundingClientRect();
        const stepRect = s.getBoundingClientRect();
        // La unidad no puede quedar debajo de un botón ni salirse del stepper.
        const unidadDentro =
          !!r &&
          r.width > 0 &&
          r.left >= stepRect.left - 0.5 &&
          r.right <= stepRect.right + 0.5 &&
          botones.every((b) => r.right <= b.left + 0.5 || r.left >= b.right - 0.5);
        return {
          campo: input?.getAttribute("aria-label") ?? val?.textContent?.trim() ?? "",
          valor: input?.value ?? "",
          inputScroll: input?.scrollWidth ?? 0,
          inputClient: input?.clientWidth ?? 0,
          valScroll: val?.scrollWidth ?? 0,
          valClient: val?.clientWidth ?? 0,
          unidad: unidad?.textContent ?? "",
          unidadDentro,
        };
      }),
  );
}

function verificar(medidas: Medida[], contexto: string) {
  expect(medidas.length, `${contexto}: hay steppers compactos visibles`).toBeGreaterThan(0);
  for (const m of medidas) {
    const quien = `${contexto} · ${m.campo}`;
    expect(m.unidadDentro, `${quien}: la unidad "${m.unidad}" se ve completa`).toBe(true);
    if (m.valClient > 0) expect(m.valScroll, `${quien}: .a-mini-val no desborda`).toBeLessThanOrEqual(m.valClient);
    if (m.inputClient > 0 || m.valor) {
      expect(m.inputScroll, `${quien}: "${m.valor}" entra en el campo`).toBeLessThanOrEqual(m.inputClient);
    }
  }
}

async function fijarPesos(page: Page, selector: string) {
  const campos = page.locator(selector);
  const n = await campos.count();
  expect(n, `campos de peso ${selector}`).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    const c = campos.nth(i);
    if (!(await c.isVisible())) continue;
    await c.fill("147,5");
    await c.blur();
    await expect(c).toHaveValue("147,5");
  }
}

test.describe("@mobile GOZS-1284 · stepper compacto sin recortes", () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("Ciclo SS a 390 y 360 px con 147,5: valor y unidad completos, .a-mini-val sin desborde", async ({ page }) => {
    await RECETAS_EJERCICIO["ex-ss"]!(page, "light");
    await page.evaluate(() => document.fonts.ready);
    await fijarPesos(page, '[data-testid^="ss-peso-input-"]');
    for (const ancho of [390, 360]) {
      await page.setViewportSize({ width: ancho, height: 844 });
      verificar(await medirSteppers(page), `Ciclo SS @ ${ancho}px`);
    }
  });

  test("D/I separado a 360 px con 147,5: el peso se lee entero en ambos lados", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 844 });
    await RECETAS_EJERCICIO["ex-uni"]!(page, "light");
    await page.getByTestId("uni-mode-split").click();
    await expect(page.getByTestId("uni-side-I")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await fijarPesos(page, 'input[aria-label="Peso derecha en kilogramos"], input[aria-label="Peso izquierda en kilogramos"]');
    const medidas = await medirSteppers(page);
    verificar(medidas, "D/I @ 360px");
    const pesos = medidas.filter((m) => m.valor === "147,5");
    expect(pesos, "los dos lados muestran 147,5").toHaveLength(2);
  });

  test("letra grande (html 20px): Ciclo SS con 147,5 sin recortes a 390 y 360 px", async ({ page }) => {
    await RECETAS_EJERCICIO["ex-ss"]!(page, "light");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "20px";
      return document.fonts.ready;
    });
    await fijarPesos(page, '[data-testid^="ss-peso-input-"]');
    for (const ancho of [390, 360]) {
      await page.setViewportSize({ width: ancho, height: 844 });
      verificar(await medirSteppers(page), `Ciclo SS html 20px @ ${ancho}px`);
    }
  });

  test("tema claro: la unidad del stepper tiene contraste >= 4,5:1", async ({ page }) => {
    await RECETAS_EJERCICIO["ex-ss"]!(page, "light");
    const ratios = await page.locator(".a-mini-val small").evaluateAll((els) => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
      };
      return els
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          let fondo: Element | null = el;
          let bg = "rgba(0, 0, 0, 0)";
          while (fondo) {
            bg = getComputedStyle(fondo).backgroundColor;
            const a = rgb(bg)[3];
            if (a === undefined || a > 0) break;
            fondo = fondo.parentElement;
          }
          const l1 = lum(rgb(getComputedStyle(el).color));
          const l2 = lum(rgb(bg));
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        });
    });
    expect(ratios.length).toBeGreaterThan(0);
    for (const r of ratios) expect(r).toBeGreaterThanOrEqual(4.5);
  });
});
