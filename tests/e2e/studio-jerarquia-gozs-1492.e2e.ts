import { expect, test, type Locator, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, type TemaStudio } from "./helpers/studio-v3";
import { esperarPestanaElegida, pestanaPorTestId, ROL_PESTANA } from "./helpers/vidrio";

/**
 * GOZS-1492 · Jerarquía visual en Studio.
 * - Inicio: «Para revisar» y «Clases de hoy» se destacan sobre el resto de las tarjetas.
 * - Rutinas: «Mis Plantillas» es la primera pestaña y abre activa.
 * - Tarjeta de rutina: cambia al pasar el mouse y al enfocar con teclado.
 * Escenario trampa: el contraste (WCAG 2.1 AA) se mide en el navegador, en tema claro y oscuro.
 */

type Rgb = [number, number, number];

/** Contraste WCAG entre dos colores CSS ya resueltos por el navegador (rgb/rgba opacos). */
function contraste(a: string, b: string): number {
  const rgb = (c: string): Rgb => {
    const m = c.match(/[\d.]+/g);
    if (!m || m.length < 3) throw new Error(`color no resuelto: ${c}`);
    return [Number(m[0]), Number(m[1]), Number(m[2])];
  };
  const lum = ([r, g, b]: Rgb) => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [l1, l2] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Estilos computados que definen el aspecto de una tarjeta. */
async function caja(el: Locator) {
  return el.evaluate((n) => {
    const s = getComputedStyle(n);
    return {
      bordeArriba: parseFloat(s.borderTopWidth),
      colorBordeArriba: s.borderTopColor,
      colorBorde: s.borderLeftColor,
      sombra: s.boxShadow,
      fondo: s.backgroundColor,
    };
  });
}

/** Fondo de la página detrás de las tarjetas (`--s-bg` resuelto). */
async function fondoPagina(page: Page): Promise<string> {
  return page.evaluate(() => {
    const raiz = document.querySelector(".theme-studio[data-v3]")!;
    const probe = document.createElement("div");
    probe.style.background = "var(--s-bg)";
    raiz.appendChild(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
}

/** Texto visible de la tarjeta con su color y el fondo efectivo detrás (primer ancestro con fondo opaco). */
async function textosVisibles(el: Locator) {
  return el.evaluate((raiz) => {
    const fondoDe = (n: Element | null): string => {
      for (let p = n; p; p = p.parentElement) {
        const bg = getComputedStyle(p).backgroundColor;
        if (bg && !bg.startsWith("rgba(0, 0, 0, 0)") && bg !== "transparent") return bg;
      }
      return "rgb(255, 255, 255)";
    };
    const out: { texto: string; color: string; fondo: string }[] = [];
    const walker = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const p = t.parentElement;
      const texto = (t.textContent ?? "").trim();
      if (!p || !texto || p.closest(".sr-only") || !p.getClientRects().length) continue;
      if (getComputedStyle(p).visibility === "hidden") continue;
      out.push({ texto, color: getComputedStyle(p).color, fondo: fondoDe(p) });
    }
    return out;
  });
}

for (const tema of ["light", "dark"] as TemaStudio[]) {
  test.describe(`GOZS-1492 · tema ${tema}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await prepararStudio(page, tema);
    });

    test("Inicio: «Para revisar» y «Clases de hoy» se destacan y cumplen AA", async ({ page }, info) => {
      await abrirStudio(page, "/studio");
      const fondo = await fondoPagina(page);
      const normal = await caja(page.getByTestId("alumnos-directory"));

      for (const id of ["para-revisar-hoy-container", "clases-hoy-container"]) {
        const tarjeta = page.getByTestId(id);
        await expect(tarjeta).toBeVisible();
        const d = await caja(tarjeta);

        // Se destaca respecto de una tarjeta común del mismo Inicio.
        expect(d.bordeArriba, `${id}: filete superior`).toBeGreaterThan(normal.bordeArriba);
        expect(d.colorBorde, `${id}: borde`).not.toBe(normal.colorBorde);
        expect(d.sombra, `${id}: elevación`).not.toBe(normal.sombra);

        // WCAG 1.4.11 (no texto, 3:1): el borde y el filete se distinguen del fondo y de la tarjeta.
        expect(contraste(d.colorBordeArriba, fondo), `${id}: filete vs fondo`).toBeGreaterThanOrEqual(3);
        expect(contraste(d.colorBordeArriba, d.fondo), `${id}: filete vs tarjeta`).toBeGreaterThanOrEqual(3);
        expect(contraste(d.colorBorde, fondo), `${id}: borde vs fondo`).toBeGreaterThanOrEqual(3);

        // WCAG 1.4.3 (texto, 4,5:1) sobre todo el texto visible de la tarjeta.
        const textos = await textosVisibles(tarjeta);
        expect(textos.length, `${id}: tiene texto`).toBeGreaterThan(0);
        for (const t of textos) {
          expect(contraste(t.color, t.fondo), `${id}: «${t.texto}»`).toBeGreaterThanOrEqual(4.5);
        }
      }

      const bloque = page.getByTestId("para-revisar-hoy-container").locator("xpath=../..");
      await info.attach(`inicio-${tema}.png`, {
        body: await bloque.screenshot({ path: info.outputPath(`inicio-${tema}.png`), scale: "css", animations: "disabled" }),
        contentType: "image/png",
      });
    });

    test("Rutinas: Plantillas primero y activa; la tarjeta responde a mouse y teclado", async ({ page }, info) => {
      await abrirStudio(page, "/studio/rutinas");
      const pestanas = page.getByTestId("rutinas-sub-tabs").getByRole(ROL_PESTANA);
      await expect(pestanas.first().and(pestanaPorTestId(page, "tab-plantillas-maestras"))).toBeVisible();
      await esperarPestanaElegida(pestanas.first());

      const tarjeta = page.getByTestId("rutina-item").first();
      await expect(tarjeta).toBeVisible();
      const fondo = await fondoPagina(page);
      await page.mouse.move(0, 0);
      const reposo = await caja(tarjeta);

      await tarjeta.hover();
      await expect.poll(async () => (await caja(tarjeta)).colorBorde).not.toBe(reposo.colorBorde);
      const hover = await caja(tarjeta);
      expect(hover.sombra).not.toBe(reposo.sombra);
      expect(contraste(hover.colorBorde, fondo), "borde en hover vs fondo").toBeGreaterThanOrEqual(3);
      await info.attach(`rutina-hover-${tema}.png`, {
        body: await tarjeta.screenshot({ path: info.outputPath(`rutina-hover-${tema}.png`), scale: "css", animations: "disabled" }),
        contentType: "image/png",
      });

      // Teclado: Tab desde el buscador hasta un control de la primera tarjeta.
      await page.mouse.move(0, 0);
      await page.getByTestId("search-rutinas-input").focus();
      let dentro = false;
      for (let i = 0; i < 40 && !dentro; i++) {
        await page.keyboard.press("Tab");
        dentro = await tarjeta.evaluate((n) => n.contains(document.activeElement));
      }
      expect(dentro, "el teclado llega a un control de la tarjeta").toBe(true);
      await expect.poll(async () => (await caja(tarjeta)).colorBorde).not.toBe(reposo.colorBorde);
      const foco = await caja(tarjeta);
      expect(contraste(foco.colorBorde, fondo), "borde con foco vs fondo").toBeGreaterThanOrEqual(3);
      await info.attach(`rutina-foco-${tema}.png`, {
        body: await tarjeta.screenshot({ path: info.outputPath(`rutina-foco-${tema}.png`), scale: "css", animations: "disabled" }),
        contentType: "image/png",
      });
    });
  });
}
