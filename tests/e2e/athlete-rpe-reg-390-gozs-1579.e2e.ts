// GOZS-1579: a 390 px con puntero grueso, la banda "Objetivo | RPE obj | RPE reg" no se corta y
// la celda "RPE reg" mide al menos 48×48 en la serie individual y en la Superserie.
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { APP_URL, EJ_BP, EJ_SQ, entrarADia1, RECETAS_EJERCICIO, STUB_URL } from "./helpers/athlete-v7-recetas";

const MIN = 48;

async function conTelefono(browser: Browser, fn: (page: Page) => Promise<void>) {
  const context = await browser.newContext({
    baseURL: APP_URL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await fn(page);
  } finally {
    await page.request.delete(`${STUB_URL}/__e2e/fixtures`);
    await context.close();
  }
}

async function esperarBandaSinCorte(banda: Locator, reg: Locator) {
  await expect(banda).toBeVisible();
  expect(await reg.evaluate(() => matchMedia("(pointer: coarse)").matches), "pointer: coarse").toBe(true);
  const sinDesborde = await banda.evaluate((el) =>
    [el, ...Array.from(el.children)].every((c) => c.scrollWidth <= c.clientWidth + 1),
  );
  expect(sinDesborde, "la banda y sus celdas no desbordan").toBe(true);
  const bandaCaja = (await banda.boundingBox())!;
  expect(bandaCaja.x + bandaCaja.width, "la banda entra en 390 px").toBeLessThanOrEqual(390);
  const caja = (await reg.boundingBox())!;
  expect(caja.width, `RPE reg: ancho ${caja.width}`).toBeGreaterThanOrEqual(MIN);
  expect(caja.height, `RPE reg: alto ${caja.height}`).toBeGreaterThanOrEqual(MIN);
}

test.describe("GOZS-1579 · banda RPE reg a 390 px", () => {
  test("serie individual en Vista técnica: banda de 3 celdas sin corte y RPE reg ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, async (page) => {
      await RECETAS_EJERCICIO["ex-tec"]!(page, "light");
      await esperarBandaSinCorte(page.getByTestId(`rpe-tri-${EJ_SQ}`), page.getByTestId(`rpe-reg-${EJ_SQ}`));
      await page.getByTestId(`rpe-tri-${EJ_SQ}`).screenshot({ path: "test-results/gozs-1579-serie-390.png", scale: "css" });
    });
  });

  test("Superserie en Vista técnica: banda de 3 celdas sin corte y RPE reg ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, async (page) => {
      await entrarADia1(page, "light", {
        athleteStore: { nivelVistaAlumno: "TECNICA", vistaElegidaPorAlumno: "TECNICA" },
      });
      await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
      await expect(page.getByTestId("superserie-circuit-banner")).toBeVisible();
      await esperarBandaSinCorte(page.getByTestId(`ss-tri-${EJ_BP}`), page.getByTestId(`ss-rpe-reg-${EJ_BP}`));
    });
  });
});
