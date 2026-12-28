import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";
import { buscadorEncabezado, resultadoBuscador } from "./helpers/vidrio";

/**
 * GOZS-1490 · Botón «Volver» visible en la cabecera de la ficha del alumno (también en escritorio) que
 * lleva a la pantalla de origen. Con la URL pegada en una pestaña nueva, va al Inicio de Studio.
 */

const volver = (page: Page) => page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn");

const miga = (page: Page) =>
  page.getByRole("navigation", { name: "Ruta de navegación" }).getByRole("button", { name: "Alumnos" });

/** Abre la ficha de Cecilia con el buscador del encabezado (sirve desde cualquier sección). */
async function abrirFichaDesdeBuscador(page: Page, ceciliaId: string) {
  await buscadorEncabezado(page).fill("Cecilia");
  await resultadoBuscador(page, { id: ceciliaId, nombre: "Cecilia Godoy" }).click();
  await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy", { timeout: 30_000 });
  expect(new URL(page.url()).searchParams.get("alumno")).toBe(ceciliaId);
}

test.describe("GOZS-1490 · Volver de la ficha a la pantalla de origen", () => {
  test("desde Cobros con el filtro «Vencidos»: Volver regresa a Cobros con el filtro activo", async ({ page }) => {
    const { ids } = await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/cobros");
    const vencidos = page.getByTestId("filtro-vencidos-btn");
    await vencidos.click();
    await expect(vencidos).toHaveAttribute("aria-pressed", "true");

    await abrirFichaDesdeBuscador(page, ids.ceciliaId);
    await expect(volver(page)).toBeVisible();
    await volver(page).click();

    await expect(page).toHaveURL(/\/studio\/cobros(\?|$)/, { timeout: 30_000 });
    // Al volver, la copia anterior de Cobros queda oculta en el DOM hasta que React la retira: vale la que se ve.
    await expect(vencidos.locator("visible=true")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("student-detail-header")).toHaveCount(0);
  });

  test("desde el Inicio: Volver regresa al Inicio (lista de alumnos, sin ?alumno=)", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const fila = page
      .getByTestId("alumnos-directory")
      .getByRole("button", { name: "Ver ficha de Cecilia Godoy" })
      .first();
    await fila.scrollIntoViewIfNeeded();
    await fila.click();
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");

    await expect(volver(page)).toBeVisible();
    await volver(page).click();

    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 15_000 });
    const url = new URL(page.url());
    expect(url.pathname).toBe("/studio");
    expect(url.searchParams.has("alumno")).toBe(false);
  });

  test("trampa · URL pegada en una pestaña nueva: Volver va al Inicio de Studio, sin salir de la app", async ({ page }) => {
    const { ids } = await prepararStudio(page, "light");
    await abrirStudio(page, `/studio?alumno=${ids.ceciliaId}`);
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy", { timeout: 30_000 });
    // Pestaña nueva: la única entrada anterior del historial es la página en blanco (`about:blank`) con la
    // que arranca la pestaña. Un `history.back()` caería ahí; Volver tiene que quedarse en Studio.

    await expect(volver(page)).toBeVisible();
    await volver(page).click();

    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 15_000 });
    const url = new URL(page.url());
    expect(url.protocol).not.toBe("about:");
    expect(url.pathname).toBe("/studio");
    expect(url.searchParams.has("alumno")).toBe(false);
  });

  for (const salida of ["miga", "volver"] as const) {
    test(`desde Alumnos con filtros y la lista desplazada: con ${salida === "miga" ? "la miga «Alumnos»" : "«Volver»"} queda como estaba`, async ({ page }) => {
      // Ventana baja: la lista de prueba es corta y tiene que haber algo para desplazar.
      await page.setViewportSize({ width: 1440, height: 480 });
      await prepararStudio(page, "light");
      await abrirStudio(page, "/studio/alumnos?modalidad=FUNCIONAL");
      const filas = page.getByTestId("gestion-tabla").locator("tbody tr");
      await expect(filas.first()).toBeVisible({ timeout: 30_000 });
      await filas.last().scrollIntoViewIfNeeded();
      // Cuenta la posición del momento del clic: Playwright puede volver a desplazar antes de hacerlo (GOZS-1385).
      await page.evaluate(() => {
        addEventListener("click", () => ((window as unknown as { __scrollClic: number }).__scrollClic = scrollY), { capture: true, once: true });
      });
      await filas.last().click();
      const antes = await page.evaluate(() => Math.round((window as unknown as { __scrollClic: number }).__scrollClic));
      expect(antes).toBeGreaterThan(0);
      await expect(page.getByTestId("student-detail-header")).toBeVisible({ timeout: 30_000 });

      if (salida === "miga") await miga(page).click();
      else await volver(page).click();

      await expect(page).toHaveURL(/\/studio\/alumnos\?modalidad=FUNCIONAL$/, { timeout: 30_000 });
      await expect(filas.first()).toBeAttached();
      await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(antes);
    });
  }

  test("abierta desde Inicio, la miga «Alumnos» va a Alumnos y no a Inicio", async ({ page }) => {
    const { ids } = await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await abrirFichaDesdeBuscador(page, ids.ceciliaId);
    await miga(page).click();
    await expect(page).toHaveURL(/\/studio\/alumnos$/, { timeout: 30_000 });
    await expect(page.getByTestId("gestion-alumnos")).toBeVisible();
  });
});
