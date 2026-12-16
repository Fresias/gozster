/**
 * ADR-007 T03 (GOZS-1540) — Navegación instantánea en Coach Studio (0 `_rsc`).
 *
 * Verifica `Inicio -> Rutinas` usando únicamente el `@playwright/test` instalado (Ponytail, sin `@next/playwright`)
 * contra `tests/e2e/supabase-stub.mjs`:
 *   - 0 peticiones `_rsc` durante la transición tras el precalentado del armazón (`partialPrefetching: true`).
 *   - UI destino pintada sin pantalla en blanco ni esqueleto de carga, en < 500 ms.
 */

import { expect, test, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const esRsc = (req: Request) => req.url().includes("_rsc=") || req.headers()["rsc"] === "1";

const esCascaraPrecalentadaRutinas = (req: Request) =>
  req.url().includes("/studio/rutinas") &&
  Boolean(req.headers()["rsc"]) &&
  req.headers()["next-router-prefetch"] !== undefined &&
  !req.headers()["next-router-segment-prefetch"];

test.describe("ADR-007 T03 · Navegación instantánea en Coach Studio (0 _rsc)", () => {
  test("Inicio -> Rutinas transiciona con 0 peticiones _rsc y sin pantalla en blanco (< 500 ms)", async ({ page }) => {
    const rscUrls: string[] = [];

    await prepararStudio(page, "light");
    const precalentado = page.waitForResponse((res) => esCascaraPrecalentadaRutinas(res.request()), {
      timeout: 15_000,
    });
    await abrirStudio(page, "/studio");
    await precalentado;

    const linkRutinas = page
      .getByRole("navigation", { name: "Navegación Coach Studio" })
      .getByRole("link", { name: "Rutinas", exact: true });
    await expect(linkRutinas).toBeVisible();

    page.on("request", (req) => {
      if (esRsc(req)) {
        rscUrls.push(req.url());
      }
    });

    await linkRutinas.hover();

    const t0 = Date.now();
    await linkRutinas.click();
    await page.waitForURL("**/studio/rutinas");
    const elapsedMs = Date.now() - t0;

    await expect(page.locator("main h1").first()).toBeVisible();
    await expect(page.locator("main h1").first()).toContainText(/rutinas/i);
    await expect(page.getByTestId("studio-loading-skeleton")).toHaveCount(0);

    test.info().annotations.push({
      type: "medida",
      description: `Inicio -> Rutinas: url=${elapsedMs} ms, _rsc=${rscUrls.length}`,
    });

    expect(rscUrls).toEqual([]);
    expect(elapsedMs).toBeLessThan(500);
  });
});
