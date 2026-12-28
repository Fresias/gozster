import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import { abrirRutinaDeAlumna, builder, conectarBd, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";

// Tablero semanal: arrastrar un ejercicio lejos lo movía un solo lugar. Queda donde se suelta, sin partir
// superseries, y con teclado se llega al mismo orden con «Subir orden» y «Bajar orden».

const DIA_1 = ["Press de Banca Plano", "Remo con Barra", "Press Militar", "Dominadas", "Fondos en Paralelas"];
const [PRESS, REMO, MILITAR, DOMINADAS, FONDOS] = DIA_1 as [string, string, string, string, string];

async function abrirTablero(page: Page) {
  // Las cinco tarjetas a la vista: `dragTo` no desplaza la página con el arrastre en curso.
  await page.setViewportSize({ width: 1440, height: 3200 });
  const { db, planAlumnaId } = sembrar();
  await conectarBd(page, db);
  await prepararSesion(page);
  await publicar(page, db);
  await page.goto("/studio/rutinas");
  await esperarSeccionRevelada(page);
  await abrirRutinaDeAlumna(page);
  await builder(page).getByTestId("view-mode-board-btn").click();
  const board = page.getByTestId("routine-builder-weekly-board");
  const nombres = board.locator('[data-testid^="board-exercise-card-"] h4');
  await expect(nombres).toHaveText(DIA_1);
  const tarjeta = (nombre: string) => board.locator('[data-testid^="board-exercise-card-"]').filter({ has: page.locator("h4", { hasText: nombre }) });
  const guardado = () => {
    const dia = db.dias_rutina.filter((d) => d.plan_id === planAlumnaId).sort((a, b) => a.orden - b.orden)[0]!;
    return db.ejercicios_en_rutina.filter((x) => x.dia_id === dia.id).sort((a, b) => a.orden - b.orden);
  };
  return { board, nombres, tarjeta, guardado };
}

/** Toma la tarjeta por su número (#N) y la suelta sobre la cabecera de la otra. */
async function arrastrar(page: Page, t: Awaited<ReturnType<typeof abrirTablero>>, de: string, a: string) {
  await t.tarjeta(de).dragTo(t.tarjeta(a), { sourcePosition: { x: 30, y: 30 }, targetPosition: { x: 30, y: 30 } });
}

test("arrastrar de la 1.ª a la 4.ª tarjeta deja el ejercicio 4.º, y de la última a la 1.ª, 1.º; así se guarda", async ({ page }) => {
  const t = await abrirTablero(page);
  await arrastrar(page, t, PRESS, DOMINADAS);
  await expect(t.nombres).toHaveText([REMO, MILITAR, DOMINADAS, PRESS, FONDOS]);
  await arrastrar(page, t, FONDOS, REMO);
  const final = [FONDOS, REMO, MILITAR, DOMINADAS, PRESS];
  await expect(t.nombres).toHaveText(final);

  await t.board.getByTestId("board-save-plan-btn").click();
  await expect(builder(page)).toBeHidden();
  expect(t.guardado().map((x) => x.notas)).toEqual([
    "Inclinación hacia adelante", "Torso a 45°, sin tirón", "Glúteos apretados", "Rango completo", "Pausa de 1 s en el pecho",
  ]);
});

test("soltar debajo de la última tarjeta lo deja al final", async ({ page }) => {
  const t = await abrirTablero(page);
  await t.tarjeta(REMO).dragTo(t.board.getByTestId("board-add-exercise-btn"), { sourcePosition: { x: 30, y: 30 } });
  await expect(t.nombres).toHaveText([PRESS, MILITAR, DOMINADAS, FONDOS, REMO]);
});

test("mientras se arrastra, solo la tarjeta de destino queda marcada", async ({ page }) => {
  const t = await abrirTablero(page);
  const [origen, destino] = [(await t.tarjeta(PRESS).boundingBox())!, (await t.tarjeta(MILITAR).boundingBox())!];
  await page.mouse.move(origen.x + 30, origen.y + 30);
  await page.mouse.down();
  await page.mouse.move(destino.x + 40, destino.y + 40, { steps: 4 });
  await page.mouse.move(destino.x + 42, destino.y + 44);
  const marcadas = t.board.locator('[data-destino="true"]');
  await expect(marcadas).toHaveCount(1);
  await expect(marcadas.locator("h4")).toHaveText(MILITAR);
  await page.mouse.up();
  await expect(marcadas).toHaveCount(0);
});

test("una superserie no se parte: un suelto la salta entera y uno de sus ejercicios la lleva completa", async ({ page }) => {
  const t = await abrirTablero(page);
  const toggle = (nombre: string) => t.tarjeta(nombre).locator('[data-testid^="superserie-toggle-"]');
  await toggle(MILITAR).click();
  await toggle(DOMINADAS).click();
  await toggle(MILITAR).click();
  await expect(t.nombres).toHaveText(DIA_1);

  await arrastrar(page, t, PRESS, MILITAR);
  await expect(t.nombres).toHaveText([REMO, MILITAR, DOMINADAS, PRESS, FONDOS]);
  await arrastrar(page, t, DOMINADAS, FONDOS);
  await expect(t.nombres).toHaveText([REMO, PRESS, FONDOS, MILITAR, DOMINADAS]);

  await t.board.getByTestId("board-save-plan-btn").click();
  await expect(builder(page)).toBeHidden();
  const filas = t.guardado();
  expect(filas.map((x) => x.es_superserie)).toEqual([false, false, false, true, true]);
  expect(filas[3]!.grupo_superserie).toBe(filas[4]!.grupo_superserie);
});

test("con teclado: «Bajar orden» varias veces seguidas llega al mismo lugar sin perder el foco", async ({ page }) => {
  const t = await abrirTablero(page);
  const bajar = t.board.getByRole("button", { name: `Bajar orden de ${PRESS}` });
  await bajar.focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Enter");
    await expect(bajar).toBeFocused();
  }
  await expect(t.nombres).toHaveText([REMO, MILITAR, DOMINADAS, PRESS, FONDOS]);
});
