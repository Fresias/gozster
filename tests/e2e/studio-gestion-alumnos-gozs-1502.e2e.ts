import { expect, test } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1502 · El botón «Alumnos» de Studio abre la Gestión de alumnos (`/studio/alumnos`): listado con
 * filtros de estado, modalidad y pago, paginado con `vista_alumnos`. Tocar un alumno abre su ficha y
 * «Volver» trae el listado con los filtros intactos.
 */

test.describe("GOZS-1502 · Gestión de alumnos", () => {
  test("«Alumnos» abre la gestión; con «Debe» solo hay cuotas vencidas; Volver conserva los filtros", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");

    await page.getByRole("link", { name: /^Alumnos/ }).first().click();
    await expect(page).toHaveURL(/\/studio\/alumnos$/, { timeout: 30_000 });
    const gestion = page.getByTestId("gestion-alumnos");
    await expect(gestion).toBeVisible({ timeout: 30_000 });
    await expect(gestion.locator('[data-testid^="gestion-fila-"]').first()).toBeVisible({ timeout: 30_000 });

    await page.getByTestId("gestion-pago-debe").click();
    await expect(page).toHaveURL(/\/studio\/alumnos\?pago=debe$/);
    const filas = gestion.locator('[data-testid^="gestion-fila-"]');
    await expect(filas.first()).toBeVisible({ timeout: 30_000 });
    const n = await filas.count();
    for (let i = 0; i < n; i++) await expect(filas.nth(i).getByTestId("gestion-cuota")).toHaveText("Vencida");

    const nombre = (await filas.first().locator(".s-persona__nombre").textContent())?.trim() ?? "";
    await filas.first().click();
    await expect(page.getByTestId("student-detail-header")).toContainText(nombre, { timeout: 30_000 });

    await page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn").click();
    await expect(page).toHaveURL(/\/studio\/alumnos\?pago=debe$/, { timeout: 30_000 });
    await expect(page.getByTestId("gestion-pago-debe")).toHaveAttribute("aria-pressed", "true");
    await expect(gestion.locator('[data-testid^="gestion-fila-"]')).toHaveCount(n);
  });

  test("GOZS-1672: cambiar de chip de pago pide solo la lista y no cambia Activos / Inactivos / Bajas", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/alumnos");
    const gestion = page.getByTestId("gestion-alumnos");
    await expect(gestion.locator('[data-testid^="gestion-fila-"]').first()).toBeVisible({ timeout: 30_000 });
    const pestanas = page.getByTestId("gestion-pestanas-estado");
    await expect(page.getByTestId("gestion-tab-bajas")).toHaveText(/\d/);
    const antes = await pestanas.innerText();

    const pedidos: string[] = [];
    page.on("request", (r) => {
      const rpc = /\/rpc\/(vista_alumnos|contar_alumnos)/.exec(r.url())?.[1];
      if (rpc && r.method() === "POST") pedidos.push(rpc);
    });
    const respuesta = page.waitForResponse((r) => r.url().includes("/rpc/vista_alumnos") && r.request().method() === "POST");
    await page.getByTestId("gestion-pago-debe").click();
    await respuesta;
    await expect(gestion.getByTestId("gestion-cuota").first()).toHaveText("Vencida");
    expect(pedidos).toEqual(["vista_alumnos"]);
    expect(await pestanas.innerText()).toBe(antes);
  });

  test("las pestañas Activos / Inactivos / Bajas piden su lista y quedan en la URL", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/alumnos?estado=bajas");
    await expect(page.getByTestId("gestion-alumnos")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("gestion-tab-inactivos").click();
    await expect(page).toHaveURL(/\/studio\/alumnos\?estado=inactivos$/);
    await page.getByTestId("gestion-tab-activos").click();
    await expect(page).toHaveURL(/\/studio\/alumnos$/);
    await expect(page.locator('[data-testid^="gestion-fila-"]').first()).toBeVisible({ timeout: 30_000 });
  });
});
