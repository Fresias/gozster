import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, animacionesVivas, prepararStudio, type StudioFixturesBundle } from "./helpers/studio-v3";

/**
 * GOZS-1890 · Con «reducir movimiento», Ficha, Inicio en vivo y Métricas no tienen ninguna transición ni
 * animación. Sus hojas (15-ficha-alumno, 28-inicio-en-vivo, 24-metricas-salud) no nombran
 * `prefers-reduced-motion`: el contrato lo cumple 09-movimiento-reducido.css para todo Studio v3.
 *
 * Se mide dos cosas, las dos en el navegador:
 *  - nada está corriendo al abrir la pantalla (document.getAnimations());
 *  - ningún elemento de la pantalla (ni sus ::before/::after) declara una transición o una animación, así
 *    que tampoco anima al pasar el puntero, al enfocar o cuando cambia un dato.
 */

/** Elementos dentro de `raiz` (y sus pseudo) con duración de transición o animación distinta de cero. */
async function conMovimiento(page: Page, raiz: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const alguna = (lista: string) => lista.split(",").some((d) => parseFloat(d) > 0);
    const nombre = (el: Element) =>
      `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${
        typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : ""
      }`;
    const fuera: string[] = [];
    for (const r of document.querySelectorAll(selector)) {
      for (const el of [r, ...r.querySelectorAll("*")]) {
        for (const pseudo of [null, "::before", "::after"] as const) {
          const cs = getComputedStyle(el, pseudo);
          if (pseudo && (cs.content === "none" || cs.content === "normal")) continue;
          const anima = cs.animationName !== "none" && alguna(cs.animationDuration);
          if (alguna(cs.transitionDuration) || anima) {
            fuera.push(`${nombre(el)}${pseudo ?? ""} → transition ${cs.transitionDuration} · animation ${cs.animationName} ${cs.animationDuration}`);
          }
        }
      }
    }
    return fuera;
  }, raiz);
}

async function sinMovimiento(page: Page, raiz: string) {
  await expect(page.locator(raiz).first()).toBeVisible();
  expect(await animacionesVivas(page)).toEqual([]);
  expect(await conMovimiento(page, raiz)).toEqual([]);
}

test.describe("@multi-viewport GOZS-1890 · movimiento reducido en Ficha, Inicio en vivo y Métricas", () => {
  let bundle: StudioFixturesBundle;

  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    bundle = await prepararStudio(page, "light");
  });

  test("Inicio en vivo: sin transiciones ni animaciones", async ({ page }) => {
    await abrirStudio(page, "/studio");
    await sinMovimiento(page, '[data-testid="inicio-en-vivo"]');
  });

  test("Ficha del alumno: sin transiciones ni animaciones", async ({ page }) => {
    await abrirStudio(page, `/studio?alumno=${bundle.ids.lucasId}`);
    await expect(page.getByTestId("ficha-resumen")).toBeVisible({ timeout: 45_000 });
    // Los paneles de la ficha son `.s-card[id^="isla-"]`: se mide todo `main`, con los paneles adentro.
    await expect(page.locator('main .s-card[id^="isla-"]').first()).toBeVisible();
    await sinMovimiento(page, "main");
  });

  test("Métricas (Lesiones y molestias): sin transiciones ni animaciones", async ({ page }) => {
    await abrirStudio(page, "/studio/metricas");
    await sinMovimiento(page, '[data-testid="metricas-salud"]');
    await sinMovimiento(page, "main");
  });

  test("control: sin «reducir movimiento» la misma medida sí encuentra transiciones (la prueba no pasa vacía)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await abrirStudio(page, `/studio?alumno=${bundle.ids.lucasId}`);
    await expect(page.getByTestId("ficha-resumen")).toBeVisible({ timeout: 45_000 });
    expect((await conMovimiento(page, "main")).length).toBeGreaterThan(0);
  });
});
