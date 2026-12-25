import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import {
  STUB,
  abrirRutinaDeAlumna,
  builder,
  conectarBd,
  idDe,
  prepararSesion,
  publicar,
  sembrar,
  tarjetas,
} from "./helpers/qa-constructor";

// GOZS-1486: en las dos búsquedas del constructor (catálogo del clásico y biblioteca del tablero semanal),
// agregar un ejercicio deja el campo vacío y con foco, y en desktop pasar el mouse muestra la vista previa
// sin agregarlo a la rutina. El ranking (nombre exacto primero) lo cubre el spec de Vitest.

const PRESS = "Press de Banca Plano";

async function abrirConstructor(page: Page) {
  const { db } = sembrar();
  await conectarBd(page, db);
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await abrirRutinaDeAlumna(page);
}

test.describe("GOZS-1486: búsqueda de ejercicios del constructor", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB}/__e2e/fixtures`);
  });

  test("clásico: hover muestra la vista previa sin agregar; al agregar la búsqueda queda vacía y con foco", async ({ page }) => {
    await abrirConstructor(page);
    const id = idDe(PRESS);
    const antes = await tarjetas(page).count();

    await builder(page).getByTestId("open-exercise-catalog-btn").click();
    const buscar = page.getByTestId("catalog-search-input");
    await expect(buscar).toBeFocused();
    await buscar.fill("press");

    await page.getByTestId(`catalog-row-${id}`).hover();
    const vista = page.getByTestId("exercise-hover-preview");
    await expect(vista).toBeVisible();
    await expect(vista).toContainText(PRESS);
    await expect(tarjetas(page)).toHaveCount(antes);

    await page.getByTestId(`catalog-add-${id}`).click();
    await expect(page.getByRole("dialog", { name: /Catálogo de ejercicios/ })).toBeHidden();
    await expect(tarjetas(page)).toHaveCount(antes + 1);

    await builder(page).getByTestId("open-exercise-catalog-btn").click();
    await expect(buscar).toHaveValue("");
    await expect(buscar).toBeFocused();
  });

  test("tablero semanal: hover muestra la vista previa sin agregar; al agregar la búsqueda queda vacía y con foco", async ({ page }) => {
    await abrirConstructor(page);
    const id = idDe(PRESS);
    await builder(page).getByTestId("view-mode-board-btn").click();

    const buscar = page.getByTestId("board-catalog-search-input");
    await buscar.fill("press");
    // GOZS-1488: dentro del constructor el tablero dibuja la tarjeta de la vista diaria; se cuenta el contenedor
    const tarjetasTablero = page.locator('[data-testid^="board-exercise-card-"]');
    const antes = await tarjetasTablero.count();

    await page.getByTestId(`board-catalog-item-${id}`).hover();
    const vista = page.getByTestId("exercise-hover-preview");
    await expect(vista).toBeVisible();
    await expect(vista).toContainText(PRESS);
    await expect(tarjetasTablero).toHaveCount(antes);

    await page.getByTestId(`board-catalog-add-${id}`).click();
    await expect(tarjetasTablero).toHaveCount(antes + 1);
    await expect(buscar).toHaveValue("");
    await expect(buscar).toBeFocused();
  });
});
