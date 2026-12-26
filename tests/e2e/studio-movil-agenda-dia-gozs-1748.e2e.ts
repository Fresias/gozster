import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1748 · Vista Día de la Agenda en el celular (spec GOZS-1750): línea de tiempo + hoja inferior.
 * Se mide la caja real: ningún bloque baja de 72 px ni corta nombre u horario; sin desborde lateral; la hoja
 * asoma (250 px), se expande, tiene acciones de 48 px y se cierra con Esc, con el velo y con «Atrás» sin salir
 * de la Agenda.
 */
const IPHONE = { width: 393, height: 852 };

async function abrirDiaConClases(page: Page) {
  await page.setViewportSize(IPHONE);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio/agenda");
  await expect(page.getByTestId("agenda-lista-semana")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("view-day-btn").click();
  await expect(page.getByTestId("agenda-linea-dia")).toBeVisible();
  const dias = page.getByTestId("days-strip").getByRole("tab");
  for (let i = 0; i < (await dias.count()); i++) {
    await dias.nth(i).click();
    if ((await page.getByTestId("class-block-card").count()) > 0) return;
  }
  throw new Error("La semana del stub no tiene clases");
}

async function abrirHoja(page: Page) {
  await page.getByTestId("class-block-card").first().click();
  const hoja = page.getByTestId("class-detail-sheet");
  await expect(hoja).toBeVisible();
  await hoja.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  return hoja;
}

test.describe("Studio móvil · Agenda Día (GOZS-1748) @mobile", () => {
  test("línea de tiempo: bloques de 72 px o más sin cortar, sin desborde y objetivos táctiles grandes", async ({ page }) => {
    await abrirDiaConClases(page);
    await expect(page.locator(".s-agenda__hora")).toHaveCount(0);
    await expect(page.getByTestId("prev-week-btn")).toHaveCount(0);
    await expect(page.getByTestId("edit-class-grid-btn")).toHaveCount(0);
    await expect(page.locator(".s-agenda-linea__titulo")).toHaveText(/^\p{L}{3} \d{1,2} \p{L}{3}$/u);
    await expect(page.getByTestId("agenda-linea-subtitulo")).toHaveText(/^\d+ clases?( · \d+ canceladas?)?$/);

    const bloques = page.getByTestId("class-block-card");
    for (let i = 0; i < (await bloques.count()); i++) {
      const b = bloques.nth(i);
      expect((await b.boundingBox())!.height, `bloque ${i}`).toBeGreaterThanOrEqual(72);
      const cortado = await b.evaluate((el) =>
        [".s-agenda-linea__nombre", ".s-agenda-linea__hora-clase"].some((s) => {
          const x = el.querySelector<HTMLElement>(s);
          return !x || x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 1;
        }),
      );
      expect(cortado, `bloque ${i} cortado`).toBe(false);
    }
    // Tira de días: celdas de 64 px de alto; Día/Semana/Mes de 44.
    for (const tab of await page.getByTestId("days-strip").getByRole("tab").all()) {
      expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(64);
    }
    expect((await page.getByTestId("view-week-btn").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(desborde).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/gozs-1748-dia.png", scale: "css" });
  });

  test("hoja: asoma, se expande con anotados y se cierra con Esc, con el velo y con «Atrás»", async ({ page }) => {
    await abrirDiaConClases(page);
    let hoja = await abrirHoja(page);
    await expect(hoja).toHaveAttribute("data-snap", "peek");
    const peek = (await hoja.boundingBox())!;
    expect(Math.round(peek.height)).toBe(250);
    expect(Math.round(peek.width)).toBe(IPHONE.width);
    expect(Math.round(peek.y + peek.height)).toBeGreaterThanOrEqual(IPHONE.height - 1);
    for (const id of ["class-sheet-roll-call-btn", "edit-class-dialog-btn"]) {
      expect((await hoja.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(48);
    }
    await expect(page.getByTestId("create-class-btn")).toHaveCount(0);
    await page.screenshot({ path: "test-results/gozs-1748-hoja-peek.png", scale: "css" });

    await hoja.getByTestId("class-sheet-handle").click();
    await expect(hoja).toHaveAttribute("data-snap", "expandido");
    await hoja.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    expect(Math.round((await hoja.boundingBox())!.height)).toBe(Math.round(IPHONE.height * 0.85));
    await expect(hoja.getByTestId("class-sheet-summary")).toBeVisible();
    await page.screenshot({ path: "test-results/gozs-1748-hoja-expandida.png", scale: "css" });

    await page.keyboard.press("Escape");
    await expect(hoja).toHaveCount(0);

    hoja = await abrirHoja(page);
    await hoja.getByTestId("class-sheet-handle").click();
    await page.getByTestId("class-sheet-scrim").click({ position: { x: 20, y: 20 } });
    await expect(hoja).toHaveCount(0);

    hoja = await abrirHoja(page);
    await page.goBack();
    await expect(hoja).toHaveCount(0);
    await expect(page).toHaveURL(/\/studio\/agenda/);
    await expect(page.getByTestId("agenda-linea-dia")).toBeVisible();
  });
});
