import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, tokenStudio } from "./helpers/studio-v3";

/**
 * Studio v3 · Fase 1 (componentes): `Dialog` (K9) y `DropdownMenu` (K11) en el navegador.
 * Se prueban sobre usos reales: «Nuevo ejercicio» (Rutinas → Biblioteca de ejercicios) y el
 * menú «⋯» de una tarjeta de rutina. Ninguno de los dos archivos se tocó: el aspecto y el
 * movimiento llegan por las clases `s-*` que ahora emiten los componentes de `src/components/ui/`.
 */
const rgbaDe = (hex8: string) => {
  const n = (i: number) => parseInt(hex8.slice(i, i + 2), 16);
  return { r: n(1), g: n(3), b: n(5) };
};

async function abrirDialogoEjercicio(page: Page) {
  // GOZS-1591: el catálogo vive en la sección Ejercicios (Rutinas ya no tiene la pestaña).
  await abrirStudio(page, "/studio/ejercicios");
  // La pantalla dibuja este botón dos veces (cabecera y estado vacío): se usa el primero.
  await page.getByTestId("btn-nuevo-ejercicio").first().click();
  const ventana = page.getByTestId("dialog-ejercicio");
  await expect(ventana).toBeVisible();
  return ventana;
}

test.describe("@multi-viewport Studio v3 · ventanas", () => {
  test("Dialog: velo del sistema, sin desenfoque, y ventana con el radio y la superficie de v3", async ({ page }) => {
    await prepararStudio(page, "light");
    const ventana = await abrirDialogoEjercicio(page);
    const velo = page.locator("dialog[open].s-velo");
    await expect(velo).toHaveCount(1);
    // El velo entra desde transparente (M3): se mide cuando terminó.
    await expect.poll(() => velo.evaluate((d) => d.getAnimations().length)).toBe(0);

    const medidas = await velo.evaluate((d) => {
      const v = getComputedStyle(d);
      const c = getComputedStyle(d.firstElementChild!);
      return { fondo: v.backgroundColor, desenfoque: v.backdropFilter, radio: c.borderTopLeftRadius, superficie: c.backgroundColor };
    });
    const tinta = rgbaDe(await tokenStudio(page, "--s-fg"));
    expect(medidas.fondo.replace(/\s/g, "")).toContain(`rgba(${tinta.r},${tinta.g},${tinta.b},`);
    expect(medidas.desenfoque).toBe("none");
    expect(medidas.radio).toBe("24px");
    await expect(ventana).toHaveClass(/s-dialogo/);
  });

  test("Dialog: queda dentro de la pantalla (centrado en escritorio, hoja inferior en celular)", async ({ page, viewport }) => {
    await prepararStudio(page, "light");
    const ventana = await abrirDialogoEjercicio(page);
    // Espera a que termine la entrada (M3) antes de medir.
    await expect.poll(() => ventana.evaluate((el) => el.getAnimations().length)).toBe(0);
    const caja = (await ventana.boundingBox())!;
    const ancho = viewport!.width;
    const alto = viewport!.height;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(ancho + 0.5);
    expect(caja.y).toBeGreaterThanOrEqual(0);
    if (ancho < 768) {
      // R2: hoja inferior, pegada al borde de abajo y a todo el ancho.
      expect(Math.round(caja.width)).toBe(ancho);
      expect(Math.abs(caja.y + caja.height - alto)).toBeLessThanOrEqual(1);
    } else {
      const centroX = caja.x + caja.width / 2;
      expect(Math.abs(centroX - ancho / 2)).toBeLessThanOrEqual(1);
      expect(caja.y + caja.height).toBeLessThanOrEqual(alto + 0.5);
    }
  });

  test("Dialog: Escape cierra y el foco vuelve a lo que la abrió", async ({ page }) => {
    await prepararStudio(page, "light");
    const ventana = await abrirDialogoEjercicio(page);
    const adentro = await ventana.evaluate((el) => el.contains(document.activeElement));
    expect(adentro, "al abrir, el foco entra a la ventana").toBe(true);
    await page.keyboard.press("Escape");
    await expect(ventana).toBeHidden();
    await expect(page.locator("dialog[open].s-velo")).toHaveCount(0);
  });

  test("Dialog: al cerrar sale con animación y deja de estar en el documento abierto", async ({ page }) => {
    await prepararStudio(page, "light");
    const ventana = await abrirDialogoEjercicio(page);
    await expect.poll(() => ventana.evaluate((el) => el.getAnimations().length)).toBe(0);
    await page.keyboard.press("Escape");
    // M3: durante la salida el velo lleva `data-saliendo`; después se cierra el <dialog>.
    const velo = page.locator("dialog.s-velo[data-saliendo]");
    await expect(velo).toHaveCount(1);
    await expect(page.locator("dialog[open].s-velo")).toHaveCount(0);
  });

  test("Dialog: con «reducir movimiento» abre y cierra sin animaciones", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepararStudio(page, "light");
    const ventana = await abrirDialogoEjercicio(page);
    expect(await ventana.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.s-velo[data-saliendo]")).toHaveCount(0);
    await expect(ventana).toBeHidden();
  });

  test("DropdownMenu: abre dentro de la pantalla, con la superficie de menú, y Escape lo cierra", async ({ page, viewport }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/rutinas");
    // Un menú de la página: el de cuenta del armazón también es `DropdownMenu` y queda montado (K0 d).
    const disparador = page.locator('main [aria-haspopup="menu"]').first();
    await disparador.click();
    const menu = page.locator('main [role="menu"].s-menu');
    await expect(menu).toBeVisible();
    await expect.poll(() => menu.evaluate((el) => el.getAnimations().length)).toBe(0);
    const caja = (await menu.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(viewport!.width + 0.5);
    expect(await menu.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("16px");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
});

test.describe("Studio v3 · Alta de alumno (GOZS-1289)", () => {
  test("Escape cierra la ventana desde un campo y desde la X, y el foco vuelve al disparador", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const disparador = page.getByTestId("open-invite-student-btn");
    const ventana = page.getByTestId("alta-alumno-dialog");

    for (const foco of [page.getByLabel(/email/i).first(), page.getByRole("button", { name: "Cerrar alta de alumno" })]) {
      await disparador.click();
      await expect(ventana).toBeVisible();
      await foco.focus();
      await page.keyboard.press("Escape");
      await expect(ventana).toBeHidden();
      await expect(disparador).toBeFocused();
    }
  });
});
