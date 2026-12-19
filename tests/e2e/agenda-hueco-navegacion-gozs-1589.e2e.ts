import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1589 · Agenda: el clic real sobre el hueco «+ N h» lo expande y se puede volver a colapsar.
 *
 * Trampa: antes, las columnas de la capa de clases tenían `pointer-events: auto` y cubrían toda la
 * grilla, así que el clic caía sobre ellas y no sobre el hueco. Playwright hace hit-testing real: con el
 * bug, `click()` falla con «element intercepts pointer events».
 */

async function semanaConHueco(page: Page) {
  const hueco = page.locator('button.s-agenda__hueco[aria-expanded="false"]').first();
  for (let i = 0; i < 4 && (await hueco.count()) === 0; i++) {
    await page.getByTestId("prev-week-btn").click();
  }
  await expect(hueco).toBeVisible();
  return hueco;
}

test.describe("Studio · agenda: hueco y navegación (GOZS-1589)", () => {
  test("la agenda abre en Semana; el clic expande y colapsa el hueco; el botón sigue al filtro", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/agenda");
    await expect(page.getByTestId("class-agenda")).toBeVisible({ timeout: 45_000 });
    // Se espera la carga de clases: antes de que lleguen, la grilla vacía muestra huecos que después desaparecen.
    await expect(page.getByTestId("class-block-card").first()).toBeVisible({ timeout: 45_000 });

    // El botón central nombra la vista activa: «Semana» prueba que abrió en la vista semanal.
    await expect(page.getByTestId("today-btn")).toHaveText("Semana");

    // La barra ‹ Semana › queda centrada sobre la grilla (tolerancia de 2 px).
    const caja = async (sel: string) => {
      const r = await page.locator(sel).first().boundingBox();
      if (!r) throw new Error(`sin caja: ${sel}`);
      return r;
    };
    const prev = await caja('[data-testid="prev-week-btn"]');
    const next = await caja('[data-testid="next-week-btn"]');
    const grilla = await caja(".s-agenda");
    const desvio = Math.abs((prev.x + next.x + next.width) / 2 - (grilla.x + grilla.width / 2));
    expect(desvio).toBeLessThanOrEqual(2);

    const hueco = await semanaConHueco(page);
    const texto = (await hueco.textContent()) ?? "";
    const horas = Number(texto.match(/(\d+)\s*h/)?.[1]);
    expect(horas).toBeGreaterThanOrEqual(3);
    const filasAntes = await page.locator(".s-agenda__hora").count();

    await hueco.click();
    const colapsar = page.locator('button.s-agenda__hueco[aria-expanded="true"]').first();
    await expect(colapsar).toBeVisible();
    await expect(colapsar).toContainText("clic para colapsar");
    await expect(page.locator(".s-agenda__hora")).toHaveCount(filasAntes + horas);

    await colapsar.click();
    await expect(page.locator('button.s-agenda__hueco[aria-expanded="true"]')).toHaveCount(0);
    await expect(page.locator(".s-agenda__hora")).toHaveCount(filasAntes);

    await page.getByTestId("view-day-btn").click();
    await expect(page.getByTestId("today-btn")).toHaveText("Hoy");
    await page.getByTestId("view-month-btn").click();
    await expect(page.getByTestId("today-btn")).toHaveText("Mes");
  });
});
