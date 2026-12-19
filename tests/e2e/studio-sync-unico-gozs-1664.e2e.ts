/**
 * GOZS-1664: al cargar `/studio` el navegador pide `sync_studio` como mucho 2 veces (en producción
 * salían 15). Cuenta las peticiones a `/rest/v1/rpc/sync_studio` en carga fría, en recarga con
 * snapshot y al cambiar de sección con foco de pestaña en el medio, sobre `next start` y el stub.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

function contarSync(page: Page): { total: () => number; reiniciar: () => void } {
  let n = 0;
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.endsWith("/rpc/sync_studio")) n += 1;
  });
  return { total: () => n, reiniciar: () => (n = 0) };
}

/** Deja correr los efectos diferidos (idle, catálogo, chat) antes de contar. */
async function asentar(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
}

test.describe("GOZS-1664 · sync_studio único al cargar /studio", () => {
  test("carga fría, recarga caliente y cambio de sección: ≤ 2 sync_studio cada una", async ({ page }) => {
    await prepararStudio(page, "light");
    const sync = contarSync(page);

    await abrirStudio(page, "/studio");
    await asentar(page);
    const fria = sync.total();

    sync.reiniciar();
    await page.reload();
    await page.locator("main").first().waitFor({ state: "visible" });
    await asentar(page);
    const caliente = sync.total();

    sync.reiniciar();
    // Foco de la pestaña y cambio de sección en la misma ventana: se juntan en un solo viaje.
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.locator('a[href="/studio/dashboard"]').first().click();
    await page.waitForURL("**/studio/dashboard");
    await asentar(page);
    await page.locator('a[href="/studio"]').first().click();
    await page.waitForURL(/\/studio$/);
    await asentar(page);
    const navegacion = sync.total();

    test.info().annotations.push({
      type: "sync_studio",
      description: `fría=${fria} caliente=${caliente} foco+navegación=${navegacion}`,
    });
    expect(fria).toBeGreaterThanOrEqual(1);
    expect(fria).toBeLessThanOrEqual(2);
    expect(caliente).toBeLessThanOrEqual(2);
    expect(navegacion).toBeLessThanOrEqual(1);
  });
});
