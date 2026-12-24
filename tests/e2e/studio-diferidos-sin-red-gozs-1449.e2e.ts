import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1449 (T-25) · Un módulo diferido cuyo chunk no baja (sin red) deja un estado claro y se recupera
 * al volver la red, sin recargar.
 *
 * Se bloquea solo el chunk del módulo diferido: se reconoce por su contenido (una marca que no está en
 * ningún otro chunk). El service worker (`public/sw.js`) atiende `/_next/static`; se bloquea para que
 * `page.route` vea los pedidos.
 */
test.use({ serviceWorkers: "block" });

/** Corta los chunks de JS que contienen `marca` mientras `estado.sinRed` sea true. */
async function cortarChunk(page: Page, marca: string, estado: { sinRed: boolean; cortados: number }) {
  await page.route(/\/_next\/static\/chunks\/.+\.js/, async (route) => {
    const respuesta = await route.fetch();
    const cuerpo = await respuesta.text();
    if (estado.sinRed && cuerpo.includes(marca)) {
      estado.cortados++;
      await route.abort("internetdisconnected");
      return;
    }
    await route.fulfill({ response: respuesta, body: cuerpo });
  });
}

test.describe("GOZS-1449 · módulos diferidos sin red", () => {
  test("la ficha sin su chunk muestra el error de Studio y «Reintentar» la recupera al volver la red", async ({ page }) => {
    const estado = { sinRed: true, cortados: 0 };
    await cortarChunk(page, "student-detail-header", estado);
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });

    await page
      .getByTestId("alumnos-directory")
      .getByRole("button", { name: "Ver ficha de Cecilia Godoy" })
      .first()
      .click();

    await expect(page.getByTestId("studio-error-boundary")).toBeVisible();
    expect(estado.cortados).toBeGreaterThan(0);

    estado.sinRed = false;
    await page.getByTestId("studio-error-retry-btn").click();

    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");
    await expect(page.getByTestId("studio-error-boundary")).toHaveCount(0);
  });

  test("@mobile «Más» sin su chunk deja el armazón con un aviso y la hoja abre al volver la red", async ({ page }) => {
    const estado = { sinRed: true, cortados: 0 };
    await cortarChunk(page, "s-mas__grupo", estado);
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/agenda");

    const barra = page.getByTestId("studio-mobile-bottom-nav");
    await barra.getByRole("button", { name: "Más" }).click();

    // Por lo que se lee y no por el `data-testid` del aviso: el de vidrio lo dibuja la librería, que no lo lleva.
    const avisos = page.getByTestId("studio-avisos");
    await expect(avisos.getByText("Sin conexión: no pudimos abrir el menú.")).toBeVisible();
    expect(estado.cortados).toBeGreaterThan(0);
    // El armazón y la sección siguen: el error no reemplazó Studio.
    await expect(barra).toBeVisible();
    await expect(page.locator("main.s-pagina")).toBeVisible();

    estado.sinRed = false;
    await avisos.getByRole("button", { name: "Reintentar" }).click();

    const hoja = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Menú de Coach Studio" }) });
    await expect(hoja).toBeVisible();
    await expect(avisos.getByText("Sin conexión: no pudimos abrir el menú.")).toHaveCount(0);
  });
});
