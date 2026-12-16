import { expect, test, type Page } from "@playwright/test";
import {
  abrirStudio,
  cuadrosMezclados,
  grabarTransicion,
  prepararStudio,
  registrarTransiciones,
  titulosDuranteElCambio,
  type GrabacionVT,
} from "./helpers/studio-v3";

/**
 * GOZS-1384 · Al cambiar de sección (Inicio ↔ Ranking) la página vieja y la nueva no se ven a la vez.
 *
 * Chromium (`desktop`): lo que cuenta es lo que ve el usuario. Con la transición corriendo en vivo se mide en
 * píxeles cuánto se ve el título viejo y el nuevo (titulosDuranteElCambio), y además se graba de a 8 ms la opacidad
 * calculada de cada captura.
 *
 * WebKit (`webkit-iphone`): Studio no anima (lib/transicion-soporte.ts). En el iPhone las dos páginas se ven
 * superpuestas y el WebKit de Playwright en Windows no pinta las imágenes ::view-transition-new, así que acá no hay
 * cómo medir una transición en WebKit. Lo que se prueba es que no arranca ninguna y que la sección cambia igual.
 */

/**
 * GOZS-1567 (ADR-007 T10d): entre secciones cliente (Inicio, Agenda, Rutinas, Cobros, Auditoría) el cambio
 * de pestaña ya no anima: la sección nueva se pinta en el mismo cuadro del clic (< 30 ms) y la vieja queda
 * oculta. La transición de sección sigue en los cambios que pasan por el router de Next; acá se prueba con
 * Ranking, que no es sección cliente.
 */
const DESTINO = "/studio/ranking-funcional";

const clicEn = (href: string) => `
  const barra = Array.from(document.querySelectorAll(".s-lado, .s-abajo")).find((e) => getComputedStyle(e).display !== "none");
  barra.querySelector('a[href="${href}"]').click();
`;

const titulo = (page: Page) => page.locator("main h1").first();

/** Anula la regla de la página, como si el navegador no la aplicara: queda el fundido por defecto. */
const ANULAR_REGLA_PAGINA = `
  for (const hoja of Array.from(document.styleSheets)) {
    let reglas;
    try { reglas = hoja.cssRules; } catch { continue; }
    for (let i = reglas.length - 1; i >= 0; i--) {
      if ((reglas[i].selectorText ?? "").includes(".s-vt-pagina")) hoja.deleteRule(i);
    }
  }
`;

const max = (o: Record<string, number>) => Math.max(0, ...Object.values(o));

/** La grabación tiene que mostrar la salida y la entrada: si no, no prueba nada. */
function esGrabacionCompleta(g: GrabacionVT) {
  expect(g.transiciones, "la navegación arranca una transición de vista").toBeGreaterThan(0);
  expect(g.cuadros.length).toBeGreaterThan(50);
  expect(max(g.cuadros[0]!.viejo), "al empezar se ve la página vieja").toBeGreaterThan(0.9);
  expect(max(g.cuadros.at(-1)!.nuevo), "al terminar se ve la página nueva").toBeGreaterThan(0.9);
}

for (const [desde, hasta] of [
  ["/studio", DESTINO],
  [DESTINO, "/studio"],
] as const) {
  test(`cambio de sección ${desde} → ${hasta}: en pantalla nunca se ven los dos títulos por encima de 0,1`, async ({ page }) => {
    await registrarTransiciones(page);
    await prepararStudio(page, "dark");
    await abrirStudio(page, desde);
    const antes = await titulo(page).textContent();

    // Salida: 0–2 s. Entrada: 2–4 s (tokens alargados por el helper).
    const cuadros = await titulosDuranteElCambio(page, hasta, [300, 900, 1500, 2600, 3200, 3700]);

    const salida = cuadros.filter((c) => c.ms < 2000);
    const entrada = cuadros.filter((c) => c.ms >= 2000);
    expect(salida.length, "cuadros de la salida").toBeGreaterThanOrEqual(3);
    expect(entrada.length, "cuadros de la entrada").toBeGreaterThanOrEqual(2);
    expect(salida[0]!.viejo, "al empezar la salida se ve el título viejo").toBeGreaterThan(0.5);
    for (const c of salida) expect(c.nuevo, `${c.ms} ms: el título nuevo no se ve mientras sale el viejo`).toBeLessThan(0.1);
    for (const c of entrada) expect(c.viejo, `${c.ms} ms: el título viejo ya no se ve mientras entra el nuevo`).toBeLessThan(0.1);
    expect(cuadros.filter((c) => c.viejo > 0.1 && c.nuevo > 0.1)).toEqual([]);
    await expect(titulo(page)).not.toHaveText(antes ?? "");
  });

  test(`cambio de sección ${desde} → ${hasta}: grabación de 8 ms sin cuadros con las dos capturas por encima de 0,1 (Chromium)`, async ({ page }) => {
    await registrarTransiciones(page);
    await prepararStudio(page, "dark");
    await abrirStudio(page, desde);

    const g = await grabarTransicion(page, clicEn(hasta));

    esGrabacionCompleta(g);
    expect(cuadrosMezclados(g)).toEqual([]);
  });
}

test("trampa: con la regla de la página anulada, la grabación detecta la mezcla", async ({ page }) => {
  await registrarTransiciones(page);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio");
  await page.evaluate(ANULAR_REGLA_PAGINA);

  const g = await grabarTransicion(page, clicEn(DESTINO));

  esGrabacionCompleta(g);
  // Fundido por defecto (250 ms, plus-lighter): lo viejo y lo nuevo a media opacidad en el mismo cuadro.
  expect(cuadrosMezclados(g).length).toBeGreaterThan(5);
});

for (const [desde, hasta] of [
  ["/studio", DESTINO],
  [DESTINO, "/studio"],
] as const) {
  test(`@webkit cambio de sección ${desde} → ${hasta}: en WebKit sin transición de vista; en Chromium, con`, async ({ page, browserName }) => {
    await registrarTransiciones(page);
    await prepararStudio(page, "dark");
    await abrirStudio(page, desde);
    const antes = await titulo(page).textContent();

    const arrancadas = await page.evaluate(async (codigo) => {
      const w = window as unknown as { __vtLista: ViewTransition[] };
      const n = w.__vtLista.length;
      new Function(codigo)();
      const limite = performance.now() + 2000;
      while (w.__vtLista.length === n && performance.now() < limite) await new Promise((r) => requestAnimationFrame(r));
      return w.__vtLista.length - n;
    }, clicEn(hasta));

    await expect(titulo(page)).not.toHaveText(antes ?? "");
    if (browserName === "webkit") {
      expect(arrancadas, "WebKit: ninguna transición de vista").toBe(0);
      const pseudos = await page.evaluate(() => document.getAnimations().filter((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").startsWith("::view-transition")).length);
      expect(pseudos).toBe(0);
    } else {
      expect(arrancadas, "Chromium: la transición de sección sigue").toBeGreaterThan(0);
    }
  });
}

test("@webkit sin soporte de view-transition-class: la sección cambia sin transición", async ({ page }) => {
  await page.addInitScript(() => {
    const original = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string?]) =>
      String(args[0]).includes("view-transition-class") ? false : original(...(args as [string, string])))  as typeof CSS.supports;
  });
  await registrarTransiciones(page);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio");
  const antes = await titulo(page).textContent();

  const g = await grabarTransicion(page, clicEn(DESTINO));

  expect(g).toEqual({ transiciones: 0, cuadros: [] });
  await expect(titulo(page)).not.toHaveText(antes ?? "");
  const vivas = await page.evaluate(() =>
    document.getAnimations().filter((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").startsWith("::view-transition")).length,
  );
  expect(vivas).toBe(0);
});

test("@webkit sin soporte de :active-view-transition-type: la sección cambia sin transición", async ({ page }) => {
  await page.addInitScript(() => {
    const original = CSS.supports.bind(CSS);
    CSS.supports = ((...args: [string, string?]) =>
      String(args[0]).includes("active-view-transition-type") ? false : original(...(args as [string, string]))) as typeof CSS.supports;
  });
  await registrarTransiciones(page);
  await prepararStudio(page, "dark");
  await abrirStudio(page, DESTINO);
  const antes = await titulo(page).textContent();

  const g = await grabarTransicion(page, clicEn("/studio"));

  expect(g).toEqual({ transiciones: 0, cuadros: [] });
  await expect(titulo(page)).not.toHaveText(antes ?? "");
});

/**
 * Estado de la raíz con la transición pausada: si <html> no se captura, WebKit pinta el documento vivo (la página
 * nueva, nítida) debajo de la transición. Es lo que se ve en las capturas del iPhone.
 */
async function raizDuranteLaTransicion(page: Page, accion: string) {
  return page.evaluate(async (codigo) => {
    const w = window as unknown as { __vtLista: ViewTransition[] };
    const antes = w.__vtLista.length;
    new Function(codigo)();
    while (w.__vtLista.length === antes) await new Promise((r) => requestAnimationFrame(r));
    const t = w.__vtLista.at(-1)!;
    await t.ready;
    const vt = document.getAnimations().filter((a) => ((a.effect as KeyframeEffect).pseudoElement ?? "").startsWith("::view-transition"));
    vt.forEach((a) => a.pause());
    const html = document.documentElement;
    const r = {
      nombre: getComputedStyle(html).getPropertyValue("view-transition-name").trim(),
      opacidadGrupo: getComputedStyle(html, "::view-transition-group(root)").opacity,
    };
    vt.forEach((a) => a.finish());
    await t.finished.catch(() => null);
    return r;
  }, accion);
}

test("la raíz se captura quieta: React no la deja en `none` ni oculta su grupo", async ({ page }) => {
  await registrarTransiciones(page);
  await prepararStudio(page, "dark");
  await abrirStudio(page, "/studio");
  expect(await raizDuranteLaTransicion(page, clicEn(DESTINO))).toEqual({ nombre: "root", opacidadGrupo: "1" });
});

// GOZS-1567: la trampa «sin la regla de la raíz, React la deja sin capturar» se quitó. React dejaba la raíz
// en `none` solo en la transición entre secciones cliente (Inicio ↔ Agenda), que T10d eliminó: en los cambios
// por el router de Next (Ranking, Métricas) la raíz se captura igual sin la regla, así que la trampa no
// tiene escenario. La prueba de arriba sigue verificando que la raíz se captura quieta.
