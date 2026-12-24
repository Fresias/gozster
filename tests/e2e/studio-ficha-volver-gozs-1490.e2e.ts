import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";
import { buscadorEncabezado, resultadoBuscador } from "./helpers/vidrio";

/**
 * GOZS-1490 · Botón «Volver» visible en la cabecera de la ficha del alumno (también en escritorio) que
 * lleva a la pantalla de origen. Con la URL pegada en una pestaña nueva, va al Inicio de Studio.
 */

const volver = (page: Page) => page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn");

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
    // La página que se deja tiene montado y oculto su propio armazón de Cobros (GOZS-1581) y lo suelta al salir:
    // por un momento hay dos filtros en el documento. Cuenta el que se ve, y al final queda uno solo.
    await expect(vencidos.filter({ visible: true })).toHaveAttribute("aria-pressed", "true");
    await expect(vencidos).toHaveCount(1);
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
});
