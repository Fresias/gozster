import { expect, test, type Locator, type Page } from "@playwright/test";
import { claveDia } from "@/lib/clases";
import { abrirStudio, desbordeHorizontal, prepararStudio, type StudioFixturesBundle, type TemaStudio } from "./helpers/studio-v3";
import { pestana, PESTANA_ELEGIDA } from "./helpers/vidrio";

/**
 * Arreglos de la Agenda tras la auditoría del 24 dic 2026: entrenador en el panel, atajos con una ventana
 * abierta, reloj por minuto, «Nueva clase» desde Inicio y formularios que no arrastran lo anterior.
 */

/** Martes: clases de Funcional a las 17:00 y a las 18:00 (60 min) en los datos de prueba. */
const MARTES_1658 = new Date("2026-11-17T16:58:30-03:00");
const CELULAR = { width: 390, height: 844 };

async function abrirAgenda(page: Page, ahora: Date | null = MARTES_1658, tema: TemaStudio = "light"): Promise<StudioFixturesBundle> {
  if (ahora) await page.clock.install({ time: ahora });
  const datos = await prepararStudio(page, tema, ahora ? { fechaRef: ahora } : {});
  await abrirStudio(page, "/studio/agenda");
  await expect(page.getByTestId("class-block-card").first()).toBeVisible({ timeout: 45_000 });
  return datos;
}

const bloque = (page: Page, hora: string): Locator =>
  page.getByRole("button", { name: new RegExp(`, ${hora}, `) }).and(page.getByTestId("class-block-card"));

/** El panel al lado de la grilla. Con vidrio no hay clase elegida de entrada: se elige. */
async function panelDe(page: Page, hora: string): Promise<Locator> {
  const panel = page.getByTestId("class-detail");
  const titulo = panel.getByRole("heading", { level: 2 });
  if ((await panel.count()) === 0 || !(await titulo.textContent())?.includes(hora)) await bloque(page, hora).first().click();
  await expect(titulo).toContainText(hora);
  return panel;
}

const enVista = (page: Page, nombre: string) => expect(pestana(page, nombre)).toHaveAttribute(PESTANA_ELEGIDA, "true");

/** Aprieta los atajos con el foco donde está y comprueba que la Agenda sigue en Semana y en la misma fecha. */
async function atajosSinEfecto(page: Page) {
  const titulo = await page.locator("#agenda-titulo").textContent();
  const subtitulo = await page.locator("#agenda-titulo").locator("..").textContent();
  for (const tecla of ["m", "d", "ArrowRight"]) await page.keyboard.press(tecla);
  await expect(page.getByTestId("month-calendar-grid")).toHaveCount(0);
  await enVista(page, "Semana");
  expect(await page.locator("#agenda-titulo").textContent()).toBe(titulo);
  expect(await page.locator("#agenda-titulo").locator("..").textContent()).toBe(subtitulo);
}

test.describe("Studio · Agenda: arreglos de la auditoría", () => {
  const errores: string[] = [];
  test.beforeEach(({ page }) => {
    errores.length = 0;
    page.on("pageerror", (e) => errores.push(e.message));
  });
  test.afterEach(() => expect(errores, "pageerror inesperados").toEqual([]));

  test("el panel lateral dice quién está a cargo, en Semana y en Día", async ({ page }) => {
    await abrirAgenda(page);
    const panel = await panelDe(page, "17:00");
    await expect(panel.getByTestId("class-detail-coach")).toHaveText(/^Entrenador a cargo: (?!Sin asignar)\S+/);
    await page.keyboard.press("d");
    await enVista(page, "Día");
    const panelDia = await panelDe(page, "17:00");
    await expect(panelDia.getByTestId("class-detail-coach")).toHaveText(/^Entrenador a cargo: (?!Sin asignar)\S+/);
  });

  test("con «Crear clase» o «Anotar» abiertos los atajos no mueven la Agenda; al cerrar vuelven", async ({ page }) => {
    await abrirAgenda(page);
    const panel = await panelDe(page, "17:00");

    await page.getByTestId("create-class-btn").click();
    const crear = page.getByTestId("create-class-dialog");
    await expect(crear).toBeVisible();
    await crear.getByRole("button", { name: "Cancelar" }).focus();
    await atajosSinEfecto(page);
    await crear.getByRole("button", { name: "Cancelar" }).click();
    await expect(crear).toBeHidden();

    await panel.getByTestId("enroll-student-dialog-btn").click();
    const anotar = page.getByTestId("enroll-student-dialog");
    await expect(anotar).toBeVisible();
    await anotar.getByRole("button", { name: "Cancelar" }).focus();
    await atajosSinEfecto(page);
    await anotar.getByRole("button", { name: "Cancelar" }).click();
    await expect(anotar).toBeHidden();

    await page.keyboard.press("m");
    await expect(page.getByTestId("month-calendar-grid")).toBeVisible();
  });

  test("con la hoja de detalle o el menú de cuenta abiertos los atajos tampoco actúan", async ({ page }) => {
    await abrirAgenda(page);
    await page.getByRole("button", { name: "Menú de cuenta" }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await atajosSinEfecto(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await page.setViewportSize(CELULAR);
    await bloque(page, "17:00").first().click();
    const hoja = page.getByTestId("class-detail-sheet");
    await expect(hoja).toBeVisible();
    await atajosSinEfecto(page);
    await page.keyboard.press("Escape");
    await expect(hoja).toBeHidden();
    await page.keyboard.press("m");
    await expect(page.getByTestId("month-calendar-grid")).toBeVisible();
  });

  test("el reloj avanza solo: línea de ahora, «Ausente», «Ahora» y clase finalizada", async ({ page }) => {
    await abrirAgenda(page);
    const panel = await panelDe(page, "17:00");
    const linea = page.locator(".s-agenda .h-0\\.5.bg-primary");
    const ausente = panel.getByTestId("mark-absent-btn").first();
    // La grilla arranca a las 17:00: a las 16:58 todavía no hay línea.
    await expect(ausente).toBeDisabled();

    await page.clock.runFor(2 * 60_000);
    await expect(ausente).toBeEnabled();
    await expect(panel.getByText("Ahora", { exact: true })).toBeVisible();
    await expect(linea).toHaveCount(1);
    const antes = (await linea.boundingBox())!.y;

    await page.clock.runFor(10 * 60_000);
    await expect.poll(async () => Math.round((await linea.boundingBox())!.y - antes)).toBe(12);

    await page.clock.runFor(50 * 60_000);
    await expect(panel.getByText("Ahora", { exact: true })).toHaveCount(0);
    // La clase elegida no se atenúa: se mira con otra elegida.
    await bloque(page, "18:00").first().click();
    await page.clock.runFor(1_000);
    await expect(bloque(page, "17:00").first()).toHaveAttribute("data-estado", "pasada");
  });

  test("un minuto que pasa no redibuja la grilla, y con la pestaña oculta no corre", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __formatos: number };
      w.__formatos = 0;
      const original = Intl.DateTimeFormat.prototype.formatToParts;
      Intl.DateTimeFormat.prototype.formatToParts = function (...args) {
        w.__formatos += 1;
        return original.apply(this, args);
      };
    });
    await abrirAgenda(page, new Date("2026-11-17T17:10:30-03:00"));
    const linea = page.locator(".s-agenda .h-0\\.5.bg-primary");
    await expect(linea).toHaveCount(1);
    const formatos = () => page.evaluate(() => (window as unknown as { __formatos: number }).__formatos);
    const alto = async () => Math.round((await linea.boundingBox())!.y);
    const visibilidad = (estado: "hidden" | "visible") =>
      page.evaluate((e) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => e });
        document.dispatchEvent(new Event("visibilitychange"));
      }, estado);

    await page.clock.runFor(1_000);
    const inicio = await alto();
    const antes = await formatos();
    await page.clock.runFor(60_000);
    await expect.poll(alto).toBeGreaterThan(inicio);
    // Dibujar la semana formatea fechas cientos de veces; mover la línea, unas pocas por cada una de las siete columnas.
    expect((await formatos()) - antes).toBeLessThan(40);

    await visibilidad("hidden");
    const oculta = await alto();
    await page.clock.runFor(20 * 60_000);
    expect(await alto()).toBe(oculta);
    await visibilidad("visible");
    await expect.poll(alto).toBeGreaterThanOrEqual(oculta + 23);
  });

  test("«Nueva clase» desde Inicio abre «Crear clase» una sola vez", async ({ page }) => {
    await prepararStudio(page);
    await abrirStudio(page, "/studio");
    const nueva = page.getByTestId("clases-hoy-nueva");
    const crear = page.getByTestId("create-class-dialog");
    const agenda = page.getByTestId("class-agenda");
    await nueva.click();
    await expect(crear).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/studio\/agenda$/);
    await expect(page.getByTestId("create-class-date")).toHaveValue(claveDia(new Date()));

    // «Atrás» con la ventana abierta: Inicio queda usable y, al volver, la Agenda no la muestra.
    await page.goBack();
    await expect(nueva).toBeVisible();
    await expect(crear).toBeHidden();
    await page.goForward();
    await expect(agenda).toBeVisible();
    await expect(crear).toBeHidden();

    // Con la Agenda ya montada, el pedido vale otra vez. Recargar no lo repite.
    await page.goBack();
    await nueva.click();
    await expect(crear).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(crear).toBeHidden();
    await page.reload();
    await expect(page.getByTestId("class-block-card").first()).toBeVisible({ timeout: 45_000 });
    await expect(crear).toBeHidden();

    // «Ver agenda» sigue siendo solo el enlace.
    await abrirStudio(page, "/studio");
    await page.getByRole("link", { name: "Ver agenda" }).click();
    await expect(agenda).toBeVisible();
    await expect(crear).toBeHidden();
  });

  test("«Crear clase» no conserva la actividad ni la hora de la vez anterior", async ({ page }) => {
    await abrirAgenda(page);
    const crear = page.getByTestId("create-class-dialog");
    await page.getByTestId("create-class-btn").click();
    await page.getByTestId("create-class-activity").selectOption("BOXEO");
    await page.getByTestId("create-class-time").fill("07:15");
    await crear.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Descartar cambios" }).click();
    await expect(crear).toBeHidden();
    await page.getByTestId("create-class-btn").click();
    await expect(page.getByTestId("create-class-activity")).toHaveValue("FUNCIONAL");
    await expect(page.getByTestId("create-class-time")).toHaveValue("18:00");
  });

  test("el motivo de una cancelación que no se hizo no pasa a la clase siguiente", async ({ page }) => {
    await abrirAgenda(page);
    const cancelar = page.getByTestId("cancel-class-dialog");
    await (await panelDe(page, "17:00")).getByTestId("cancel-class-dialog-btn").click();
    await page.getByTestId("cancel-class-reason").fill("Corte de luz en el gimnasio");
    await cancelar.getByRole("button", { name: "Volver" }).click();
    await expect(cancelar).toBeHidden();
    await (await panelDe(page, "18:00")).getByTestId("cancel-class-dialog-btn").click();
    await expect(page.getByTestId("cancel-class-reason")).toHaveValue("");
  });

  test("«Atrás» o «Cancelar» con datos cargados en «Crear clase» piden confirmación; sin datos, no", async ({ page }) => {
    await prepararStudio(page);
    await abrirStudio(page, "/studio");
    const nueva = page.getByTestId("clases-hoy-nueva");
    const crear = page.getByTestId("create-class-dialog");
    const hora = page.getByTestId("create-class-time");
    const confirmar = page.getByRole("alertdialog").or(page.getByRole("dialog")).filter({ hasText: "¿Descartar los cambios?" });
    await nueva.click();
    await expect(crear).toBeVisible({ timeout: 30_000 });
    await hora.fill("07:15");

    // «Atrás»: pregunta, y seguir editando conserva lo cargado. Un segundo «Atrás» vuelve a preguntar.
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => window.history.back());
      await expect(confirmar).toBeVisible();
      await confirmar.getByRole("button", { name: "Seguir editando" }).click();
      await expect(confirmar).toBeHidden();
      await expect(crear).toBeVisible();
      await expect(hora).toHaveValue("07:15");
    }

    // «Cancelar» pregunta igual; descartar deja al coach en la Agenda, y «Atrás» lo lleva a Inicio.
    await crear.getByRole("button", { name: "Cancelar", exact: true }).click();
    await confirmar.getByRole("button", { name: "Descartar cambios" }).click();
    await expect(crear).toBeHidden();
    await expect(page).toHaveURL(/\/studio\/agenda$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/studio$/);

    // Descartar desde «Atrás» sí sale de la Agenda, y la ventana vuelve limpia.
    await nueva.click();
    await expect(hora).toHaveValue("18:00");
    await hora.fill("08:30");
    await page.evaluate(() => window.history.back());
    await confirmar.getByRole("button", { name: "Descartar cambios" }).click();
    await expect(page).toHaveURL(/\/studio$/);
    await expect(nueva).toBeVisible();

    await nueva.click();
    await expect(crear).toBeVisible();
    await crear.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(confirmar).toBeHidden();
    await expect(crear).toBeHidden();
  });

  test("Ctrl, Cmd o Alt con una letra o una flecha no mueven la Agenda", async ({ page }) => {
    await abrirAgenda(page);
    for (const tecla of ["Control+m", "Meta+d", "Alt+m", "Control+ArrowRight"]) {
      const libre = await page.evaluate((t) => {
        const [mod, key] = t.split("+") as [string, string];
        return window.dispatchEvent(
          new KeyboardEvent("keydown", { key, cancelable: true, ctrlKey: mod === "Control", metaKey: mod === "Meta", altKey: mod === "Alt" }),
        );
      }, tecla);
      expect(libre, `${tecla} queda para el navegador`).toBe(true);
    }
    await enVista(page, "Semana");
    await expect(page.locator("#agenda-titulo").locator("..")).toContainText("semana 47");
  });

  test("la hoja de detalle escribe la fecha como el resto de Studio", async ({ page }) => {
    await abrirAgenda(page);
    await page.setViewportSize(CELULAR);
    await bloque(page, "17:00").first().click();
    const hoja = page.getByTestId("class-detail-sheet");
    await expect(hoja).toContainText("60 min · Martes 17 de noviembre");
    await expect(hoja).not.toContainText("2026-11-17");
  });

  test("en Inicio, «Ahora» pasa solo de una clase de hoy a la siguiente", async ({ page }) => {
    await page.clock.install({ time: MARTES_1658 });
    await prepararStudio(page, "light", { fechaRef: MARTES_1658 });
    await abrirStudio(page, "/studio");
    const filas = page.getByTestId("clase-hoy-card");
    const ahora = (hora: string) => filas.filter({ hasText: hora }).getByText("Ahora", { exact: true });
    await expect(filas).toHaveCount(2);
    await expect(ahora("17:00")).toHaveCount(0);
    await page.clock.runFor(2 * 60_000);
    await expect(ahora("17:00")).toBeVisible();
    await page.clock.runFor(60 * 60_000);
    await expect(ahora("17:00")).toHaveCount(0);
    await expect(ahora("18:00")).toBeVisible();
  });

  for (const tema of ["light", "dark"] as const) {
    test(`en el celular, «Nueva clase» desde Inicio abre la ventana sin desborde (${tema}) @mobile`, async ({ page }) => {
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio");
      await page.getByTestId("clases-hoy-nueva").click();
      await expect(page.getByTestId("create-class-dialog")).toBeVisible({ timeout: 30_000 });
      expect(await desbordeHorizontal(page)).toBe(0);
    });
  }
});
