import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1741 · Studio móvil 2/3: Alumnos B (lista de una línea + hoja de filtros).
 * Se mide la caja real: la lista empieza apenas debajo de las pestañas (los filtros no ocupan alto) y cada
 * alumno es una sola línea de 56 con su estado. Modalidad y Cuota se eligen en la hoja inferior.
 */
const IPHONE = { width: 393, height: 852 };

const caja = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b, "sin caja").not.toBeNull();
  return b!;
};

async function abrirAlumnosMovil(page: Page) {
  await page.setViewportSize(IPHONE);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio/alumnos");
  await expect(page.locator('[data-testid^="gestion-fila-"]').first()).toBeVisible({ timeout: 45_000 });
}

/** Controles a la vista que no miden 44 × 44 (nombre y medida). */
async function tactilesChicos(raiz: Locator): Promise<string[]> {
  const controles = raiz.locator("button:visible, a:visible, input:visible, [role='tab']:visible");
  const chicos: string[] = [];
  for (let i = 0; i < (await controles.count()); i++) {
    const c = controles.nth(i);
    const b = await c.boundingBox();
    if (!b) continue;
    if (b.width < 44 || b.height < 44) {
      const nombre = (await c.getAttribute("aria-label")) ?? (await c.textContent())?.trim() ?? "?";
      chicos.push(`${nombre}: ${Math.round(b.width)}×${Math.round(b.height)}`);
    }
  }
  return chicos;
}

test.describe("Studio móvil · Alumnos B (GOZS-1741) @mobile", () => {
  test("a 393×852: buscador, pestañas y de inmediato la lista de una línea con su estado; los filtros no ocupan alto", async ({ page }) => {
    await abrirAlumnosMovil(page);

    const buscar = page.getByTestId("gestion-buscar");
    await expect(buscar).toBeVisible();
    await expect(page.getByTestId("gestion-filtros-abrir")).toBeVisible();
    // Ni Modalidad ni Cuota en la página: viven en la hoja.
    await expect(page.getByTestId("gestion-modalidad-FUNCIONAL")).toHaveCount(0);
    await expect(page.locator(".s-dir-filtros")).toHaveCount(0);

    // La primera fila arranca pegada a las pestañas.
    const pestanas = await caja(page.getByTestId("gestion-pestanas-estado"));
    const filas = page.locator('[data-testid^="gestion-fila-"]');
    const primera = await caja(filas.first());
    expect(primera.y - (pestanas.y + pestanas.height)).toBeLessThanOrEqual(16);
    // Buscador + pestañas en menos de 140 pt (antes, ~900 px de filtros antes del primer alumno).
    expect(primera.y - (await caja(buscar)).y).toBeLessThanOrEqual(140);

    // Cada alumno, una línea: alto de fila 56, nombre sin segunda línea y un estado a la derecha.
    const n = await filas.count();
    for (let i = 0; i < n; i++) {
      const fila = filas.nth(i);
      const alto = Math.round((await caja(fila)).height);
      expect(alto, `fila ${i}`).toBeGreaterThanOrEqual(56);
      expect(alto, `fila ${i}`).toBeLessThanOrEqual(58);
      await expect(fila.locator(".s-fila__det")).toHaveCount(0);
    }
    expect(await page.getByTestId("gestion-estado").count()).toBeGreaterThan(0);

    // Todo lo tocable de la barra y la lista mide ≥ 44.
    expect(await tactilesChicos(page.locator(".s-alumnos-barra"))).toEqual([]);
    expect(await tactilesChicos(page.getByTestId("gestion-tabla-mobile"))).toEqual([]);
    // Sin scroll horizontal.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Tocar una fila abre la ficha.
    await filas.first().click();
    await expect(page).toHaveURL(/alumno=/, { timeout: 30_000 });
  });

  test("aplico un filtro en la hoja, la cierro: la lista lo refleja y se ve el indicador de filtros activos", async ({ page }) => {
    await abrirAlumnosMovil(page);
    await expect(page.getByTestId("gestion-filtros-activos")).toHaveCount(0);

    await page.getByTestId("gestion-filtros-abrir").click();
    const hoja = page.getByTestId("gestion-filtros-hoja");
    await expect(hoja).toBeVisible();
    // Hoja inferior: pegada al borde de abajo.
    const h = await caja(hoja);
    expect(Math.round(h.y + h.height)).toBeGreaterThanOrEqual(IPHONE.height - 1);
    expect(await tactilesChicos(hoja)).toEqual([]);

    await page.getByTestId("gestion-modalidad-FUNCIONAL").click();
    await expect(page).toHaveURL(/modalidad=FUNCIONAL/);
    await page.getByTestId("gestion-filtros-ver").click();
    await expect(hoja).toBeHidden();

    await expect(page.getByTestId("gestion-filtros-activos")).toHaveText("1");
    await expect(page.getByTestId("gestion-filtros-abrir")).toHaveAttribute("aria-label", "Filtros, 1 activo");

    // «Limpiar» lo quita.
    await page.getByTestId("gestion-filtros-abrir").click();
    await page.getByTestId("gestion-filtros-limpiar").click();
    await expect(page).not.toHaveURL(/modalidad=/);
    await page.getByTestId("gestion-filtros-ver").click();
    await expect(page.getByTestId("gestion-filtros-activos")).toHaveCount(0);
  });

  test("en escritorio no cambia nada: tabla, fichas de Modalidad y Cuota a la vista y sin hoja de filtros", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/alumnos");
    await expect(page.getByTestId("gestion-tabla")).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("gestion-modalidad-FUNCIONAL")).toBeVisible();
    await expect(page.getByTestId("gestion-filtros-abrir")).toHaveCount(0);
    await expect(page.getByTestId("gestion-tabla-mobile")).toHaveCount(0);
  });
});
