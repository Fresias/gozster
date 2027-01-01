/**
 * GOZS-1609 — Primera visita a Cobros después de abrir Studio: sin esqueleto, sin ceros falsos y sin volver a pedir
 * lo que `sync_studio` ya trajo (KPIs del mes y planes). Antes: 9 lecturas, esqueleto hasta los pagos, otro en la
 * tabla hasta las cuotas y «0 pagos este mes» mientras tanto.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

const h1 = (page: Page) => page.locator("main h1:visible");
const previa = (page: Page) => page.getByTestId("cobros-previa-kpis");

/** Lecturas a Supabase por ruta, separadas en arranque y Cobros. */
function contarLecturas(page: Page) {
  const lecturas = { arranque: [] as string[], cobros: [] as string[] };
  let tramo: keyof typeof lecturas = "arranque";
  page.on("request", (req) => {
    const { pathname } = new URL(req.url());
    if (pathname.startsWith("/rest/v1/") && req.method() !== "OPTIONS") lecturas[tramo].push(pathname.slice("/rest/v1/".length));
  });
  return { lecturas, entrarACobros: () => (tramo = "cobros") };
}

/** Retiene los pagos para mirar lo que se ve mientras Cobros lee. */
async function retenerPagos(page: Page): Promise<() => void> {
  let soltar: () => void = () => {};
  const retenidos = new Promise<void>((r) => (soltar = r));
  await page.route("**/rest/v1/rpc/vista_pagos*", async (route) => {
    await retenidos;
    await route.fallback();
  });
  return soltar;
}

async function abrirInicio(page: Page) {
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

test.describe("GOZS-1609 · primera visita a Cobros", () => {
  test("GIVEN Studio recién abierto WHEN entra a Cobros THEN ve los importes de `sync_studio` sin esqueleto, con 8 lecturas, y al registrar un pago se actualizan", async ({ page }) => {
    await prepararStudio(page);
    const { lecturas, entrarACobros } = contarLecturas(page);
    const soltarPagos = await retenerPagos(page);
    await abrirInicio(page);
    // Ningún RPC nuevo en el arranque: ni pagos, ni ingresos, ni KPIs.
    expect(lecturas.arranque.filter((l) => l.startsWith("rpc/")).sort()).toEqual(["rpc/bandeja_chat", "rpc/sync_studio"]);
    expect(lecturas.arranque).not.toContain("cobros");

    entrarACobros();
    await page.getByTestId("sidebar-cobros-link").click();
    await expect(h1(page)).toHaveText(/^Cobros$/);
    await expect(previa(page)).toBeVisible();
    await expect(previa(page)).toContainText("$800.000");
    await expect(previa(page)).not.toContainText(/\b0\b/);
    await expect(page.locator("main .s-esq:visible")).toHaveCount(0);

    // Desde que llegan los datos hasta la tabla tampoco aparece el esqueleto del panel.
    await page.evaluate(() => {
      const w = window as unknown as { __esqueletos: number };
      w.__esqueletos = 0;
      new MutationObserver(() => {
        if (document.querySelector("[data-testid=cobros-panel] .s-esq")) w.__esqueletos += 1;
      }).observe(document.body, { childList: true, subtree: true });
    });
    soltarPagos();
    await expect(page.getByTestId("cobros-kpis")).toBeVisible();
    await expect(page.locator("[data-contratacion-id]:visible").first()).toBeVisible();
    // Las tarjetas ya estaban a la vista: no se vuelven a fundir al entrar el panel.
    const entradas = await page.getByTestId("cobros-kpis").evaluate((grilla) =>
      Array.from(grilla.children, (tarjeta) => getComputedStyle(tarjeta).animationName),
    );
    expect(entradas).toEqual(["none", "none", "none", "none"]);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => (window as unknown as { __esqueletos: number }).__esqueletos)).toBe(0);
    expect(lecturas.cobros.sort()).toEqual([
      "alumno_actividades",
      "cobros", // impagas
      "cobros", // pagadas
      "contrataciones",
      "pagos", // GOZS-1885: «Cobros por confirmar» (pedidos informados, solo el head coach)
      "perfiles",
      "rpc/kpi_ingresos_mensuales",
      "rpc/vista_pagos",
    ]);

    // Un cobro cambia el importe que se veía desde la primera pintura.
    const cobrado = page.getByTestId("kpi-ingresos-mes");
    await expect(cobrado).toContainText("$800.000");
    await page.getByTestId("registrar-pago-btn").locator("visible=true").first().click();
    await page.getByTestId("confirmar-pago-submit-btn").click();
    await expect(cobrado).not.toContainText("$800.000");
    await expect(cobrado).toContainText(/\$8\d\d\.\d{3}/);
  });

  test("GIVEN un entrenador sin acceso financiero WHEN entra a Cobros THEN la primera pintura enmascara los importes", async ({ page }) => {
    const { fixtures } = await prepararStudio(page, "light", { rol: "ENTRENADOR" });
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
      data: { ...fixtures, perfil: { ...(fixtures.perfil as object), acceso_financiero: false } },
    });
    const soltarPagos = await retenerPagos(page);
    await abrirInicio(page);
    await page.getByTestId("sidebar-cobros-link").click();
    await expect(previa(page)).toBeVisible();
    await expect(previa(page).getByTestId("monto-oculto")).toHaveCount(4);
    await expect(page.locator("main")).not.toContainText("$");

    soltarPagos();
    await expect(page.getByTestId("cobros-kpis")).toBeVisible();
    // `innerText`: el formulario de planes (cerrado) tiene «$» en sus rótulos, sin importes.
    expect(await page.getByTestId("cobros-panel").innerText()).not.toContain("$");
  });
});
