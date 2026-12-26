/**
 * GOZS-1738 — La zona segura superior de Studio queda tapada y opaca en la PWA de iOS.
 *
 * Con `black-translucent` iOS pinta la barra de estado encima de la página: lo que haya en esos px se ve
 * detrás del reloj. GOZS-1689 bajó el contenido del encabezado, pero el encabezado era 92 % opaco y, con
 * el constructor de rutinas abierto (encabezado `relative`), se iba con el scroll y el contenido pasaba
 * por debajo de la barra. El inset se emula en Chromium por CDP, como en GOZS-1689: WebKit de Playwright
 * no expone un override de `env(safe-area-inset-top)` (allí vale 0), así que el chequeo en iPhone real
 * queda como paso manual del PR.
 */

import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

const INSET = 59; // iPhone 15/16 con isla dinámica

async function fijarZonaSegura(page: Page, top: number): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride" as never, { insets: { top, bottom: 34 } } as never);
}

/** Alfa de un color calculado (`rgb()`, `rgba()` o `color(srgb … / a)`). */
function alfa(color: string): number {
  const barra = color.match(/\/\s*([\d.]+)\s*\)$/);
  if (barra) return Number(barra[1]);
  const rgba = color.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
  if (rgba) return Number(rgba[1]);
  return color === "transparent" ? 0 : 1;
}

async function estilosZona(page: Page) {
  return page.evaluate(() => {
    const cab = getComputedStyle(document.querySelector("header.s-cab--movil")!);
    const tapa = getComputedStyle(document.querySelector(".s-app")!, "::before");
    return {
      cab: cab.backgroundColor,
      tapa: { fondo: tapa.backgroundColor, posicion: tapa.position, alto: tapa.height, arriba: tapa.top, z: Number(tapa.zIndex) },
      zCab: Number(cab.zIndex),
    };
  });
}

/** Captura de la franja de la barra de estado (0 → inset). */
function franja(page: Page) {
  return page.screenshot({ clip: { x: 0, y: 0, width: 390, height: INSET }, animations: "disabled", scale: "css" });
}

test.describe("@mobile GOZS-1738 · zona segura superior opaca en Studio", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fijarZonaSegura(page, INSET);
    await prepararStudio(page);
    await abrirStudio(page, "/studio/cobros");
  });

  test("encabezado y tapa opacos, en reposo y con scroll, y del mismo color", async ({ page }) => {
    // Contenido suficiente para que la página se desplace en cualquier estado de datos.
    await page.evaluate(() => {
      const alto = document.createElement("div");
      alto.style.height = "2000px";
      document.querySelector("main.s-pagina")!.appendChild(alto);
    });

    const reposo = await estilosZona(page);
    expect(alfa(reposo.cab), `fondo del encabezado en reposo: ${reposo.cab}`).toBe(1);
    expect(reposo.tapa.posicion).toBe("fixed");
    expect(reposo.tapa.arriba).toBe("0px");
    expect(reposo.tapa.alto).toBe(`${INSET}px`);
    expect(reposo.tapa.z).toBeGreaterThan(reposo.zCab);
    expect(alfa(reposo.tapa.fondo), `fondo de la tapa: ${reposo.tapa.fondo}`).toBe(1);
    expect(reposo.tapa.fondo).toBe(reposo.cab);

    await page.mouse.wheel(0, 600);
    await expect(page.locator("header.s-cab--movil")).toHaveAttribute("data-scroll", "true");
    await expect
      .poll(async () => {
        const s = await estilosZona(page);
        return s.tapa.fondo === s.cab && alfa(s.cab) === 1;
      })
      .toBe(true);
  });

  test("con el encabezado fuera de la vista (constructor), nada se ve detrás de la barra de estado", async ({ page }) => {
    // El constructor de rutinas vuelve `relative` al encabezado (GOZS-1489): se va con el scroll.
    await page.evaluate(() => {
      const c = document.createElement("div");
      c.setAttribute("data-constructor-rutina", "");
      c.style.height = "3000px";
      document.querySelector("main.s-pagina")!.appendChild(c);
    });
    await page.mouse.wheel(0, 1200);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
    await expect.poll(async () => (await page.locator("header.s-cab--movil").boundingBox())!.y).toBeLessThan(-INSET);

    const sinMancha = await franja(page);
    // Un bloque rojo justo debajo de la barra de estado: si la franja cambia, se ve a través.
    await page.evaluate((inset) => {
      const m = document.createElement("div");
      m.id = "mancha-1738";
      m.style.cssText = `position:absolute;left:0;right:0;height:${inset}px;background:#f00;top:${window.scrollY}px`;
      document.querySelector("main.s-pagina")!.appendChild(m);
    }, INSET);
    expect((await page.locator("#mancha-1738").boundingBox())!.y).toBeCloseTo(0, 0);
    expect(Buffer.compare(await franja(page), sinMancha), "el contenido se ve detrás de la barra de estado").toBe(0);
  });
});
