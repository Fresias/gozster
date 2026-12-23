import { expect, test, type Page } from "@playwright/test";
import {
  RUTAS_STUDIO,
  abrirStudio,
  animacionesVivas,
  prepararStudio,
  cambiarDeSeccion,
} from "./helpers/studio-v3";
import { menuCuenta, VIDRIO } from "./helpers/vidrio";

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

/** El menú de cuenta y lo que mide: con vidrio va junto a su botón (el riel no recorta) y no en la capa. */
const MENU_CUENTA = VIDRIO ? '[data-testid="studio-account-menu"] [role="menu"]' : '[role="menu"][aria-label="Opciones de cuenta"]';
const MENU_CUENTA_ENTERO = { ancho: VIDRIO ? 224 : 256, dentro: true, enCapas: !VIDRIO, enAmbito: true };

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
    // Con vidrio es un riel de íconos (76) que se ensancha al fijar los nombres (232); sin vidrio, una barra que se pliega.
    const [reposo, tocado, angosto] = VIDRIO ? [76, 232, 76] : [240, 56, 56];
    const atributo = VIDRIO ? "data-fijo" : "data-plegada";
    expect((await aside.boundingBox())!.width).toBe(reposo);

    await page.getByTestId("sidebar-toggle-btn").click();
    await expect(page.locator(".s-app")).toHaveAttribute(atributo, "true");
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(tocado);
    await page.getByTestId("sidebar-toggle-btn").click();
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(reposo);

    await page.setViewportSize({ width: 900, height: 900 });
    await expect.poll(async () => (await aside.boundingBox())!.width).toBe(angosto);

    await page.setViewportSize({ width: 390, height: 844 });
    const abajo = page.getByTestId("studio-mobile-bottom-nav");
    await expect(abajo).toBeVisible();
    expect((await abajo.boundingBox())!.height).toBe(64);
  });

  test("3 · cambio de ruta: la página entra por la transición de vista (s-vt-pagina) y la cascada s-sube no se suma", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");

    // GOZS-1296: la entrada de la página la hace <ViewTransition> (13-transiciones-vista.css, punto 6);
    // la cascada M5 de 08-movimiento.css queda anulada para que no se acumulen dos entradas.
    // GOZS-1598: el destino es una ruta que remonta `<main>`. Entre secciones cliente (Inicio, Agenda, Rutinas,
    // Cobros, Auditoría) la `key` no cambia desde GOZS-1567 y no hay transición de página.
    const { animaciones } = await cambiarDeSeccion(page, "/studio/documentacion");
    expect(animaciones.some((a) => a.pseudo.startsWith("::view-transition-new(") && a.nombre === "s-vt-entra-y")).toBe(true);
    const sinSube = await page.evaluate(() => {
      const primero = document.querySelector("main.s-pagina > *")!;
      return primero.getAnimations().some((x) => (x as CSSAnimation).animationName === "s-sube");
    });
    expect(sinSube).toBe(false);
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

    const metricas = page.getByTestId("sidebar-metricas-link");
    const anchoReposo = (await metricas.boundingBox())!.width;
    await metricas.hover();
    if (VIDRIO) {
      // El destino se ensancha y muestra su palabra al lado del ícono, por encima de la página y sin recortes.
      const palabra = metricas.getByText("Métricas", { exact: true }).first();
      await expect(palabra).toBeVisible();
      await expect.poll(async () => (await metricas.boundingBox())!.width).toBeGreaterThan(anchoReposo + 40);
      await quieto(page, '[data-testid="sidebar-metricas-link"]');
      const r = await metricas.evaluate((el) => {
        const caja = el.getBoundingClientRect();
        const arriba = document.elementFromPoint(caja.right - 12, caja.top + caja.height / 2);
        return { recorte: el.scrollWidth - el.clientWidth, alto: caja.height, encima: el.contains(arriba) };
      });
      expect(r).toEqual({ recorte: 0, alto: 40, encima: true });
    } else {
      const tip = page.locator('[role="tooltip"]');
      await expect(tip).toBeVisible();
      await expect(tip).toHaveText("Métricas");
      const t = await entero(page, '[role="tooltip"]');
      expect(t).toMatchObject({ dentro: true, enCapas: true, enAmbito: true });
      // Una sola línea: el texto no se parte palabra por palabra
      expect((await tip.boundingBox())!.height).toBeLessThan(32);
    }

    await page.locator("button[aria-label='Menú de cuenta']").click();
    const menu = menuCuenta(page);
    await expect(menu).toBeVisible();
    await quieto(page, MENU_CUENTA);
    const m = await entero(page, MENU_CUENTA);
    expect(m).toMatchObject(MENU_CUENTA_ENTERO);
    await expect(menu.getByRole("menuitem", { name: "Cerrar sesión" })).toBeVisible();
  });

  test("4 · plegada en escritorio: menú de cuenta entero dentro de #s-capas", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await page.getByTestId("sidebar-toggle-btn").click();
    await page.locator("button[aria-label='Menú de cuenta']").click();
    await expect(menuCuenta(page)).toBeVisible();
    await quieto(page, MENU_CUENTA);
    const m = await entero(page, MENU_CUENTA);
    expect(m).toMatchObject(MENU_CUENTA_ENTERO);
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
    await page.getByRole("button", { name: "Más", exact: true }).click();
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
    await page.getByRole("button", { name: "Más", exact: true }).click();
    await expect(page.locator("dialog[open]").getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
  });
});
