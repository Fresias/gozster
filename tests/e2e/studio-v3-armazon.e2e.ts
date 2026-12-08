import { expect, test, type Page } from "@playwright/test";
import {
  RUTAS_STUDIO,
  abrirStudio,
  animacionesVivas,
  prepararStudio,
  tokenMovimiento,
} from "./helpers/studio-v3";

/**
 * Studio v3 · Fase 2 · Armazón (GOZS-1221, 06-PLAN §2 fase 2 y RESPUESTAS-PM-2 12).
 *
 * Mide el armazón sobre la app real con el stub de e2e:
 *  1. un solo `h1` por pantalla en las 10 rutas, a 390 y a 1 440 px;
 *  2. barra lateral de 240 px, riel de 56 px y barra inferior de 64 px;
 *  3. entrada de página con `s-sube` (duración del token en el perfil activo) y cascada de 40 ms;
 *     con «reducir movimiento», nada;
 *  4. tooltips del riel y menú de cuenta enteros, dentro de `#s-capas` y del ámbito;
 *  5. `main` sin desborde horizontal en 390, 768, 1 024, 1 366 y 1 440;
 *  6. Tab no sale de un diálogo abierto;
 *  7. «Cerrar sesión» en la hoja «Más» del celular.
 */

const ANCHOS = [390, 768, 1024, 1366, 1440] as const;

/** Abre una ruta y espera a que la vista reemplace al esqueleto de carga (la vista trae su `h1`). */
async function abrirVista(page: Page, ruta: string): Promise<void> {
  await abrirStudio(page, ruta);
  await page.getByTestId("studio-loading-skeleton").waitFor({ state: "detached" });
  await page.locator("main h1").first().waitFor({ state: "attached" });
}

/** Espera a que terminen las animaciones de un elemento (entrada del menú: escala 0,86 → 1). */
async function quieto(page: Page, selector: string): Promise<void> {
  await page.locator(selector).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
}

async function h1Visibles(page: Page): Promise<string[]> {
  return page.locator("h1").evaluateAll((hs) =>
    hs
      .filter((h) => (h as HTMLElement).offsetParent !== null)
      .map((h) => (h.textContent ?? "").trim().slice(0, 40)),
  );
}

/** Píxeles que el contenido de `main` excede a su caja en horizontal (0 = sin desborde). */
async function desbordeMain(page: Page): Promise<number> {
  return page.evaluate(() => {
    const m = document.querySelector("main")!;
    return Math.max(0, m.scrollWidth - m.clientWidth);
  });
}

/** Rectángulo de un elemento, y si queda entero dentro de la ventana. */
async function entero(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)!;
    const r = el.getBoundingClientRect();
    return {
      ancho: r.width,
      dentro: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      enCapas: Boolean(el.closest("#s-capas")),
      enAmbito: Boolean(el.closest(".theme-studio[data-v3]")),
    };
  }, selector);
}

test.describe("Studio v3 · fase 2 · armazón", () => {
  test.describe.configure({ timeout: 300_000 });

  for (const ancho of [390, 1440] as const) {
    test(`1 · un solo h1 por pantalla en las 10 rutas a ${ancho} px`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: 900 });
      await prepararStudio(page, "light");
      const fallas: string[] = [];
      for (const { ruta } of RUTAS_STUDIO) {
        await abrirVista(page, ruta);
        const hs = await h1Visibles(page);
        if (hs.length !== 1) fallas.push(`${ruta}: ${hs.length} ${JSON.stringify(hs)}`);
      }
      expect(fallas).toEqual([]);
    });
  }

  test("2 · barra lateral 240, plegada y riel 56, barra inferior 64", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.setViewportSize({ width: 1440, height: 900 });
    await abrirStudio(page, "/studio");
    const aside = page.locator("aside.s-lado");
    expect((await aside.boundingBox())!.width).toBe(240);

    await page.getByTestId("sidebar-toggle-btn").click();
    await expect(page.locator(".s-app")).toHaveAttribute("data-plegada", "true");
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(56);
    await page.getByTestId("sidebar-toggle-btn").click();
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(240);

    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(56);

    await page.setViewportSize({ width: 390, height: 844 });
    const abajo = page.getByTestId("studio-mobile-bottom-nav");
    await expect(abajo).toBeVisible();
    expect((await abajo.boundingBox())!.height).toBe(64);
  });

  test("3 · cambio de ruta: s-sube con el token del perfil y cascada de 40 ms", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    const pagina = await tokenMovimiento(page, "--s-mo-pagina");
    const cascada = await tokenMovimiento(page, "--s-mo-cascada");

    await page.getByTestId("sidebar-routine-builder-btn").click();
    await page.waitForURL("**/studio/rutinas");
    const entrada = await page.evaluate(() => {
      const primero = document.querySelector("main.s-pagina > *")!;
      const a = primero.getAnimations().find((x) => (x as CSSAnimation).animationName === "s-sube");
      // Segundo bloque de prueba: lee la cascada que le da la hoja sin depender del contenido de la vista.
      const main = document.querySelector("main.s-pagina")!;
      const extra = document.createElement("div");
      main.appendChild(extra);
      const retardo = getComputedStyle(main.children[1] as Element).animationDelay;
      extra.remove();
      return {
        nombre: a ? (a as CSSAnimation).animationName : null,
        ms: a ? Number(a.effect?.getTiming().duration) : null,
        retardo,
      };
    });
    expect(entrada.nombre).toBe("s-sube");
    expect(entrada.ms).toBeCloseTo(pagina.ms, 0);
    expect(cascada.ms).toBeCloseTo(40 * (pagina.ms / 500), 0);
    expect(parseFloat(entrada.retardo) * (entrada.retardo.endsWith("ms") ? 1 : 1000)).toBeCloseTo(cascada.ms, 0);
  });

  test("3 · con «reducir movimiento», el cambio de ruta no anima nada", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await page.getByTestId("sidebar-routine-builder-btn").click();
    await page.waitForURL("**/studio/rutinas");
    await page.locator("main").first().waitFor({ state: "visible" });
    expect(await animacionesVivas(page)).toEqual([]);
  });

  test("4 · en el riel, tooltip y menú de cuenta enteros dentro de #s-capas", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.setViewportSize({ width: 900, height: 700 });
    await abrirStudio(page, "/studio");

    await page.getByTestId("sidebar-metricas-link").hover();
    const tip = page.locator('[role="tooltip"]');
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText("Métricas");
    const t = await entero(page, '[role="tooltip"]');
    expect(t).toMatchObject({ dentro: true, enCapas: true, enAmbito: true });
    // Una sola línea: el texto no se parte palabra por palabra
    expect((await tip.boundingBox())!.height).toBeLessThan(32);

    await page.locator("button[aria-label='Menú de cuenta']").click();
    const menu = page.locator('[role="menu"][aria-label="Opciones de cuenta"]');
    await expect(menu).toBeVisible();
    await quieto(page, '[role="menu"][aria-label="Opciones de cuenta"]');
    const m = await entero(page, '[role="menu"][aria-label="Opciones de cuenta"]');
    expect(m).toMatchObject({ ancho: 256, dentro: true, enCapas: true, enAmbito: true });
    await expect(menu.getByRole("menuitem", { name: "Cerrar sesión" })).toBeVisible();
  });

  test("4 · plegada en escritorio: menú de cuenta entero dentro de #s-capas", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await page.getByTestId("sidebar-toggle-btn").click();
    await page.locator("button[aria-label='Menú de cuenta']").click();
    await quieto(page, '[role="menu"][aria-label="Opciones de cuenta"]');
    const m = await entero(page, '[role="menu"][aria-label="Opciones de cuenta"]');
    expect(m).toMatchObject({ ancho: 256, dentro: true, enCapas: true, enAmbito: true });
  });

  test("5 · main sin desborde horizontal en 390, 768, 1 024, 1 366 y 1 440", async ({ page }) => {
    await prepararStudio(page, "light");
    const fallas: string[] = [];
    for (const ancho of ANCHOS) {
      await page.setViewportSize({ width: ancho, height: 900 });
      for (const { ruta } of RUTAS_STUDIO) {
        await abrirVista(page, ruta);
        const d = await desbordeMain(page);
        if (d > 0) fallas.push(`${ruta} @ ${ancho}: ${d}px`);
      }
    }
    expect(fallas).toEqual([]);
  });

  test("6 · Tab no sale de un diálogo abierto (hoja «Más»)", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.setViewportSize({ width: 390, height: 844 });
    await abrirStudio(page, "/studio");
    await page.getByRole("button", { name: "Más" }).click();
    const hoja = page.locator("dialog[open]");
    await expect(hoja).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(i % 5 === 4 ? "Shift+Tab" : "Tab");
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest("dialog[open]")))).toBe(true);
    }
  });

  test("7 · «Cerrar sesión» está en la hoja «Más» del celular", async ({ page }) => {
    await prepararStudio(page, "light");
    await page.setViewportSize({ width: 390, height: 844 });
    await abrirStudio(page, "/studio");
    await page.getByRole("button", { name: "Más" }).click();
    await expect(page.locator("dialog[open]").getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
  });
});
