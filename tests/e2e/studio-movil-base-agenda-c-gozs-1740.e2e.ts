import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1740 · Studio móvil 1/3: base común (cabecera de 48 pt, acción flotante, barra de 72 pt) + Agenda C.
 * Se mide la caja real (getBoundingClientRect), no las clases: una regla de Tailwind o de v3 puede pisar a otra.
 * Chromium no emula la zona segura del iPhone: `env(safe-area-inset-*)` vale 0, así que se compara contra el
 * relleno que la cabecera calcula de esa zona (48 + relleno superior).
 */
const IPHONE = { width: 393, height: 852 };

const caja = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b, "sin caja").not.toBeNull();
  return b!;
};

async function abrirAgendaMovil(page: Page) {
  await page.setViewportSize(IPHONE);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio/agenda");
  await expect(page.getByTestId("agenda-lista-semana")).toBeVisible({ timeout: 45_000 });
}

/** Controles a la vista que no miden 44 × 44 (nombre y medida). */
async function tactilesChicos(page: Page, raiz: Locator): Promise<string[]> {
  const controles = raiz.locator("button:visible, a:visible, [role='button']:visible, [role='tab']:visible");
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

test.describe("Studio móvil · base común + Agenda C (GOZS-1740) @mobile", () => {
  test("Agenda a 393×852: lista por día con nombre y hora completos, un solo control de rango y cabecera de 48 pt sin H1", async ({ page }) => {
    await abrirAgendaMovil(page);

    // Cabecera: 48 pt + zona segura, con el resumen de la semana debajo del título.
    const cab = page.getByTestId("studio-mobile-header");
    const relleno = await cab.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
    expect(Math.round((await caja(cab)).height)).toBe(48 + Math.round(relleno));
    await expect(cab).toContainText("Agenda");
    await expect(page.getByTestId("studio-mobile-header-resumen")).toHaveText(/^\d+ ?\w*–\d+ \w{3} · \d+ clases?$/);
    // Sin H1 repetido a la vista (queda para lectores de pantalla).
    // El H1 queda dentro de una caja de 1 px recortada: se mide la caja, no el título que recorta.
    const titulo = await caja(page.locator("main .s-pag-cab__txt").filter({ has: page.locator("h1") }));
    expect(titulo.height).toBeLessThanOrEqual(1);

    // Un solo control de rango, en una fila.
    await expect(page.getByTestId("week-selector")).toHaveCount(1);
    await expect(page.getByTestId("today-btn")).toHaveCount(0);

    // Clases agrupadas por día: nombre y hora sin cortar.
    const filas = page.getByTestId("class-block-card");
    expect(await filas.count()).toBeGreaterThan(0);
    for (let i = 0; i < (await filas.count()); i++) {
      const cortado = await filas.nth(i).evaluate((el) =>
        [".s-agenda-lista__nombre", ".s-agenda-lista__hora"].some((s) => {
          const t = el.querySelector<HTMLElement>(s);
          return !t || t.scrollWidth > t.clientWidth + 1;
        }),
      );
      expect(cortado, `fila ${i} cortada`).toBe(false);
    }
    // Siete días cubiertos: grupos con clases + líneas de días vacíos.
    expect(await page.locator(".s-agenda-lista__dia, .s-agenda-lista__vacio").count()).toBeGreaterThan(0);

    // Tocar una fila abre la hoja de detalle, como el bloque de la grilla.
    await filas.first().click();
    await expect(page.getByTestId("class-detail-sheet")).toBeVisible();
  });

  test("en Agenda y Alumnos: acción principal flotante de 52 pt, barra inferior de 72 pt y objetivos ≥ 44 pt", async ({ page }) => {
    await abrirAgendaMovil(page);
    const barra = page.getByTestId("studio-mobile-bottom-nav");

    for (const [ruta, testId] of [
      ["/studio/agenda", "create-class-btn"],
      ["/studio/alumnos", "gestion-alta-alumno"],
    ] as const) {
      if (ruta !== "/studio/agenda") await abrirStudio(page, ruta);
      const accion = page.getByTestId(testId);
      await expect(accion).toBeVisible({ timeout: 45_000 });
      const b = await caja(accion);
      const nav = await caja(barra);
      expect(Math.round(nav.height), `${ruta}: barra`).toBe(72);
      expect(Math.round(b.height), `${ruta}: acción`).toBe(52);
      // Flotante: abajo a la derecha, encima de la barra, y no se mueve con el scroll.
      expect(IPHONE.width - (b.x + b.width)).toBeLessThanOrEqual(24);
      expect(b.y + b.height).toBeLessThanOrEqual(nav.y);
      await page.mouse.wheel(0, 600);
      await expect.poll(async () => Math.round((await caja(accion)).y)).toBe(Math.round(b.y));

      // Ítems de la barra ≥ 48 de alto; todo lo tocable de la cabecera, la barra y la acción ≥ 44.
      const items = barra.locator("a, button");
      for (let i = 0; i < (await items.count()); i++) {
        expect((await caja(items.nth(i))).height, `${ruta}: ítem ${i}`).toBeGreaterThanOrEqual(48);
      }
      for (const raiz of [page.getByTestId("studio-mobile-header"), barra, accion.locator("..")]) {
        expect(await tactilesChicos(page, raiz), ruta).toEqual([]);
      }
    }
    // En Agenda, también el control de rango y las filas de clase.
    await abrirStudio(page, "/studio/agenda");
    await expect(page.getByTestId("agenda-lista-semana")).toBeVisible({ timeout: 45_000 });
    expect(await tactilesChicos(page, page.getByTestId("week-selector"))).toEqual([]);
    expect(await tactilesChicos(page, page.getByTestId("agenda-lista-semana"))).toEqual([]);
  });

  test("en escritorio no cambia nada: grilla semanal, botón «Semana» y «Nueva clase» en el flujo", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/agenda");
    await expect(page.getByTestId("class-block-card").first()).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId("agenda-lista-semana")).toHaveCount(0);
    expect(await page.locator(".s-agenda__hora").count()).toBeGreaterThan(0);
    await expect(page.getByTestId("today-btn")).toHaveText("Semana");
    await expect(page.locator("main h1")).toBeVisible();
    const posicion = await page.getByTestId("create-class-btn").evaluate((el) => getComputedStyle(el.parentElement!).display);
    expect(posicion).toBe("contents");
    await expect(page.getByTestId("studio-mobile-header")).toBeHidden();
  });
});
