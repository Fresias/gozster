import { expect, test, type Page } from "@playwright/test";
import { abrirStudio, prepararStudio, type StudioFixturesBundle } from "./helpers/studio-v3";
import { esperarPestanaElegida, pestana, pestanaPorTestId, ROL_PESTANAS, VIDRIO } from "./helpers/vidrio";

/**
 * GOZS-1376 (F3 de GOZS-1298, filas 13 y 17) · pestañas con dirección y control segmentado.
 *
 * Se mide en el navegador, cuadro a cuadro mientras dura la transición: los tipos activos con
 * `:active-view-transition-type()`, el valor de `--s-vt-dx` y cada animación de `::view-transition-*`
 * con getAnimations() (duración, retardo y curva real). Los valores esperados son los de las fichas 02
 * (pestaña), 09 (segmentado) y 20 (pestañas de la ficha) de `anexo/ANIMACIONES.md`, sin escalar (D2).
 */

const ENTRA = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const SALE = "cubic-bezier(0.3, 0, 0.8, 0.15)";
const RESORTE_RAPIDO = "cubic-bezier(0.42, 1.67, 0.21, 0.9)";

interface Pieza {
  pseudo: string;
  nombre: string;
  duracion: number;
  retardo: number;
  easing: string;
}

interface Medida {
  tipos: string[];
  dx: string[];
  piezas: Pieza[];
}

const TIPOS = ["adelante", "atras", "segmentado", "ficha-entra", "ficha-sale", "revela"];

/**
 * Muestrea hasta que la transición que arrancó termina (o hasta `ventanaMs` si no arranca ninguna): en `next dev`
 * el primer cambio puede esperar una compilación, así que no alcanza con una ventana fija desde el clic.
 */
async function empezarMuestreo(page: Page, ventanaMs = 6000): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposPosibles }) => {
      const w = window as unknown as { __vt1376?: { tipos: string[]; dx: string[]; piezas: unknown[]; fin: boolean } };
      const medida = { tipos: [] as string[], dx: [] as string[], piezas: [] as unknown[], fin: false };
      w.__vt1376 = medida;
      const tipos = new Set<string>();
      const dx = new Set<string>();
      const piezas = new Map<string, unknown>();
      const fin = performance.now() + ventana;
      let vista = false;
      const cuadro = () => {
        let activa = false;
        for (const t of tiposPosibles) {
          try {
            if (document.documentElement.matches(`:active-view-transition-type(${t})`)) {
              tipos.add(t);
              activa = true;
            }
          } catch {
            /* sin soporte del selector: queda vacío y la aserción lo muestra */
          }
        }
        if (activa) dx.add(getComputedStyle(document.documentElement).getPropertyValue("--s-vt-dx").trim());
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
        const terminada = vista && !activa;
        if (!terminada && performance.now() < fin) {
          requestAnimationFrame(cuadro);
        } else {
          medida.tipos = [...tipos];
          medida.dx = [...dx];
          medida.piezas = [...piezas.values()];
          medida.fin = true;
        }
      };
      requestAnimationFrame(cuadro);
    },
    { ventana: ventanaMs, tiposPosibles: TIPOS },
  );
}

async function medir(page: Page, accion: () => Promise<void>): Promise<Medida> {
  await empezarMuestreo(page);
  await accion();
  await page.waitForFunction(() => (window as unknown as { __vt1376?: { fin: boolean } }).__vt1376?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1376: Medida }).__vt1376;
    return { tipos: m.tipos, dx: m.dx, piezas: m.piezas };
  });
}

/** Espera a que no quede ninguna animación de `::view-transition-*` corriendo. */
async function transicionQuieta(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running"),
  );
}

/** Las piezas `::view-transition-<parte>(…)` cuya animación se llama `nombre` (o cuyo grupo empieza con `prefijo`). */
function piezas(m: Medida, parte: "group" | "old" | "new", filtro: { nombre?: string; prefijo?: string }): Pieza[] {
  return m.piezas.filter(
    (p) =>
      p.pseudo.startsWith(`::view-transition-${parte}(`) &&
      (filtro.nombre === undefined || p.nombre === filtro.nombre) &&
      (filtro.prefijo === undefined || p.pseudo.startsWith(`::view-transition-${parte}(${filtro.prefijo}`)),
  );
}

function una(m: Medida, parte: "group" | "old" | "new", filtro: { nombre?: string; prefijo?: string }): Pieza {
  const encontradas = piezas(m, parte, filtro);
  expect(encontradas.length, `falta ${parte} ${JSON.stringify(filtro)} en ${JSON.stringify(m.piezas.map((p) => `${p.pseudo}|${p.nombre}`))}`).toBeGreaterThan(0);
  return encontradas[0]!;
}

/** Piezas que duran o esperan algo (el navegador deja las de `root` y `::view-transition` en 0 ms aunque no animen). */
function conTiempo(m: Medida): Pieza[] {
  return m.piezas.filter((p) => p.duracion > 0 || p.retardo > 0);
}

/** Con vidrio no va el tipo `segmentado`: nombra las etiquetas para que queden sobre la pastilla, que ahí no existe. */
const tiposSegmentado = (direccion: "adelante" | "atras") => (VIDRIO ? [direccion] : [direccion, "segmentado"]);

function esperarPastilla(m: Medida): void {
  if (VIDRIO) {
    // Con vidrio la marca de la elegida es la lente de la librería: se mueve sola y no entra en la transición de vista.
    expect(piezas(m, "group", { prefijo: "vt-pastilla-" })).toEqual([]);
    return;
  }
  const grupo = una(m, "group", { prefijo: "vt-pastilla-" });
  expect(grupo.duracion).toBe(350);
  expect(grupo.retardo).toBe(0);
  expect(grupo.easing).toBe(RESORTE_RAPIDO);
}

async function abrirEn(page: Page, ruta: string): Promise<StudioFixturesBundle> {
  const bundle = await prepararStudio(page, "light");
  await abrirStudio(page, ruta);
  return bundle;
}

async function abrirFichaDeCecilia(page: Page): Promise<void> {
  const { ids } = await abrirEn(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  await abrirStudio(page, `/studio?alumno=${ids.ceciliaId}`);
  await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia", { timeout: 45_000 });
  await transicionQuieta(page);
}

const pestanasFicha = (page: Page) => page.getByRole(ROL_PESTANAS, { name: "Pestañas de la rutina del alumno" });

test.describe("GOZS-1376 · pestañas con dirección y control segmentado", () => {
  test("Rutinas (ficha 02): a una pestaña de la derecha es `adelante`, el panel sale 200 ms y entra 450 ms desde los 100 ms por X; la tinta viaja 350 ms", async ({ page }) => {
    await abrirEn(page, "/studio/rutinas");
    await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
    await transicionQuieta(page);

    const ida = await medir(page, () => page.getByTestId("tab-constructor-visual").click());
    await esperarPestanaElegida(pestanaPorTestId(page, "tab-constructor-visual"));
    expect(ida.tipos).toEqual(["adelante"]);
    expect(ida.dx).toEqual(["40px"]);
    const sale = una(ida, "old", { nombre: "s-vt-sale-x" });
    expect([sale.duracion, sale.retardo, sale.easing]).toEqual([200, 0, SALE]);
    const entra = una(ida, "new", { nombre: "s-vt-entra-x" });
    expect([entra.duracion, entra.retardo, entra.easing]).toEqual([450, 100, ENTRA]);
    esperarPastilla(ida);
    await transicionQuieta(page);

    const vuelta = await medir(page, () => page.getByTestId("tab-biblioteca-plantillas").click());
    expect(vuelta.tipos).toEqual(["atras"]);
    expect(vuelta.dx).toEqual(["calc(40px * -1)"]);
    una(vuelta, "new", { nombre: "s-vt-entra-x" });
  });

  // GOZS-1496: el selector de período se mudó de Inicio a Cobros; el segmentado es el mismo.
  test("Cobros (ficha 09): Mes → Semana es `atras` + `segmentado`; la pastilla viaja 350 ms con resorte rápido y las etiquetas se capturan aparte", async ({ page }) => {
    await abrirEn(page, "/studio/cobros");
    const selector = page.getByTestId("selector-periodo");
    await expect(selector).toBeVisible({ timeout: 45_000 });
    await transicionQuieta(page);

    const m = await medir(page, () => pestana(selector, "Semana").click());
    await esperarPestanaElegida(pestana(selector, "Semana"));
    // En Cobros lo único que animaba era la pastilla: con vidrio se mueve la lente y no hay transición de vista.
    expect(m.tipos.sort()).toEqual(VIDRIO ? [] : ["atras", "segmentado"]);
    esperarPastilla(m);
    expect(piezas(m, "group", { prefijo: "vt-etq-" }).length, "etiquetas del segmentado por encima de la pastilla").toBe(VIDRIO ? 0 : 3);

    await transicionQuieta(page);
    const ida = await medir(page, () => pestana(selector, "Últimos 3 meses").click());
    expect(ida.tipos.sort()).toEqual(VIDRIO ? [] : ["adelante", "segmentado"]);
    await expect(page.getByTestId("cobros-kpis")).toContainText("en los últimos 3 meses");
  });

  test("ficha (ficha 20, trampa): la pestaña ya no vive en Zustand y anima; el panel sale 150 ms y entra 400 ms desde los 100 ms", async ({ page }) => {
    await abrirFichaDeCecilia(page);
    const tabs = pestanasFicha(page);

    const m = await medir(page, () => pestana(tabs, /^Historial/).click());
    await expect(page.getByTestId("workbench-historial-panel")).toBeVisible();
    expect(m.tipos.sort()).toEqual(tiposSegmentado("adelante"));
    const sale = una(m, "old", { nombre: "s-vt-funde-sale" });
    expect([sale.duracion, sale.retardo, sale.easing]).toEqual([150, 0, "linear"]);
    const entra = una(m, "new", { nombre: "s-vt-entra-y-s" });
    expect([entra.duracion, entra.retardo, entra.easing]).toEqual([400, 100, ENTRA]);
    esperarPastilla(m);

    await transicionQuieta(page);
    const vuelta = await medir(page, () => pestana(tabs, "Rutina actual").click());
    await expect(page.getByTestId("workbench-actual-panel")).toBeVisible();
    expect(vuelta.tipos.sort()).toEqual(tiposSegmentado("atras"));
  });

  test("con reducir movimiento no hay ninguna animación de `::view-transition-*` (pestaña, segmentado y ficha)", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrirFichaDeCecilia(page);

    const ficha = await medir(page, () => pestana(pestanasFicha(page), /^Historial/).click());
    await expect(page.getByTestId("workbench-historial-panel")).toBeVisible();
    expect(ficha.tipos.sort(), "la transición se dispara igual (el contrato es cero animaciones)").toEqual(tiposSegmentado("adelante"));
    expect(conTiempo(ficha)).toEqual([]);

    await abrirStudio(page, "/studio/rutinas");
    await expect(page.getByTestId("rutinas-library")).toBeVisible({ timeout: 60_000 });
    await transicionQuieta(page);
    const cambio = await medir(page, () => page.getByTestId("tab-constructor-visual").click());
    await esperarPestanaElegida(pestanaPorTestId(page, "tab-constructor-visual"));
    expect(cambio.tipos).toEqual(["adelante"]);
    expect(conTiempo(cambio)).toEqual([]);
  });
});
