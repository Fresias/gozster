import { expect, test, type Page } from "@playwright/test";
import {
  abrirStudio,
  medirAnimaciones,
  medirPresionado,
  perfilMovimiento,
  prepararStudio,
  tokenMovimiento,
  type MedidaMovimiento,
} from "./helpers/studio-v3";

/**
 * Studio v3 · movimiento sobre la app (04-MOVIMIENTO.md).
 *
 * Los valores esperados se leen de los tokens en el momento, resueltos por el navegador en el
 * perfil de velocidad activo (`data-motion`): si cambia el perfil, la prueba sigue valiendo. Lo que afirma es que cada ventana usa el token que dice el
 * catálogo, con la curva real del navegador, y que con «reducir movimiento» no pasa nada:
 * ni al abrir, ni al cerrar, ni al presionar.
 */

const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

const token = tokenMovimiento;

const de = (lista: MedidaMovimiento[], nombre: string) => lista.find((m) => m.nombre === nombre);

async function abrirBiblioteca(page: Page) {
  await abrirStudio(page, "/studio/rutinas");
  await page.getByRole("tab", { name: /Biblioteca de Ejercicios/i }).click();
  await expect(page.getByTestId("btn-nuevo-ejercicio").first()).toBeVisible();
}

const ABRIR_DIALOGO = `document.querySelector('[data-testid="btn-nuevo-ejercicio"]').click();`;
const CERRAR_DIALOGO = `document.querySelector("dialog[open] .s-dialogo__cerrar").click();`;
const ABRIR_MENU = `document.querySelector('[data-testid="rutina-acciones-btn"]').click();`;
// `main`: el menú de cuenta del armazón (K0 d) queda montado y oculto en la capa; acá se mide el de la página.
const CERRAR_MENU = `document.querySelector('main [role="menu"].s-menu').dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));`;
const quieto = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));

test.describe("@multi-viewport Studio v3 · movimiento", () => {
  test("perfil de velocidad: Studio corre en «base» y el código espera lo que dura la salida en ese perfil", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirBiblioteca(page);
    const { perfil, escala } = await perfilMovimiento(page);
    expect(perfil).toBe("base");
    expect(escala).toBe(1.3);
    // Lo que escala sigue al perfil; la respuesta inmediata no.
    expect((await token(page, "--s-mo-espacial")).ms).toBeCloseTo(500 * escala, 1);
    expect((await token(page, "--s-d-velo-sale")).ms).toBeCloseTo(250 * escala, 1);
    expect((await token(page, "--s-d-menu-sale")).ms).toBeCloseTo(150 * escala, 1);
    expect((await token(page, "--s-d-presion")).ms).toBe(120);
    expect((await token(page, "--s-mo-efecto-rapido")).ms).toBe(150);
    // El diálogo sigue en el documento con data-saliendo hasta que termina el velo, y después se va.
    await page.getByTestId("btn-nuevo-ejercicio").first().click();
    await expect(page.locator("dialog[open].s-velo")).toBeVisible();
    await quieto(page, "dialog[open].s-velo");
    const sale = await medirAnimaciones(page, CERRAR_DIALOGO, "dialog.s-velo[data-saliendo]");
    const masLarga = Math.max(...sale.map((m) => m.duracionMs + m.retrasoMs));
    expect(masLarga).toBeCloseTo((await token(page, "--s-d-velo-sale")).ms, 1);
    await expect(page.locator("dialog.s-velo[data-saliendo]")).toHaveCount(0);
  });

  test("diálogo: el velo entra con efecto lento y el panel con resorte; salen más rápido de lo que entran", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirBiblioteca(page);
    const entra = await medirAnimaciones(page, ABRIR_DIALOGO, "dialog[open].s-velo");
    const efectoLento = await token(page, "--s-mo-efecto-lento");
    const veloEntra = de(entra, "s-velo-entra")!;
    expect(veloEntra.duracionMs).toBeCloseTo(efectoLento.ms, 1);
    expect(norm(veloEntra.curva)).toBe(efectoLento.curva);
    // El panel entra con una curva de la familia espacial: centrado (escritorio) u hoja inferior (celular)
    const panelEntra = entra.find((m) => m.sobre.includes(".s-dialogo") && m.tipo === "animacion")!;
    const espacial = await token(page, "--s-mo-espacial");
    expect(panelEntra.duracionMs).toBeCloseTo(espacial.ms, 1);

    await quieto(page, "dialog[open].s-velo");
    const sale = await medirAnimaciones(page, CERRAR_DIALOGO, "dialog.s-velo[data-saliendo]");
    const acelera = await token(page, "--s-ease-sale");
    const panelSale = sale.find((m) => m.sobre.includes(".s-dialogo") && m.tipo === "animacion")!;
    expect(norm(panelSale.curva)).toBe(acelera.curva);
    expect(panelSale.relleno).toBe("forwards");
    expect(panelSale.duracionMs).toBeLessThan(panelEntra.duracionMs);
    expect(de(sale, "s-velo-sale")!.duracionMs).toBeCloseTo((await token(page, "--s-d-velo-sale")).ms, 1);
    await expect(page.locator("dialog[open].s-velo")).toBeHidden();
  });

  test("menú: entra con resorte rápido y sale acelerando", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/rutinas");
    await expect(page.getByTestId("rutina-acciones-btn").first()).toBeVisible();
    const entra = de(await medirAnimaciones(page, ABRIR_MENU, 'main [role="menu"].s-menu'), "s-menu-entra")!;
    const rapido = await token(page, "--s-mo-espacial-rapido");
    expect(entra.duracionMs).toBeCloseTo(rapido.ms, 1);
    expect(norm(entra.curva)).toBe(rapido.curva);

    await quieto(page, 'main [role="menu"].s-menu');
    const sale = de(await medirAnimaciones(page, CERRAR_MENU, 'main [role="menu"].s-menu[data-saliendo]'), "s-menu-sale")!;
    const menuSale = await token(page, "--s-mo-menu-sale");
    expect(sale.duracionMs).toBeCloseTo(menuSale.ms, 1);
    expect(norm(sale.curva)).toBe((await token(page, "--s-ease-sale")).curva);
    await expect(page.locator('main [role="menu"].s-menu')).toBeHidden();
  });

  test("presionar un botón lo hace ceder: se achica y cambia de radio", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirBiblioteca(page);
    const texto = await medirPresionado(page, '[data-testid="btn-nuevo-ejercicio"]');
    expect(texto.reposo.transform).toBe("none");
    expect(texto.presionado.transform).toBe("matrix(0.97, 0, 0, 0.97, 0, 0)");
    expect(texto.presionado.radio).not.toBe(texto.reposo.radio);
    expect(texto.transicion.duracion).toBe(`${(await token(page, "--s-d-presion")).ms / 1000}s`);
    expect(norm(texto.transicion.curva)).toBe((await token(page, "--s-ease-std")).curva);
  });

  test.describe("con «reducir movimiento»", () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await prepararStudio(page, "light");
    });

    test("presionar no cambia ni la forma ni el tamaño (botón de texto y botón de ícono)", async ({ page }) => {
      await abrirBiblioteca(page);
      const texto = await medirPresionado(page, '[data-testid="btn-nuevo-ejercicio"]');
      expect(texto.presionado).toEqual(texto.reposo);
      await page.getByTestId("btn-nuevo-ejercicio").first().click();
      await expect(page.locator("dialog[open].s-velo")).toBeVisible();
      const icono = await medirPresionado(page, "dialog[open] .s-dialogo__cerrar");
      expect(icono.presionado).toEqual(icono.reposo);
    });

    test("abrir y cerrar un diálogo y un menú no deja ninguna animación ni transición", async ({ page }) => {
      await abrirStudio(page, "/studio/rutinas");
      await expect(page.getByTestId("rutina-acciones-btn").first()).toBeVisible();
      expect(await medirAnimaciones(page, ABRIR_MENU, 'main [role="menu"].s-menu')).toEqual([]);
      expect(await medirAnimaciones(page, CERRAR_MENU, "body")).toEqual([]);
      await expect(page.locator('main [role="menu"].s-menu')).toBeHidden();

      await page.getByRole("tab", { name: /Biblioteca de Ejercicios/i }).click();
      await expect(page.getByTestId("btn-nuevo-ejercicio").first()).toBeVisible();
      expect(await medirAnimaciones(page, ABRIR_DIALOGO, "dialog[open].s-velo")).toEqual([]);
      expect(await medirAnimaciones(page, CERRAR_DIALOGO, "body")).toEqual([]);
      await expect(page.locator("dialog[open].s-velo")).toBeHidden();
    });
  });
});
