import { expect, test, type Page } from "@playwright/test";
import { LUCIA_ID, prepararEntorno, STUB_URL } from "./helpers/athlete-v7-recetas";

// GOZS-1883 · flujo 1 (Athlete, móvil): hoja «¿Qué días vas a entrenar?» (GOZS-1854, #1302):
// guarda, persiste al recargar y, sin conexión, queda en cola y se envía al volver la señal.

async function abrirInicio(page: Page) {
  await prepararEntorno(page, { tema: "light" });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
}

async function filaEnServidor(page: Page) {
  const r = await page.request.get(`${STUB_URL}/rest/v1/alumno_dias_entreno?alumno_id=eq.${LUCIA_ID}`);
  return (await r.json()) as { dias: number[]; hora: string }[];
}

test.describe("@mobile GOZS-1883 · Athlete: días de entrenamiento", () => {
  test.afterEach(async ({ context, request }) => {
    await context.setOffline(false).catch(() => {});
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("elige días, guarda, y persiste al recargar", async ({ page }) => {
    await abrirInicio(page);
    const entrada = page.getByTestId("dias-entreno-entrada");
    await expect(entrada).toContainText("¿Qué días vas a entrenar?");
    await entrada.click();
    await expect(page.getByTestId("dias-entreno-contenido")).toBeVisible();

    await page.getByTestId("dias-entreno-dia-1").click();
    await page.getByTestId("dias-entreno-dia-3").click();
    await page.getByTestId("dias-entreno-dia-5").click();
    await expect(page.getByTestId("dias-entreno-dia-3")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("dias-entreno-guardar")).toHaveText("Guardar mis días");
    await page.getByTestId("dias-entreno-guardar").click();
    await expect(page.getByTestId("dias-entreno-ok")).toContainText("Tu coach ya los ve");

    await expect.poll(async () => (await filaEnServidor(page))[0]?.dias, { timeout: 15_000 }).toEqual([1, 3, 5]);

    await page.reload();
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("dias-entreno-entrada")).toContainText("Tus días de entrenamiento");
    await page.getByTestId("dias-entreno-entrada").click();
    for (const d of [1, 3, 5]) await expect(page.getByTestId(`dias-entreno-dia-${d}`)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("dias-entreno-dia-2")).toHaveAttribute("aria-pressed", "false");
  });

  test("sin conexión: queda en cola y se envía al volver la señal", async ({ page }) => {
    await abrirInicio(page);
    await page.getByTestId("dias-entreno-entrada").click();
    await page.getByTestId("dias-entreno-dia-2").click();
    await page.getByTestId("dias-entreno-dia-4").click();
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.getByTestId("dias-entreno-guardar").click();
    await expect(page.getByTestId("dias-entreno-novedad")).toContainText("Lo enviamos cuando vuelva la señal");
    expect(await filaEnServidor(page)).toHaveLength(0);

    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(async () => (await filaEnServidor(page))[0]?.dias, { timeout: 20_000 }).toEqual([2, 4]);
  });
});
