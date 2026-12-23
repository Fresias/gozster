import { expect, test, type Locator, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { abrirRutinaDeAlumna, builder, conectarBd, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";
import { buscadorEncabezado } from "./helpers/vidrio";

// GOZS-1489: en el constructor, al hacer scroll, la búsqueda de alumno del encabezado de Studio se va con la página
// y la búsqueda de ejercicios queda a la vista. Trampa: con la búsqueda fija, el catálogo y la ficha de un ejercicio
// no quedan tapados ni tapan sus botones (escritorio 1366×768).

test.use({ viewport: { width: 1366, height: 768 } });

const ALTO = 768;

/** Qué parte del elemento está dentro de la ventana (0 = nada, 1 = entero). */
async function enVentana(loc: Locator): Promise<number> {
  return loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const visible = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
    return r.height > 0 ? visible / r.height : 0;
  });
}

async function alFondo(page: Page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
}

/** Cada botón visible de la ventana recibe el clic en su centro (no lo tapa la barra fija ni nada de la página). */
async function botonesDeVentanaLibres(ventana: Locator) {
  const libres = await ventana.evaluate((dlg) =>
    [...dlg.querySelectorAll("button")]
      .filter((b) => b.getBoundingClientRect().height > 0)
      .map((b) => {
        const r = b.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const dentro = y >= 0 && y <= window.innerHeight;
        const arriba = dentro ? document.elementFromPoint(x, y) : null;
        return { texto: (b.textContent || b.getAttribute("aria-label") || "").trim(), dentro, libre: !dentro || dlg.contains(arriba) };
      }),
  );
  expect(libres.length).toBeGreaterThan(0);
  for (const b of libres) expect(b.libre, `«${b.texto}» no queda tapado por la página`).toBe(true);
}

async function abrirConstructor(page: Page) {
  const { db } = sembrar();
  await conectarBd(page, db);
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await abrirRutinaDeAlumna(page);
}

test.describe("GOZS-1489 · búsqueda de ejercicios fija en el constructor", () => {
  test("constructor clásico: al bajar, la búsqueda de alumno se va y el acceso a ejercicios queda a la vista", async ({ page }) => {
    await abrirConstructor(page);
    const alumno = buscadorEncabezado(page);
    const ejercicios = builder(page).getByTestId("builder-exercise-search-bar");
    expect(await enVentana(alumno)).toBe(1);

    await alFondo(page);
    expect(await enVentana(alumno), "la búsqueda de alumno no sigue al scroll").toBe(0);
    expect(await enVentana(ejercicios), "la barra de ejercicios sigue a la vista").toBe(1);
    const btn = ejercicios.getByTestId("open-exercise-catalog-btn");
    expect(await enVentana(btn)).toBe(1);

    // Trampa 1: con la barra fija, el catálogo se abre encima y sus botones reciben el clic.
    await btn.click();
    const catalogo = page.getByRole("dialog", { name: /Catálogo de ejercicios/ });
    await expect(catalogo).toBeVisible();
    await botonesDeVentanaLibres(catalogo);
    await page.keyboard.press("Escape");
    await expect(catalogo).toBeHidden();

    // Trampa 2: la ficha de un ejercicio (Ver técnica) tampoco queda tapada por la barra fija.
    const tecnica = builder(page).locator('[data-testid^="preview-btn-"]').last();
    await tecnica.scrollIntoViewIfNeeded();
    await tecnica.click();
    const ficha = page.getByRole("dialog").last();
    await expect(ficha).toBeVisible();
    await botonesDeVentanaLibres(ficha);
  });

  test("tablero semanal: al bajar, la búsqueda de la biblioteca y sus resultados quedan a la vista", async ({ page }) => {
    await abrirConstructor(page);
    await builder(page).getByTestId("view-mode-board-btn").click();
    const tablero = page.getByTestId("routine-builder-weekly-board");
    await expect(tablero).toBeVisible();
    const alumno = buscadorEncabezado(page);
    const busqueda = tablero.getByTestId("board-catalog-search-input");

    await alFondo(page);
    expect(await enVentana(alumno), "la búsqueda de alumno no sigue al scroll").toBe(0);
    expect(await enVentana(busqueda), "la búsqueda de ejercicios sigue a la vista").toBe(1);

    // Trampa: el panel de resultados no se corta abajo (la lista se desplaza adentro). Arriba puede correrse unos
    // píxeles al final del tablero, cuando la rejilla que lo contiene termina; la búsqueda sigue entera.
    const panel = tablero.getByTestId("board-catalog-panel");
    const caja = await panel.boundingBox();
    expect(caja!.y + caja!.height).toBeLessThanOrEqual(ALTO);
    await busqueda.fill("press");
    const primero = panel.locator('[data-testid^="board-catalog-add-"]').first();
    await expect(primero).toBeVisible();
    expect(await enVentana(primero)).toBe(1);
  });
});
