import { expect, test, type Page } from "@playwright/test";
import { STUB_URL, abrirStudio, prepararStudio } from "./helpers/studio-v3";

// Dos fallas del recorrido de Studio. Ninguna se veía en las pruebas de componente: una depende de React
// Compiler (solo corre en el build) y la otra, del foco y el desplazamiento del navegador.

async function conMorososActivos(page: Page) {
  const { fixtures } = await prepararStudio(page);
  const datos = fixtures as unknown as { alumnos: { estado_membresia: string }[] };
  for (const a of datos.alumnos) a.estado_membresia = "ACTIVA";
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: datos });
}

/** Cuadros de la entrada: cuánto corre la animación y dónde queda el panel de verdad. */
async function grabarEntrada(page: Page, testId: string) {
  await page.evaluate((id) => {
    const cuadros: { corrido: number; x: number }[] = [];
    (window as unknown as { cuadros: typeof cuadros }).cuadros = cuadros;
    const paso = () => {
      const panel = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (panel?.getAnimations().length) {
        cuadros.push({ corrido: new DOMMatrix(getComputedStyle(panel).transform).m41, x: panel.getBoundingClientRect().x });
      }
      requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  }, testId);
}

test("«Renovar» desde Ingresos cobra ahí mismo y la hoja entra deslizándose", async ({ page }) => {
  await conMorososActivos(page);
  await abrirStudio(page, "/studio/ingresos");
  const vencidas = page.getByTestId("ingresos-vencida");
  await expect(vencidas).toHaveCount(5);
  await grabarEntrada(page, "ingresos-registrar-pago");
  await vencidas.first().getByRole("button", { name: /^Renovar cuota/ }).click();

  const hoja = page.getByTestId("ingresos-registrar-pago");
  await expect(hoja.getByRole("heading", { name: "Registrar pago" })).toBeVisible();
  await expect.poll(() => hoja.evaluate((el) => el.getAnimations().length)).toBe(0);
  await expect(page).toHaveURL(/\/studio\/ingresos$/);
  await expect(vencidas).toHaveCount(5);

  // El panel tiene que estar donde dice la animación: si el velo se desplaza, queda quieto en su lugar final.
  const cuadros = await page.evaluate(() => (window as unknown as { cuadros: { corrido: number; x: number }[] }).cuadros);
  const final = (await hoja.boundingBox())!.x;
  const entrando = cuadros.filter((c) => c.corrido > 20);
  expect(entrando.length).toBeGreaterThan(0);
  for (const c of entrando) expect(Math.abs(c.x - (final + c.corrido))).toBeLessThan(2);

  await page.getByTestId("ingresos-pago-confirmar").click();
  await expect(hoja).toBeHidden();
  await expect(vencidas).toHaveCount(4);
  await expect(page).toHaveURL(/\/studio\/ingresos$/);
});

test("Ranking: el récord guardado aparece en la tabla sin cambiar de pantalla", async ({ page }) => {
  await prepararStudio(page);
  await abrirStudio(page, "/studio/ranking-funcional");
  await page.getByTestId("add-student-select").selectOption({ index: 1 });
  await page.getByTestId("add-student-btn").click();
  const fila = page.locator('[data-testid^="student-row-"]').first();
  const id = (await fila.getAttribute("data-testid"))!.replace("student-row-", "");
  await page.getByTestId(`input-peso-corporal-${id}`).fill("80");
  await page.getByTestId(`input-pr-peso-${id}`).fill("50");
  await page.getByTestId(`save-pr-btn-${id}`).click();

  const tabla = page.getByTestId("ranking-funcional-view").locator("table").filter({ hasText: /ratio relativo/i });
  await expect(tabla.getByText("50 kg")).toBeVisible();
  await expect(tabla.getByText("0,63×")).toBeVisible();

  // Con otro ejercicio la fila arranca vacía: lo guardado era del anterior.
  await page.getByTestId("ejercicio-select").click();
  await page.getByTestId("ejercicio-combobox-dropdown").locator('[role="option"][aria-selected="false"]').nth(2).click();
  await expect(page.getByTestId(`input-pr-peso-${id}`)).toHaveValue("");
  await expect(page.getByTestId(`save-pr-btn-${id}`)).toHaveAttribute("data-state", "guardar");
});
