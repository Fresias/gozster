import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * Los destinos de la barra lateral (y del riel de vidrio) son enlaces de verdad: se abren en otra pestaña,
 * navegan una sola vez y no pierden el foco del teclado al cambiar de sección. Vale igual en los dos modos.
 */
const lateral = (page: Page) => page.locator("aside.s-lado");

/** Cuenta los cambios de URL que hace la página (History API), que es por donde navegan Next y Studio. */
async function contarNavegaciones(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const w = window as unknown as { __rutas: string[] };
    w.__rutas = [];
    const original = history.pushState.bind(history);
    history.pushState = (datos, titulo, url) => {
      w.__rutas.push(new URL(String(url), location.href).pathname);
      original(datos, titulo, url);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __rutas: string[] }).__rutas);
}

test.describe("Studio · destinos de la barra lateral", () => {
  test.beforeEach(async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  });

  test("cada destino es un enlace con su dirección y el de la sección abierta es la página actual", async ({ page }) => {
    const direcciones = await lateral(page)
      .getByRole("link")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href")));
    for (const ruta of ["/studio", "/studio/alumnos", "/studio/rutinas", "/studio/ejercicios", "/studio/agenda", "/studio/ranking-funcional", "/studio/cobros", "/studio/dashboard", "/studio/documentacion", "/studio/auditoria", "/athlete"]) {
      expect(direcciones, ruta).toContain(ruta);
    }
    await expect(lateral(page).locator('[aria-current="page"]')).toHaveCount(1);
    await expect(lateral(page).locator('[aria-current="page"]')).toHaveAttribute("href", "/studio");
  });

  for (const [testId, ruta] of [
    ["sidebar-cobros-link", "/studio/cobros"], // sección cliente: la cambia el armazón
    ["sidebar-metricas-link", "/studio/dashboard"], // pasa por el router de Next
  ] as const) {
    test(`Ctrl/⌘ + clic en ${ruta} abre otra pestaña y esta no se mueve; el clic simple navega una sola vez`, async ({ page, context }) => {
      const rutas = await contarNavegaciones(page);
      const [otra] = await Promise.all([
        context.waitForEvent("page"),
        page.getByTestId(testId).click({ modifiers: ["ControlOrMeta"] }),
      ]);
      await otra.waitForURL(`**${ruta}`);
      await otra.close();
      expect(new URL(page.url()).pathname).toBe("/studio");
      expect(await rutas()).toEqual([]);

      await page.getByTestId(testId).click();
      await page.waitForURL(`**${ruta}`);
      await expect(page.locator("main h1").filter({ visible: true }).first()).toBeVisible();
      await expect(page.getByTestId(testId)).toHaveAttribute("aria-current", "page");
      expect(await rutas()).toEqual([ruta]);
    });
  }

  test("con el teclado: Enter cambia de sección y el foco se queda en el destino", async ({ page }) => {
    const cobros = page.getByTestId("sidebar-cobros-link");
    await cobros.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL("**/studio/cobros");
    await expect(page.getByTestId("cobros-kpis")).toBeVisible({ timeout: 30_000 });
    await expect(cobros).toBeFocused();
    await page.goBack();
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    await expect(cobros).toBeFocused();
  });
});
