import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1378 (F3 de GOZS-1298, fila 16) · panel de detalle de la Agenda.
 *
 * Con el panel al lado de la grilla, elegir otra clase lo cambia en su lugar con una transición de tipo `panel`.
 * Se mide cuadro a cuadro mientras dura: el tipo activo con `:active-view-transition-type()` y cada animación de
 * `::view-transition-*` con getAnimations() (duración, retardo y curva real). Valores de la ficha 07 de
 * `anexo/ANIMACIONES.md`, sin escalar (D2): grupo 250 ms `ease`; lo viejo se funde 120 ms lineal; lo nuevo
 * sube 350 ms desde los 80 ms con «Entra».
 */

const ENTRA = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const GRUPO = "::view-transition-group(s-vt-agenda-panel)";
const VIEJO = "::view-transition-old(s-vt-agenda-panel)";
const NUEVO = "::view-transition-new(s-vt-agenda-panel)";
const CAPTURAS = "test-results/gozs-1378";

interface Pieza {
  pseudo: string;
  nombre: string;
  duracion: number;
  retardo: number;
  easing: string;
}

interface Medida {
  tipos: string[];
  piezas: Pieza[];
}

/** Muestrea hasta que la transición que arrancó termina (o hasta `ventanaMs` si no arranca ninguna). */
async function medir(page: Page, accion: () => Promise<void>, ventanaMs = 6000): Promise<Medida> {
  await page.evaluate((ventana) => {
    const w = window as unknown as { __vt1378?: { tipos: string[]; piezas: unknown[]; fin: boolean } };
    const medida = { tipos: [] as string[], piezas: [] as unknown[], fin: false };
    w.__vt1378 = medida;
    const tipos = new Set<string>();
    const piezas = new Map<string, unknown>();
    const fin = performance.now() + ventana;
    let vista = false;
    const cuadro = () => {
      let activa = false;
      try {
        activa = document.documentElement.matches(":active-view-transition");
        if (document.documentElement.matches(":active-view-transition-type(panel)")) tipos.add("panel");
      } catch {
        /* sin soporte del selector: queda vacío y la aserción lo muestra */
      }
      for (const a of document.getAnimations()) {
        const e = a.effect as KeyframeEffect | null;
        const pseudo = e?.pseudoElement ?? "";
        if (!pseudo.startsWith("::view-transition")) continue;
        const nombre = (a as CSSAnimation).animationName ?? "";
        const clave = `${pseudo}|${nombre}`;
        if (piezas.has(clave)) continue;
        const t = e!.getComputedTiming();
        piezas.set(clave, {
          pseudo,
          nombre,
          duracion: Number(t.duration),
          retardo: Number(t.delay),
          easing: String(e!.getKeyframes()[0]?.easing ?? "linear"),
        });
      }
      if (activa) vista = true;
      if (!(vista && !activa) && performance.now() < fin) {
        requestAnimationFrame(cuadro);
      } else {
        medida.tipos = [...tipos];
        medida.piezas = [...piezas.values()];
        medida.fin = true;
      }
    };
    requestAnimationFrame(cuadro);
  }, ventanaMs);
  await accion();
  await page.waitForFunction(() => (window as unknown as { __vt1378?: { fin: boolean } }).__vt1378?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1378: Medida }).__vt1378;
    return { tipos: m.tipos, piezas: m.piezas };
  });
}

async function transicionQuieta(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running"),
  );
}

function una(m: Medida, pseudo: string): Pieza {
  const p = m.piezas.find((x) => x.pseudo === pseudo);
  expect(p, `falta ${pseudo} en ${JSON.stringify(m.piezas.map((x) => `${x.pseudo}|${x.nombre}`))}`).toBeDefined();
  return p!;
}

/** Abre la Agenda en la vista pedida y devuelve el id de la clase del panel y una clase distinta (no cancelada) para elegir. */
async function abrirAgenda(page: Page, vista: "semana" | "dia") {
  await prepararStudio(page, "light");
  await abrirStudio(page, "/studio/agenda");
  await page.getByTestId(vista === "semana" ? "view-week-btn" : "view-day-btn").click();
  // El panel al lado de la grilla (fuera de la hoja): su texto identifica la clase que muestra.
  const panel = page.getByTestId("class-detail").first();
  await expect(panel).toBeVisible({ timeout: 45_000 });
  await transicionQuieta(page);
  const antes = await panel.innerText();
  const otra = page
    .getByTestId("class-block-card")
    .and(page.locator(':not([aria-pressed="true"])'))
    .filter({ hasNotText: "Cancelada" })
    .first();
  return { panel, antes, otra };
}

function esperarFicha07(m: Medida): void {
  expect(m.tipos).toEqual(["panel"]);
  const grupo = una(m, GRUPO);
  expect([grupo.duracion, grupo.retardo, grupo.easing]).toEqual([250, 0, "ease"]);
  const viejo = una(m, VIEJO);
  expect([viejo.nombre, viejo.duracion, viejo.retardo, viejo.easing]).toEqual(["s-vt-funde-sale", 120, 0, "linear"]);
  const nuevo = una(m, NUEVO);
  expect([nuevo.nombre, nuevo.duracion, nuevo.retardo, nuevo.easing]).toEqual(["s-vt-entra-y-s", 350, 80, ENTRA]);
}

test.describe("GOZS-1378 · panel de detalle de la Agenda", () => {
  for (const { ancho, alto, vista } of [
    { ancho: 1440, alto: 900, vista: "semana" as const },
    { ancho: 1280, alto: 800, vista: "semana" as const },
    { ancho: 1024, alto: 768, vista: "dia" as const },
  ]) {
    test(`${ancho}×${alto} (${vista}): elegir otra clase cambia el panel en su lugar con tipo \`panel\` y los tiempos de la ficha 07`, async ({ page }) => {
      await page.setViewportSize({ width: ancho, height: alto });
      const { panel, antes, otra } = await abrirAgenda(page, vista);
      const m = await medir(page, () => otra.click());
      await expect(page.getByTestId("class-detail-sheet")).toBeHidden();
      await expect(panel).not.toHaveText(antes);
      esperarFicha07(m);
      await transicionQuieta(page);
      await page.screenshot({ path: `${CAPTURAS}/agenda-panel-${ancho}x${alto}.png`, scale: "css" });
    });
  }

  test("con reducir movimiento la transición `panel` se dispara sin ninguna animación de `::view-transition-*`", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { panel, antes, otra } = await abrirAgenda(page, "semana");
    const m = await medir(page, () => otra.click());
    await expect(page.getByTestId("class-detail-sheet")).toBeHidden();
    await expect(panel).not.toHaveText(antes);
    expect(m.tipos, "la transición se dispara igual (el contrato es cero animaciones)").toEqual(["panel"]);
    expect(m.piezas.filter((p) => p.duracion > 0 || p.retardo > 0)).toEqual([]);
  });

  test("1024×768 en semana: el panel queda debajo de la grilla, así que elegir una clase sigue abriendo la hoja (sin `panel`)", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    const { otra } = await abrirAgenda(page, "semana");
    const m = await medir(page, () => otra.click(), 1500);
    await expect(page.getByTestId("class-detail-sheet")).toBeVisible();
    expect(m.tipos).toEqual([]);
  });
});
