import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1748 · Vista Día de la Agenda en el celular: línea de tiempo + hoja inferior.
 * Se mide la caja real: ninguna tarjeta baja de 72 px ni corta nombre, hora o cupo; sin desborde lateral; la
 * clase se abre en la hoja de abajo con «Pasar lista» y «Editar» de 44 px o más.
 */
const IPHONE = { width: 393, height: 852 };

async function abrirDiaConClases(page: Page) {
  await page.setViewportSize(IPHONE);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio/agenda");
  await expect(page.getByTestId("agenda-lista-semana")).toBeVisible({ timeout: 45_000 });
  await page.getByTestId("view-day-btn").click();
  await expect(page.getByTestId("agenda-linea-dia")).toBeVisible();
  // Primer día de la semana que tenga clases.
  const dias = page.getByTestId("days-strip").getByRole("tab");
  for (let i = 0; i < (await dias.count()); i++) {
    await dias.nth(i).click();
    if ((await page.getByTestId("class-block-card").count()) > 0) return;
  }
  throw new Error("La semana del stub no tiene clases");
}

test.describe("Studio móvil · Agenda Día (GOZS-1748) @mobile", () => {
  test("línea de tiempo: tarjetas de 72 px o más sin cortar, sin desborde, y la clase abre la hoja inferior", async ({ page }) => {
    await abrirDiaConClases(page);

    // Sin la grilla horaria ni el control ‹ Hoy › de escritorio.
    await expect(page.locator(".s-agenda__hora")).toHaveCount(0);
    await expect(page.getByTestId("prev-week-btn")).toHaveCount(0);
    await expect(page.getByTestId("edit-class-grid-btn")).toHaveCount(0);
    await expect(page.getByTestId("studio-mobile-header-resumen")).toHaveText(/^\p{L}{3} \d{1,2} \p{L}{3} · \d+ clases?$/u);

    const tarjetas = page.getByTestId("class-block-card");
    for (let i = 0; i < (await tarjetas.count()); i++) {
      const t = tarjetas.nth(i);
      const b = await t.boundingBox();
      expect(b!.height, `tarjeta ${i}`).toBeGreaterThanOrEqual(72);
      const cortado = await t.evaluate((el) =>
        [".s-agenda-linea__nombre", ".s-agenda-linea__hora", ".s-agenda-linea__cupo"].some((s) => {
          const x = el.querySelector<HTMLElement>(s);
          return !x || x.scrollWidth > x.clientWidth + 1 || x.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 1;
        }),
      );
      expect(cortado, `tarjeta ${i} cortada`).toBe(false);
    }
    const desborde = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(desborde).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "test-results/gozs-1748-dia.png", scale: "css" });

    await tarjetas.first().click();
    const hoja = page.getByTestId("class-detail-sheet");
    await expect(hoja).toBeVisible();
    // Espera a que termine la entrada (la hoja sube) antes de medir.
    await hoja.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const resumen = hoja.getByTestId("class-sheet-summary");
    if ((await resumen.count()) > 0) {
      for (const id of ["class-sheet-roll-call-btn", "edit-class-dialog-btn"]) {
        const b = await hoja.getByTestId(id).boundingBox();
        expect(b!.height, id).toBeGreaterThanOrEqual(44);
      }
    }
    // La hoja sale de abajo y ocupa el ancho.
    const caja = await hoja.boundingBox();
    expect(Math.round(caja!.width)).toBe(IPHONE.width);
    expect(Math.round(caja!.y + caja!.height)).toBeGreaterThanOrEqual(IPHONE.height - 1);
    await page.screenshot({ path: "test-results/gozs-1748-hoja.png", scale: "css" });

    // Tocar afuera la cierra.
    await page.mouse.click(IPHONE.width / 2, 20);
    await expect(hoja).toHaveCount(0);
  });
});
