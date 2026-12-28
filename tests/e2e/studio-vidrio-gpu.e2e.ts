import { expect, test, type Locator, type Page } from "@playwright/test";
import { VIDRIO, buscadorEncabezado } from "./helpers/vidrio";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * Lo que solo se ve con el vidrio prendido. Las de contraste corren con GPU simulada: WebGL2 anda por software pero
 * se presenta como un equipo con GPU, así el vidrio se dibuja de verdad. El contraste se mide sobre los píxeles de la
 * captura, porque el motor pinta en un lienzo y los estilos no dicen de qué color quedó.
 */
async function simularGpu(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext as (...a: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, tipo: string, opciones?: Record<string, unknown>) {
      const { failIfMajorPerformanceCaveat: _aviso, ...resto } = opciones ?? {};
      return original.call(this, tipo, opciones && resto);
    } as typeof HTMLCanvasElement.prototype.getContext;
    const leer = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (p: number) {
      return p === 0x9246 || p === 0x1f01 ? "GPU de prueba" : leer.call(this, p);
    };
  });
}

/** Luminancias de la captura de un recorte, por filas. */
async function luminancias(page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<number[][]> {
  const png = (await page.screenshot({ clip, scale: "css" })).toString("base64");
  return page.evaluate(async (datos) => {
    const bytes = Uint8Array.from(atob(datos), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const lienzo = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    lienzo.drawImage(img, 0, 0);
    const { data } = lienzo.getImageData(0, 0, img.width, img.height);
    const lineal = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return Array.from({ length: img.height }, (_, y) =>
      Array.from({ length: img.width }, (_, x) => {
        const i = (y * img.width + x) * 4;
        return 0.2126 * lineal(data[i]!) + 0.7152 * lineal(data[i + 1]!) + 0.0722 * lineal(data[i + 2]!);
      }),
    );
  }, png);
}

const contraste = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const listo = (host: Locator) => expect(host).toHaveAttribute("data-glass-ready", "", { timeout: 20_000 });

if (VIDRIO) {
  for (const tema of ["light", "dark"] as const) {
    test(`buscador del encabezado con GPU (${tema}): borde de 3:1 y el alto de sus vecinos`, async ({ page }) => {
      await simularGpu(page);
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio");
      const host = buscadorEncabezado(page).locator("xpath=ancestor::*[@data-glass-host][1]");
      await listo(host);
      const caja = (await host.boundingBox())!;
      expect(caja.height).toBe(36);

      const medir = async () => {
        // Una franja del borde de arriba, lejos de las puntas curvas: 6 px afuera y 8 adentro.
        const filas = await luminancias(page, { x: caja.x + caja.width / 2, y: caja.y - 6, width: 20, height: 14 });
        const columna = filas.map((f) => f[10]!);
        const borde = columna.slice(5, 9).reduce((a, b) => (contraste(b, columna[0]!) > contraste(a, columna[0]!) ? b : a));
        return Math.min(contraste(borde, columna[0]!), contraste(borde, columna.at(-1)!));
      };
      await expect.poll(medir, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    });

    test(`botón presionado con GPU (${tema}): el texto conserva 4,5:1`, async ({ page }) => {
      await simularGpu(page);
      await prepararStudio(page, tema);
      await abrirStudio(page, "/studio/rutinas");
      // El de tinta falla de día y el de superficie, de noche: van los dos.
      const botones = [page.locator('main .s-vidrio-boton[data-variante="default"]:visible').first(), page.getByTestId("topbar-mensajes-btn")];
      for (const boton of botones) await listo(boton);
      for (const boton of botones) {
        // `hover` espera a que el botón deje de moverse: la página se acomoda cuando llegan los datos.
        await boton.hover();
        const caja = (await boton.boundingBox())!;
        await page.mouse.move(caja.x + caja.width / 2, caja.y + caja.height / 2);
        await page.mouse.down();
        const texto = await boton.evaluate((el) => {
          const [r, g, b] = getComputedStyle(el).color.match(/[\d.]+/g)!.map((v) => {
            const c = Number(v) / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        });
        // La mediana es el fondo: las letras ocupan bastante menos de la mitad del recorte.
        const fondo = async () => {
          const filas = await luminancias(page, { x: caja.x + 8, y: caja.y + 8, width: caja.width - 16, height: caja.height - 16 });
          const valores = filas.flat().sort((a, b) => a - b);
          return valores[Math.floor(valores.length / 2)]!;
        };
        // Presionado de verdad, y con la luz en su punto (cuatro capturas iguales).
        expect(await boton.evaluate((el) => el.matches(":active"))).toBe(true);
        let anterior = -1;
        let iguales = 0;
        await expect
          .poll(async () => {
            const ahora = await fondo();
            iguales = Math.abs(ahora - anterior) < 0.0005 ? iguales + 1 : 0;
            anterior = ahora;
            return iguales;
          }, { intervals: [300], timeout: 15_000 })
          .toBeGreaterThanOrEqual(3);
        expect.soft(contraste(texto, anterior), `${tema}: ${await boton.textContent()}`).toBeGreaterThanOrEqual(4.5);
        // Se suelta afuera: la prueba no abre nada.
        await page.mouse.move(2, 2);
        await page.mouse.up();
      }
    });
  }

  test("un clic en «Mensajes» antes de que baje la librería del vidrio no se pierde", async ({ page }) => {
    await prepararStudio(page, "light");
    // Los archivos que la página pide después de los del HTML (la librería entre ellos) quedan retenidos.
    let soltar = () => {};
    const retenido = new Promise<void>((ok) => (soltar = ok));
    let delHtml = new Set<string>();
    await page.route("**/studio", async (ruta) => {
      const respuesta = await ruta.fetch();
      delHtml = new Set((await respuesta.text()).match(/\/_next\/static\/[^"'\\\s)<>]+\.js/g) ?? []);
      await ruta.fulfill({ response: respuesta });
    });
    await page.route("**/_next/static/**/*.js", async (ruta) => {
      if (!delHtml.has(new URL(ruta.request().url()).pathname)) await retenido;
      await ruta.continue();
    });
    await page.goto("/studio", { waitUntil: "commit" });
    const mensajes = page.getByTestId("topbar-mensajes-btn");
    await mensajes.waitFor({ state: "visible" });
    const tomado = () => mensajes.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$")));
    expect(await tomado(), "la página todavía no responde").toBe(false);
    await mensajes.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    soltar();
    await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 20_000 });
  });
} else {
  test("con el vidrio apagado no queda rastro: ni la librería ni el script del clic temprano", async ({ page }) => {
    await simularGpu(page);
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio");
    await expect(page.locator("[data-glass-host], .s-vidrio")).toHaveCount(0);
    expect(await page.evaluate(() => "__gozsClicTemprano" in window)).toBe(false);
  });
}
