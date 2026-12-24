import { expect, test } from "@playwright/test";
import { abrirStudio, controlesBajoMinimo, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1280 · Con dedo, el alta de alumno no tiene controles bajo 44 × 44 px
 * (enlaces de paso, chips de frecuencia, checks) y tocar la etiqueta cambia el valor.
 * Corre en el proyecto `mobile` (hasTouch); en los de mouse no hay nada que afirmar.
 */
test.describe("@multi-viewport Studio · alta de alumno táctil", () => {
  test("ningún control del alta baja de 44 px y la etiqueta alterna el check", async ({ page, hasTouch }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const grueso = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    // El mínimo de 44 px aplica a puntero grueso; el proyecto tablet de Playwright no lo emula.
    test.skip(!hasTouch || !grueso, "Sin puntero grueso no hay mínimo táctil que medir"); // harness-allow: con mouse manda la densidad del Studio
    // En móvil el alta vive en la hoja «Más»; en tablet, en la cabecera.
    const cabecera = page.getByTestId("open-invite-student-btn");
    if (await cabecera.isVisible()) {
      await cabecera.click();
    } else {
      await page.getByRole("button", { name: "Más", exact: true }).tap();
      await page.getByRole("button", { name: "Alta de alumno" }).tap();
    }
    const alta = page.getByRole("dialog", { name: "Alta de alumno" });
    await expect(alta).toBeVisible();
    await expect(page.locator('dialog[data-saliendo="true"]')).toHaveCount(0);
    // La apertura escala el diálogo: se mide recién cuando terminó de animar.
    // Solo las del diálogo: las de una sección montada y oculta (`content-visibility: hidden`, GOZS-1581) no
    // resuelven `finished` hasta que se muestra.
    await alta.evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));

    expect(await controlesBajoMinimo(page, 44)).toEqual([]);

    const check = page.getByTestId("alta-actividad-FUNCIONAL");
    const etiqueta = page.locator("label.s-opcion", { has: check }).first();
    const caja = await etiqueta.boundingBox();
    expect(caja?.height ?? 0).toBeGreaterThanOrEqual(44);

    const antes = await check.isChecked();
    // Toque en el texto de la etiqueta, lejos de la casilla de 18 px.
    await etiqueta.locator(".s-opcion__txt").tap();
    await expect(check).toBeChecked({ checked: !antes });

    // «Beca» es un interruptor de 40 × 24 dentro de una etiqueta de 44 px o más: vale si el borde de esa
    // etiqueta, lejos del dibujo, también lo cambia.
    const beca = page.getByTestId("alta-beca");
    const etiquetaBeca = page.locator("label", { has: beca });
    const area = (await etiquetaBeca.boundingBox())!;
    expect(area.height).toBeGreaterThanOrEqual(44);
    await etiquetaBeca.tap({ position: { x: area.width - 3, y: 3 } });
    await expect(beca).toBeChecked();
    await etiquetaBeca.tap({ position: { x: 3, y: area.height - 3 } });
    await expect(beca).not.toBeChecked();
  });
});
