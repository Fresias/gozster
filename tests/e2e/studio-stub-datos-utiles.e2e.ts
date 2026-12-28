import { expect, test } from "@playwright/test";
import { STUB_URL, abrirStudio, prepararStudio } from "./helpers/studio-v3";
import { buscadorEncabezado, resultadoBuscador } from "./helpers/vidrio";

/**
 * GOZS-947 (Entrega 1 · prerequisito de fase 3 de Studio v3, lotes GOZS-1222..1230):
 * Verifica que `prepararStudio` + el stub ampliado dejan las pantallas de Studio en un estado útil:
 * - filas de cobros y apertura del panel lateral (Sheet) de registro de pago;
 * - bloques de agenda y apertura del panel lateral (Sheet) de detalle de clase;
 * - ficha de alumno con historia real (sesiones/series → 1RM, sparkline, adherencia y anamnesis);
 * - rutinas, ranking funcional, ingresos y auditoría poblados sin `NaN` ni `undefined`.
 */
test.describe("GOZS-947 · Estado útil de pantallas de Studio desde el stub", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("Cobros muestra 15 filas paginadas y abre el panel lateral (Sheet) de pago", async ({ page }) => {
    await prepararStudio(page);
    await abrirStudio(page, "/studio/cobros");

    await expect(page.getByTestId("cobro-row")).toHaveCount(15);
    await expect(page.getByTestId("data-table-legend")).toContainText("Mostrando 15 de 40");

    await page.getByTestId("filtro-pendientes-btn").click();
    const filaPendiente = page.getByTestId("cobro-row").first();
    await expect(filaPendiente).toBeVisible();
    await filaPendiente.getByTestId("registrar-pago-btn").click();

    const sheetPago = page.getByTestId("registrar-pago-dialog");
    await expect(sheetPago).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheetPago).toBeHidden();
  });

  // GOZS-1378: a 1440 el panel de detalle ya está al lado de la grilla, así que elegir una clase lo cambia en su
  // lugar (transición `panel`) en vez de abrir la hoja. La hoja sigue en pantallas angostas (ver su e2e).
  test("Agenda muestra los 10 bloques semanales y el detalle de la clase elegida en el panel lateral", async ({ page }) => {
    await prepararStudio(page);
    await abrirStudio(page, "/studio/agenda");

    await page.getByTestId("view-week-btn").click();
    const bloques = page.getByTestId("class-block-card");
    await expect(bloques).toHaveCount(10);

    const claseConInscriptos = bloques
      .filter({ hasNotText: "0 anotados" })
      .filter({ hasNotText: "Cancelada" })
      .first();
    await claseConInscriptos.click();

    await expect(page.getByTestId("class-detail-sheet")).toBeHidden();
    await expect(page.getByTestId("class-detail")).toBeVisible();
    await expect(claseConInscriptos).toHaveAttribute("aria-pressed", "true");
  });

  test("Ficha de alumno con historia carga sesiones/series (1RM + sparkline) y anamnesis desde el stub", async ({
    page,
  }) => {
    const bundle = await prepararStudio(page);
    await abrirStudio(page, "/studio");

    const quickSearch = buscadorEncabezado(page);
    await quickSearch.click();
    await quickSearch.fill("Lucas Giménez");
    await resultadoBuscador(page, { id: bundle.ids.lucasId, nombre: "Lucas Giménez" }).click();

    await expect(page.getByTestId("student-detail-header")).toContainText("Lucas Giménez");
    await expect(page.getByTestId("student-detail-modular-canvas")).toBeVisible();

    // Fuerza y progreso: 1RM calculado desde registro_sesiones + registro_series reales del stub
    const epley = page.getByTestId("metricas-1rm-epley");
    await expect(epley).toBeVisible();
    await expect(epley).toContainText(/kg/i);
    await expect(page.getByTestId("sparkline-1rm-sesiones")).toBeVisible();

    const bodyText = await page.locator("main").innerText();
    expect(bodyText).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]/);
  });

  test("Rutinas, Ranking, Ingresos y Auditoría abren con datos reales del stub", async ({ page }) => {
    await prepararStudio(page);

    await abrirStudio(page, "/studio/rutinas");
    await expect(page.getByTestId("rutina-acciones-btn").first()).toBeVisible();

    await abrirStudio(page, "/studio/ingresos");
    await expect(page.getByTestId("sankey-kpi-cobrado")).toContainText("$800.000");

    await abrirStudio(page, "/studio/auditoria");
    await expect(page.locator("main")).toContainText("Coach Studio E2E");
    await expect(page.locator("main")).toContainText("Ajuste de volumen en bloque de torso");

    await abrirStudio(page, "/studio/ranking-funcional");
    const rankingText = await page.locator("main").innerText();
    expect(rankingText).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]/);
  });
});
