import { expect, test, type Page, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio, type StudioFixturesBundle } from "./helpers/studio-v3";

/**
 * GOZS-1375 (F3 de GOZS-1298, filas 8, 11 y 12) · ficha del alumno: nombre que viaja, cascada de
 * bloques al entrar y dato diferido que se revela.
 *
 * Se mide en el navegador, cuadro a cuadro mientras dura la transición: el tipo activo con
 * `:active-view-transition-type()` y cada animación de `::view-transition-*` con getAnimations()
 * (duración, retardo y curva real del primer fotograma clave). Los valores esperados son los de la
 * ficha 17 (entrada) y 18 (revelado) de `anexo/ANIMACIONES.md`, sin escalar (D2).
 */

const ENTRA = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const RESORTE = "cubic-bezier(0.38, 1.21, 0.22, 1)";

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

const TIPOS = ["ficha-entra", "ficha-sale", "revela"];

/** Muestrea `ventanaMs`: tipos activos y la primera lectura de cada animación de `::view-transition-*`. */
async function empezarMuestreo(page: Page, ventanaMs = 1500): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposPosibles }) => {
      const w = window as unknown as { __vt1375?: { tipos: string[]; piezas: unknown[]; fin: boolean } };
      const medida = { tipos: [] as string[], piezas: [] as unknown[], fin: false };
      w.__vt1375 = medida;
      const tipos = new Set<string>();
      const piezas = new Map<string, unknown>();
      const fin = performance.now() + ventana;
      const cuadro = () => {
        for (const t of tiposPosibles) {
          try {
            if (document.documentElement.matches(`:active-view-transition-type(${t})`)) tipos.add(t);
          } catch {
            /* sin soporte del selector: queda vacío y la aserción lo muestra */
          }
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
        if (performance.now() < fin) {
          requestAnimationFrame(cuadro);
        } else {
          medida.tipos = [...tipos];
          medida.piezas = [...piezas.values()];
          medida.fin = true;
        }
      };
      requestAnimationFrame(cuadro);
    },
    { ventana: ventanaMs, tiposPosibles: TIPOS },
  );
}

async function terminarMuestreo(page: Page): Promise<Medida> {
  await page.waitForFunction(() => (window as unknown as { __vt1375?: { fin: boolean } }).__vt1375?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1375: Medida }).__vt1375;
    return { tipos: m.tipos, piezas: m.piezas };
  });
}

async function medir(page: Page, accion: () => Promise<void>, ventanaMs?: number): Promise<Medida> {
  await empezarMuestreo(page, ventanaMs);
  await accion();
  return terminarMuestreo(page);
}

async function abrirDirectorio(page: Page): Promise<StudioFixturesBundle> {
  const bundle = await prepararStudio(page, "light");
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  return bundle;
}

const filaDe = (page: Page, nombre: string) =>
  page.getByTestId("alumnos-directory").getByRole("button", { name: `Ver ficha de ${nombre}` }).first();

/** La pieza `::view-transition-<parte>(<nombre>)`; falla con la lista completa si no está. */
function pieza(m: Medida, parte: "group" | "old" | "new", nombre: string): Pieza {
  const p = m.piezas.find((x) => x.pseudo === `::view-transition-${parte}(${nombre})`);
  expect(p, `falta ::view-transition-${parte}(${nombre}) en ${JSON.stringify(m.piezas.map((x) => x.pseudo))}`).toBeTruthy();
  return p!;
}

test.describe("GOZS-1375 · ficha: nombre que viaja, cascada y dato diferido", () => {
  test("al abrir desde la fila: avatar y nombre viajan (500 ms, resorte) y los bloques entran en cascada 130/170/210/250/290 ms", async ({ page }) => {
    const { ids } = await abrirDirectorio(page);
    const fila = filaDe(page, "Cecilia Godoy");
    await fila.scrollIntoViewIfNeeded();

    const m = await medir(page, () => fila.click());
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");
    expect(m.tipos).toEqual(["ficha-entra"]);

    // Fila 8: el nombre viaja como el avatar (grupo compartido).
    for (const nombre of [`alumno-nombre-${ids.ceciliaId}`, `alumno-avatar-${ids.ceciliaId}`]) {
      const g = pieza(m, "group", nombre);
      expect(g.duracion).toBe(500);
      expect(g.easing).toBe(RESORTE);
    }

    // Fila 11: cada bloque entra por el eje X, 450 ms con «Entra», con su retardo.
    const cascada: Array<[string, number]> = [
      ["s-vt-ficha-cabecera", 130],
      ["s-vt-ficha-timeline", 170],
      ["s-vt-ficha-routine_workbench", 210],
      ["s-vt-ficha-salud_anamnesis", 250],
      ["s-vt-ficha-metricas_1rm", 290],
      ["s-vt-ficha-activity_feed", 290],
      ["s-vt-ficha-administracion", 290],
    ];
    for (const [nombre, retardo] of cascada) {
      const p = pieza(m, "new", nombre);
      expect(p.nombre, nombre).toBe("s-vt-entra-x");
      expect(p.duracion, nombre).toBe(450);
      expect(Math.round(p.retardo), nombre).toBe(retardo);
      expect(p.easing, nombre).toBe(ENTRA);
    }
    // Lo viejo (la lista) se va en 150 ms, sin cascada.
    expect(m.piezas.some((p) => p.pseudo.startsWith("::view-transition-old(") && p.nombre === "s-vt-sale-x" && p.duracion === 150)).toBe(true);
  });

  test("al volver a la lista la ficha sale entera: sin cascada", async ({ page }) => {
    await abrirDirectorio(page);
    await filaDe(page, "Cecilia Godoy").click();
    await expect(page.getByTestId("student-detail-header")).toBeVisible();
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running"),
    );

    const m = await medir(page, () =>
      page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Alumnos" }).click(),
    );
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    expect(m.tipos).toEqual(["ficha-sale"]);
    expect(m.piezas.filter((p) => p.pseudo.includes("(s-vt-ficha-")).map((p) => p.pseudo)).toEqual([]);
  });

  test("la adherencia en esqueleto se revela con una transición `revela` cuando llega el dato, sin animar la página", async ({ page }) => {
    await abrirDirectorio(page);

    // Se retiene la lectura de la adherencia (registro_sesiones con select=fecha) hasta que se pide.
    const retenidas: Route[] = [];
    let soltar = false;
    await page.route(/\/rest\/v1\/registro_sesiones\?.*select=fecha/, (route) => {
      if (soltar) return route.continue();
      retenidas.push(route);
    });

    await filaDe(page, "Cecilia Godoy").click();
    await page.getByTestId("tab-registros-sesiones").click();
    await expect(page.getByTestId("adherencia-cargando")).toBeVisible();
    await expect.poll(() => retenidas.length).toBeGreaterThan(0);

    const m = await medir(
      page,
      async () => {
        soltar = true;
        for (const r of retenidas.splice(0)) await r.continue();
      },
      2000,
    );
    await expect(page.getByTestId("adherencia-cargando")).toHaveCount(0);

    expect(m.tipos).toEqual(["revela"]);
    // Ficha 18: lo viejo se funde en 150 ms; lo nuevo entra en 400 ms con «Entra».
    const nuevo = m.piezas.find((p) => p.pseudo.startsWith("::view-transition-new(") && p.nombre === "s-vt-funde-entra");
    const viejo = m.piezas.find((p) => p.pseudo.startsWith("::view-transition-old(") && p.nombre === "s-vt-funde-sale");
    expect(nuevo, JSON.stringify(m.piezas)).toBeTruthy();
    expect(viejo, JSON.stringify(m.piezas)).toBeTruthy();
    expect(nuevo!.duracion).toBe(400);
    // 100 ms en la ficha; el CSS lo deriva de la salida (150 × 0,66 = 99).
    expect(Math.abs(nuevo!.retardo - 100)).toBeLessThanOrEqual(1);
    expect(nuevo!.easing).toBe(ENTRA);
    expect(viejo!.duracion).toBe(150);
    // La página (límite del armazón) no anima con el dato.
    expect(m.piezas.filter((p) => p.pseudo.includes("(s-vt-ficha-") || p.nombre.endsWith("-y")).map((p) => p.pseudo)).toEqual([]);
  });

  test("con reducir movimiento la ficha entra sin ninguna animación de transición de vista", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrirDirectorio(page);

    const m = await medir(page, () => filaDe(page, "Cecilia Godoy").click());
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");
    expect(m.tipos).toEqual(["ficha-entra"]);
    expect(m.piezas.filter((p) => p.duracion > 0)).toEqual([]);
  });
});
