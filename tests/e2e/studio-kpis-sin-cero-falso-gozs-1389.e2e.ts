import { expect, test, type Page, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

// GOZS-1389: con la respuesta de KPIs demorada, Inicio nunca pinta «$0»/«$ 0»: al volver desde Agenda, el
// último valor conocido ($800.000 del fixture) desde el primer frame. Con la frescura de KPIs, el refresco al
// volver no sale en el momento sino al cumplirse los 30 s: el test adelanta el reloj de la página hasta ahí y
// comprueba lo mismo de siempre con ese refresco retenido.
// GOZS-1560 (OPT-02): los KPIs del primer arranque viajan en `sync_studio` (bloque `kpis_mes`), así que la
// primera carga ya no hace un pedido aparte a `obtener_kpis_negocio`: se comprueba que ese pedido no sale y
// que tampoco hay un «$0» mientras llega `sync_studio`.

const CERO_PESOS = /\$\s?0(?![\d.,])/;

/** Retiene cada pedido de KPIs hasta que el test lo libera (sin esperas por tiempo). */
async function retenerKpis(page: Page) {
  const retenidos: Route[] = [];
  let pedidos = 0;
  await page.route("**/rest/v1/rpc/obtener_kpis_negocio*", (route) => {
    pedidos += 1;
    retenidos.push(route);
  });
  return {
    pedidos: () => pedidos,
    liberar: async () => {
      for (const r of retenidos.splice(0)) await r.continue();
    },
  };
}

test.describe("GOZS-1389 · Studio: KPIs de Inicio sin «$0» falso", () => {
  test("Inicio → Agenda → Inicio con KPIs demorados: nunca aparece «$ 0»", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.clock.install();
    const kpis = await retenerKpis(page);
    await abrirStudio(page, "/studio");

    const strip = page.getByTestId("business-kpi-strip");
    const cobrado = page.getByTestId("kpi-ingresos");
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });

    // Primera carga: el valor llega en `sync_studio`, sin pedido aparte y sin pasar por «$0».
    await expect(page.getByTestId("kpi-ingresos-total")).toHaveText("$800.000");
    expect(kpis.pedidos()).toBe(0);
    expect(await strip.innerText()).not.toMatch(CERO_PESOS);
    await expect(cobrado).toBeVisible();

    // Agenda → Inicio con el refresco retenido: el último valor conocido se ve al instante.
    const nav = page.getByRole("navigation", { name: "Navegación Coach Studio" });
    await nav.getByRole("link", { name: "Agenda", exact: true }).click();
    await expect(page.locator("main").getByTestId("class-agenda")).toBeVisible({ timeout: 30_000 });
    const pedidosAntes = kpis.pedidos();
    await nav.getByRole("link", { name: "Inicio", exact: true }).click();

    await expect(page.getByTestId("kpi-ingresos-total")).toHaveText("$800.000");
    // Recién leídos, no se vuelven a pedir al volver; se revalidan al vencer la frescura.
    expect(kpis.pedidos()).toBe(pedidosAntes);
    await page.clock.fastForward(30_000);
    await expect.poll(kpis.pedidos).toBeGreaterThan(pedidosAntes);
    // El refresco sigue retenido: el valor no se cayó a 0 ni a hueco mientras tanto.
    await expect(cobrado.getByTestId("kpi-cargando")).toHaveCount(0);
    expect(await strip.innerText()).not.toMatch(CERO_PESOS);

    await kpis.liberar();
    await expect(page.getByTestId("kpi-ingresos-total")).toHaveText("$800.000");
    expect(await strip.innerText()).not.toMatch(CERO_PESOS);
  });
});
