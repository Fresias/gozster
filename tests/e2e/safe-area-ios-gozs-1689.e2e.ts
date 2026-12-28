/**
 * GOZS-1689 — Zona segura superior en la PWA instalada de iOS.
 *
 * Con `viewportFit: "cover"` y la barra de estado translúcida, la app dibuja debajo del reloj y la señal.
 * Chromium emula el `env(safe-area-inset-top)` real del teléfono con `Emulation.setSafeAreaInsetsOverride`
 * (CDP), así que cada medida de abajo pasa por el mismo `env()` que usa Safari. Insets: iPhone SE (20),
 * iPhone 13 (47) e iPhone 15 (59); con 0 (navegador, Android estándar) las medidas son las de siempre.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";
import { prepararEntorno } from "./helpers/athlete-v7-recetas";

const INSETS = [20, 47, 59] as const;

async function fijarZonaSegura(page: Page, top: number, bottom = 0): Promise<void> {
  // Sin movimiento: las hojas entran deslizando y se miden en su lugar final.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { top, bottom } } as never);
}

/** Borde superior (px) del elemento en el viewport. */
async function arriba(page: Page, selector: string): Promise<number> {
  const caja = await page.locator(selector).first().boundingBox();
  expect(caja, `sin caja para ${selector}`).not.toBeNull();
  return caja!.y;
}

/** Bordes superiores de todo lo interactivo dentro de `raiz` que esté a la vista. */
async function controlesArriba(page: Page, raiz: string): Promise<Array<{ que: string; y: number }>> {
  return page.evaluate((sel) => {
    const r = document.querySelector(sel);
    if (!r) return [];
    return [...r.querySelectorAll<HTMLElement>("a, button, [role='button'], h1, h2, h3, [id$='-titulo']")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ que: el.getAttribute("data-testid") ?? el.textContent?.trim().slice(0, 30) ?? el.tagName, y: el.getBoundingClientRect().top }));
  }, raiz);
}

/** Monta un nodo con `html` dentro de `ambito` (mismas clases que producción) y devuelve el top de `medir`. */
async function montarYMedir(page: Page, ambito: string, html: string, medir: string): Promise<number> {
  return page.evaluate(
    ({ ambito, html, medir }) => {
      const host = document.createElement("div");
      host.id = "zona-segura-prueba";
      host.innerHTML = html;
      document.querySelector(ambito)!.appendChild(host);
      const top = host.querySelector<HTMLElement>(medir)!.getBoundingClientRect().top;
      host.remove();
      return top;
    },
    { ambito, html, medir },
  );
}

test.describe("@mobile GOZS-1689 · Studio respeta la zona segura superior", () => {
  for (const inset of INSETS) {
    test(`inset ${inset}: encabezado y Planes y precios quedan bajo la barra de estado`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await fijarZonaSegura(page, inset, 34);
      await prepararStudio(page);
      await abrirStudio(page, "/studio/cobros");

      // S1 · encabezado móvil: crece con el inset y nada interactivo queda dentro de la barra
      const cab = page.locator("header.s-cab--movil");
      const caja = await cab.boundingBox();
      // GOZS-1740: el encabezado móvil mide 48 (antes 56) + la zona segura.
      expect(caja!.height).toBeCloseTo(48 + inset, 0);
      await page.mouse.wheel(0, 600);
      expect(await arriba(page, "header.s-cab--movil")).toBeCloseTo(0, 0);
      for (const c of await controlesArriba(page, "header.s-cab--movil")) {
        expect(c.y, `${c.que} bajo la barra de estado`).toBeGreaterThanOrEqual(inset);
      }
      await page.mouse.wheel(0, -600);

      // S2 · diálogo fullOnMobile de la captura (Planes de Membresía & Precios)
      await page.getByTestId("btn-gestionar-planes").click();
      const dlg = page.getByTestId("gestion-planes-dialog");
      await expect(dlg).toBeVisible();
      expect(await arriba(page, "[data-testid='gestion-planes-dialog']")).toBeCloseTo(0, 0);
      expect(await arriba(page, "#gestion-planes-titulo")).toBeGreaterThanOrEqual(inset + 8);
      for (const c of await controlesArriba(page, "[data-testid='gestion-planes-dialog']")) {
        expect(c.y, `${c.que} bajo la barra de estado`).toBeGreaterThanOrEqual(inset);
      }
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden();
    });

    test(`inset ${inset}: panel con secciones e índice suman el inset`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await fijarZonaSegura(page, inset);
      await prepararStudio(page);
      await abrirStudio(page, "/studio/cobros");

      // S3 · panel con secciones a pantalla completa: su cabecera arranca debajo del inset
      const cabPanel = await montarYMedir(
        page,
        ".theme-studio[data-v3]",
        `<div class="s-velo s-velo--lado"><div class="s-panel s-panel--secciones"><div class="relative flex min-h-0 flex-1 flex-col"><h2 id="p-tit">Título</h2></div></div></div>`,
        "#p-tit",
      );
      expect(cabPanel).toBeGreaterThanOrEqual(inset);

      // S6 · el índice de anclas se pega debajo del encabezado (48 + inset desde GOZS-1740), no debajo de 48
      const top = await page.evaluate(() => {
        const el = document.createElement("nav");
        el.className = "s-indice";
        document.querySelector(".theme-studio[data-v3]")!.appendChild(el);
        const v = getComputedStyle(el).top;
        el.remove();
        return v;
      });
      expect(top).toBe(`${48 + inset}px`);
    });
  }

  test("sin inset (navegador, Android estándar) las medidas son las de siempre", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fijarZonaSegura(page, 0);
    await prepararStudio(page);
    await abrirStudio(page, "/studio/cobros");
    expect((await page.locator("header.s-cab--movil").boundingBox())!.height).toBe(48);
    await page.getByTestId("btn-gestionar-planes").click();
    await expect(page.getByTestId("gestion-planes-dialog")).toBeVisible();
    const padTop = await page.getByTestId("gestion-planes-dialog").evaluate((el) => getComputedStyle(el).paddingTop);
    expect(padTop).toBe("0px");
    const cerrarTop = await page
      .locator("[data-testid='gestion-planes-dialog'] .s-dialogo__cerrar")
      .evaluate((el) => getComputedStyle(el).top);
    expect(cerrarTop).toBe("12px");
  });
});

test.describe("@mobile GOZS-1689 · Athlete App respeta la zona segura superior", () => {
  for (const inset of [20, 59] as const) {
    test(`inset ${inset}: bienvenida (.a-dk) y modales centrados quedan bajo la barra de estado`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: inset === 20 ? 667 : 852 });
      await fijarZonaSegura(page, inset, inset === 20 ? 0 : 34);
      await prepararEntorno(page, { tema: "light", onboardingCompletado: false, reducedMotion: "reduce" });
      await page.goto("/athlete");

      // A3 · overlay oscuro real (onboarding paso 1)
      const dlg = page.getByRole("dialog", { name: "Bienvenida a GOZSter" });
      await expect(dlg).toBeVisible({ timeout: 25_000 });
      for (const c of await controlesArriba(page, ".a-dk")) {
        expect(c.y, `${c.que} bajo la barra de estado`).toBeGreaterThanOrEqual(inset);
      }
      // A3 · cierre del día (.a-dk-cierre usa el relleno base de .a-dk-in, y 28 px en pantallas bajas)
      const cierre = await montarYMedir(
        page,
        ".theme-athlete[data-v7]",
        `<div class="a-dk a-dk-cierre"><div class="a-dk-in"><h1 id="c-tit">¡Día completo!</h1></div></div>`,
        "#c-tit",
      );
      expect(cierre).toBeGreaterThanOrEqual(inset + 20);

      // A6 · modales centrados (calculadora de discos, calentamiento, contraseña forzada): mismas clases,
      // con contenido más alto que la pantalla; la tarjeta no sube a la barra de estado.
      const disco = await montarYMedir(
        page,
        "body",
        `<div class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] backdrop-blur-sm"><div id="t" class="w-full max-w-md max-h-[min(90vh,100%)] overflow-y-auto"><div style="height:2000px"></div></div></div>`,
        "#t",
      );
      expect(disco).toBeGreaterThanOrEqual(inset);
      const calentamiento = await montarYMedir(
        page,
        "body",
        `<div class="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] backdrop-blur-sm"><div id="t" class="w-full max-w-md max-h-full overflow-y-auto"><div style="height:2000px"></div></div></div>`,
        "#t",
      );
      expect(calentamiento).toBeGreaterThanOrEqual(inset);
      // Corregir serie: <dialog> nativo centrado con alto tope
      const nativo = await page.evaluate(() => {
        const d = document.createElement("dialog");
        d.className = "fixed inset-0 m-auto z-50 p-6 max-w-sm w-[90%] max-h-[calc(100dvh_-_2rem_-_2_*_env(safe-area-inset-top,0px))]";
        d.innerHTML = '<div style="height:2000px"></div>';
        document.body.appendChild(d);
        d.showModal();
        const top = d.getBoundingClientRect().top;
        d.close();
        d.remove();
        return top;
      });
      expect(nativo).toBeGreaterThanOrEqual(inset);
    });
  }
});
