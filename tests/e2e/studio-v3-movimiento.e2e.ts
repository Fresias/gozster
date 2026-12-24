import { expect, test, type Page } from "@playwright/test";
import {
  abrirStudio,
  animacionesVivas,
  cambiarDeSeccion,
  medirAnimaciones,
  medirPresionado,
  perfilMovimiento,
  prepararStudio,
  tokenMovimiento,
  type MedidaMovimiento,
} from "./helpers/studio-v3";
import { VIDRIO } from "./helpers/vidrio";
import { esWebKit } from "@/lib/transicion-soporte";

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

/**
 * GOZS-1384: en Safari (y todo iOS) Studio cambia de sección sin animar, y lo decide por el user agent. El proyecto
 * `tablet` se presenta como un iPad: ahí lo que hay que afirmar es que no anima.
 */
const sinTransiciones = async (page: Page) => esWebKit(await page.evaluate(() => navigator.userAgent));

async function abrirBiblioteca(page: Page) {
  // GOZS-1591: el catálogo vive en la sección Ejercicios (Rutinas ya no tiene la pestaña).
  await abrirStudio(page, "/studio/ejercicios");
  await expect(page.getByTestId("btn-nuevo-ejercicio").first()).toBeVisible();
  // GOZS-1385: la pestaña cambia con una transición de vista (GOZS-1376) y, mientras dura, el puntero le pega a la
  // raíz y no al botón (no hay `:active`). Se mide con la pestaña ya quieta.
  await page.waitForFunction(() => {
    try {
      return !document.documentElement.matches(":active-view-transition");
    } catch {
      return true;
    }
  });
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
    if (VIDRIO) {
      // Sin GPU (como en esta máquina) el gesto lo pone Studio, sin cambio de forma; con GPU lo dibuja la librería.
      await expect(page.locator("html")).toHaveAttribute("data-vidrio-gpu", "no");
      expect(texto.presionado.radio).toBe(texto.reposo.radio);
    } else {
      expect(texto.presionado.radio).not.toBe(texto.reposo.radio);
    }
    expect(texto.transicion.duracion).toBe(`${(await token(page, "--s-d-presion")).ms / 1000}s`);
    expect(norm(texto.transicion.curva)).toBe((await token(page, "--s-ease-std")).curva);
  });

  test("cambio de sección: lo viejo sale en 150 ms y lo nuevo entra en 450 ms cuando lo viejo ya se fue (150 ms de retardo, GOZS-1384); el armazón no se mueve", async ({ page }) => {
    await prepararStudio(page, "light");
    await abrirStudio(page, "/studio/rutinas");
    // D2: la transición de vista no se multiplica por la escala de Studio.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--s-vt-escala").trim())).toBe("1");
    const antes = await page.evaluate(() => {
      const barra = Array.from(document.querySelectorAll(".s-lado, .s-abajo")).find((e) => getComputedStyle(e).display !== "none")!;
      const r = barra.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, lateral: barra.classList.contains("s-lado") };
    });
    // GOZS-1567 (ADR-007 T10d): entre secciones cliente (Rutinas → Agenda) el cambio ya no anima; la
    // transición de sección se mide en un cambio por el router de Next (Ranking). En el celular Ranking no está
    // en la barra inferior: se llega por la hoja «Más».
    if (!antes.lateral) {
      await page.getByRole("button", { name: "Más", exact: true }).click();
      const hoja = page.getByRole("dialog", { name: "Menú de Coach Studio" });
      await expect(hoja.getByRole("link", { name: "Ranking" })).toBeVisible();
      await hoja.evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null))));
    }
    const { animaciones, lado, cab } = await cambiarDeSeccion(page, "/studio/ranking-funcional");
    const sale = animaciones.find((a) => a.pseudo.startsWith("::view-transition-old(") && a.nombre === "s-vt-sale-y");
    const entra = animaciones.find((a) => a.pseudo.startsWith("::view-transition-new(") && a.nombre === "s-vt-entra-y");
    if (await sinTransiciones(page)) {
      await expect(page).toHaveURL(/\/studio\/ranking-funcional$/);
      expect(animaciones).toEqual([]);
    } else {
      expect(sale, "animación de salida de la página").toBeDefined();
      expect(entra, "animación de entrada de la página").toBeDefined();
      expect(sale!.duracion).toBeCloseTo(150, 1);
      expect(sale!.retardo).toBe(0);
      expect(norm(sale!.easing)).toBe("cubic-bezier(0.3,0,0.8,0.15)");
      expect(entra!.duracion).toBeCloseTo(450, 1);
      expect(entra!.retardo).toBeCloseTo(150, 1);
      expect(norm(entra!.easing)).toBe("cubic-bezier(0.05,0.7,0.1,1)");
    }
    // La barra lateral y el encabezado ni se mueven ni se funden en ningún cuadro.
    expect(lado.length).toBeGreaterThan(5);
    for (const c of lado) {
      // La barra inferior (< 768) es fija al borde de la ventana y su `y` sigue a la barra de direcciones del móvil: ahí se compara el resto.
      expect(c).toMatchObject({ x: antes.x, w: antes.w, h: antes.h, opacidad: "1" });
      if (antes.lateral) expect(c.y).toBe(antes.y);
    }
    const [cab0] = cab;
    for (const c of cab) {
      expect(c.opacidad).toBe("1");
      expect(c.transform).toBe("none");
      expect(c).toMatchObject({ x: cab0!.x, y: cab0!.y, w: cab0!.w, h: cab0!.h });
    }
  });

  test("animacionesVivas ignora solo lo finished de ::view-transition*; una finished suelta o una de ::view-transition* en curso se cuentan (D7)", async ({ page }) => {
    await prepararStudio(page, "light");
    // Se parte de Cobros: las tarjetas de Rutinas dejan su `s-fade` terminado y retenido (`.s-cambia`, relleno `both`).
    await abrirStudio(page, "/studio/cobros");
    await cambiarDeSeccion(page, "/studio/agenda");
    // Tras la transición quedan residuales finished de ::view-transition*: no se cuentan.
    await expect.poll(() => animacionesVivas(page)).toEqual([]);
    // Una finished fuera de ::view-transition* sí se cuenta.
    await page.evaluate(async () => {
      const a = document.body.animate([{ opacity: 1 }, { opacity: 0.99 }], { duration: 1, fill: "forwards" });
      await a.finished;
    });
    expect(await animacionesVivas(page)).toContain("animación @ body");
    if (await sinTransiciones(page)) {
      // Sin transiciones no hay ninguna en curso que contar: la app deja `startViewTransition` lanzando.
      const error = await page.evaluate(() => {
        try {
          document.startViewTransition(() => {});
          return null;
        } catch (e) {
          return (e as DOMException).name;
        }
      });
      expect(error).toBe("NotSupportedError");
      return;
    }
    // Una de ::view-transition* que sigue corriendo se cuenta: se congela una transición en curso.
    await page.evaluate(() => document.getAnimations().forEach((a) => a.cancel()));
    const enCurso = await page.evaluate(async () => {
      const t = (document as Document & { startViewTransition: (f: () => void) => { ready: Promise<void> } }).startViewTransition(() => {
        // El documento no se captura en Studio (view-transition-name: none): se captura un nombre propio.
        document.body.style.viewTransitionName = "prueba-d7";
        document.body.dataset.vt = "1";
      });
      await t.ready;
      const vivas = document
        .getAnimations()
        .filter((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").startsWith("::view-transition") && a.playState === "running");
      vivas.forEach((a) => a.pause());
      return vivas.length;
    });
    expect(enCurso).toBeGreaterThan(0);
    expect((await animacionesVivas(page)).some((n) => n.endsWith("@ html"))).toBe(true);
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

      await abrirStudio(page, "/studio/ejercicios");
      await expect(page.getByTestId("btn-nuevo-ejercicio").first()).toBeVisible();
      expect(await medirAnimaciones(page, ABRIR_DIALOGO, "dialog[open].s-velo")).toEqual([]);
      expect(await medirAnimaciones(page, CERRAR_DIALOGO, "body")).toEqual([]);
      await expect(page.locator("dialog[open].s-velo")).toBeHidden();
    });

    test("cambiar de sección no crea ninguna animación de ::view-transition-*", async ({ page }) => {
      await abrirStudio(page, "/studio/rutinas");
      const { animaciones, lado } = await cambiarDeSeccion(page, "/studio/agenda");
      // Chromium deja dos entradas de duración 0 del propio navegador (::view-transition y group(root)):
      // lo que no puede haber es ninguna animación con nombre ni con duración.
      expect(animaciones.filter((a) => a.nombre !== "" || a.duracion > 0)).toEqual([]);
      expect(lado.length).toBeGreaterThan(5);
    });
  });
});
