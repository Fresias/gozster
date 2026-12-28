import { expect, test, type Locator, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { abrirRutinaDeAlumna, builder, conectarBd, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";

// GOZS-1488: (1) toda la celda numérica del constructor (reps en modo tiempo, series, descanso) responde al
// click, no solo los 64 px de la izquierda; (2) el Tablero Semanal tiene las mismas acciones que la vista
// diaria y escribe en el mismo estado.

async function abrirConstructor(page: Page) {
  const { db } = sembrar();
  await conectarBd(page, db);
  const guardados: any[] = [];
  // Registrada después de conectarBd: corre primero, anota el payload y deja seguir al emulador de BD.
  await page.route("**/rest/v1/rpc/guardar_rutina_con_arbol", async (route) => {
    guardados.push(route.request().postDataJSON().p_payload);
    await route.fallback();
  });
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await abrirRutinaDeAlumna(page);
  return { m: builder(page), guardados };
}

/** Marco del NumberField (`.s-numero`): es lo que se ve como celda, más ancho que el input de adentro. */
const marco = (input: Locator) => input.locator("xpath=..");

/** Click real cerca del borde derecho de la celda (el marco o el input) y devuelve el data-testid enfocado. */
async function clickBordeDerecho(page: Page, celda: Locator) {
  // Al centro: abajo queda la barra fija de guardado, que taparía la celda
  await celda.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = (await celda.boundingBox())!;
  // `click` con posición espera a que la celda esté quieta (la fila se reacomoda al cambiar Reps/Tiempo)
  await celda.click({ position: { x: box.width - 6, y: box.height / 2 } });
  return page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null);
}

test("GOZS-1488: click en el borde derecho de la celda de reps/tiempo, series y descanso activa la edición", async ({ page }) => {
  const { m } = await abrirConstructor(page);
  // Reps en modo texto
  expect(await clickBordeDerecho(page, m.getByTestId("exercise-reps-input").first())).toBe("exercise-reps-input");
  // Reps en modo tiempo: la celda es un NumberField (marco ancho + input)
  await m.locator('[data-testid^="medicion-tiempo-"]').first().click();
  expect(await clickBordeDerecho(page, marco(m.getByTestId("exercise-time-input").first()))).toBe("exercise-time-input");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("45");
  await expect(m.getByTestId("exercise-time-input").first()).toHaveValue("45");
  // Series y descanso usan el mismo campo
  expect(await clickBordeDerecho(page, marco(m.getByTestId("exercise-series-input").first()))).toBe("exercise-series-input");
  expect(await clickBordeDerecho(page, marco(m.getByTestId("exercise-rest-input").first()))).toBe("exercise-rest-input");
});

test("GOZS-1488: el Tablero Semanal tiene las acciones de la vista diaria", async ({ page }) => {
  const { m } = await abrirConstructor(page);
  const primera = m.locator('[data-testid^="unilateral-toggle-"]').first();
  const id = (await primera.getAttribute("data-testid"))!.replace("unilateral-toggle-", "");

  await m.getByTestId("view-mode-board-btn").click();
  const board = page.getByTestId("routine-builder-weekly-board");
  await expect(board).toBeVisible();
  const tarjeta = board.getByTestId(`board-exercise-card-${id}`);
  for (const testId of [
    `unilateral-toggle-${id}`,
    `medicion-reps-${id}`,
    `medicion-tiempo-${id}`,
    `preview-btn-${id}`,
    `builder-quick-swap-btn-${id}`,
    `superserie-toggle-${id}`,
    `btn-tipo-serie-warmup-${id}`,
    `btn-tipo-serie-dropset-${id}`,
    `tempo-active-checkbox-${id}`,
    `tempo-input-${id}`,
    `tempo-toggle-${id}`,
    `force-rpe-checkbox-${id}`,
    "exercise-series-input",
    "exercise-reps-input",
    "exercise-rest-input",
    "exercise-rpe-input",
  ]) {
    await expect(tarjeta.getByTestId(testId), testId).toBeVisible();
  }
  const nombre = (await tarjeta.locator("h4").innerText()).trim();
  await expect(tarjeta.getByRole("textbox", { name: `Notas de ${nombre}` })).toBeVisible();
  await expect(tarjeta.getByRole("button", { name: `Subir orden de ${nombre}` })).toBeVisible();
  await expect(tarjeta.getByRole("button", { name: `Bajar orden de ${nombre}` })).toBeVisible();
  await expect(tarjeta.getByRole("button", { name: `Eliminar ${nombre}` })).toBeVisible();

  // Acciones de plan y de día de la vista diaria
  await expect(board.getByTestId("routine-tags-selector")).toBeVisible();
  await expect(board.getByPlaceholder("Ej.: Enfocarse en sobrecarga progresiva y control excéntrico")).toBeVisible();
  await expect(board.getByTestId("move-day-up")).toBeVisible();
  await expect(board.getByTestId("move-day-down")).toBeVisible();

  // "Añadir ejercicio" abre el mismo catálogo que la vista diaria y agrega al día
  const antes = await board.locator('[data-testid^="board-exercise-card-"]').count();
  await board.getByTestId("board-add-exercise-btn").click();
  const catalogo = page.getByRole("dialog", { name: /Catálogo de ejercicios/ });
  await expect(catalogo).toBeVisible();
  await catalogo.getByTestId("catalog-search-input").fill("Curl de Bíceps");
  await catalogo.locator('[data-testid^="catalog-add-"]').first().click();
  await expect(catalogo).toBeHidden();
  await expect(board.locator('[data-testid^="board-exercise-card-"]')).toHaveCount(antes + 1);
});

test("GOZS-1488 (trampa): unilateral desde el tablero persiste al volver a la diaria y guardar", async ({ page }) => {
  const { m, guardados } = await abrirConstructor(page);
  const primera = m.locator('[data-testid^="unilateral-toggle-"]').first();
  const id = (await primera.getAttribute("data-testid"))!.replace("unilateral-toggle-", "");
  await expect(primera).toHaveText(/Bilateral/);

  await m.getByTestId("view-mode-board-btn").click();
  const board = page.getByTestId("routine-builder-weekly-board");
  await board.getByTestId(`unilateral-toggle-${id}`).click();
  await expect(board.getByTestId(`unilateral-toggle-${id}`)).toHaveText(/Unilateral/);

  await board.getByTestId("board-switch-to-classic").click();
  await expect(m.getByTestId(`unilateral-toggle-${id}`)).toHaveText(/Unilateral/);
  await m.getByTestId("save-routine-to-supabase-btn").click();
  await expect(m.getByTestId("save-routine-success")).toBeVisible();

  expect(guardados).toHaveLength(1);
  const ejercicio = guardados[0].dias[0].ejercicios[0];
  expect(ejercicio.es_unilateral).toBe(true);
  expect(guardados[0].dias.flatMap((d: any) => d.ejercicios).filter((x: any) => x.es_unilateral)).toHaveLength(1);
});
