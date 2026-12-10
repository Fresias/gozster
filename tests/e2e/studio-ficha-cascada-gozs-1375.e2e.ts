import { expect, test, type Page, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-1375 · Ficha del alumno (F3, filas 8, 11 y 12 de DONDE-APLICAR.md).
 *
 * - Fila 8: el nombre viaja de la fila del directorio al <h1> de la ficha, como el avatar.
 * - Fila 11: los bloques de la ficha entran en cascada (cabecera 130 → sesiones 170 → primera isla
 *   izquierda 210 → primera derecha 250 → resto 290 ms), 450 ms, curva «Entra». La salida no escalona.
 * - Fila 12: la adherencia (esqueleto de alto reservado) se revela en una transición de tipo `revela`
 *   con `s-vt-revela`, y el límite de la página no anima.
 * - Con reducir movimiento no corre ninguna animación de `::view-transition-*`.
 *
 * Se mide en el navegador, cuadro a cuadro: tipos activos con `:active-view-transition-type()`,
 * animaciones de `::view-transition-*` con getAnimations() (duración, retardo y curva) y el
 * `view-transition-name` que React le pone a cada bloque mientras dura la transición.
 */

const CURVA_ENTRA = "cubic-bezier(0.05, 0.7, 0.1, 1)";
const CURVA_RESORTE = "cubic-bezier(0.38, 1.21, 0.22, 1)";
const TIPOS = ["ficha-entra", "ficha-sale", "revela"] as const;

interface Pieza {
  pseudo: string;
  animacion: string;
  dura: number;
  retardo: number;
  curva: string;
}

interface Medida {
  tipos: string[];
  piezas: Pieza[];
  /** data-testid (o selector) del bloque → view-transition-name que tuvo durante la transición. */
  nombres: Record<string, string>;
}

/** Bloques de la ficha, en el orden de la cascada. */
const BLOQUES = {
  cabecera: '[data-testid="student-detail-header"]',
  sesiones: '[data-testid="canvas-row-timeline"]',
  primeraIzquierda: '[data-testid="canvas-column-left"] > :first-child',
  primeraDerecha: '[data-testid="canvas-column-right"] > :first-child',
  adherencia: '[data-testid="adherencia-card"]',
} as const;

async function empezarMuestreo(page: Page, ventanaMs = 1600): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposBuscados, bloques }) => {
      const w = window as unknown as { __vt1375?: Medida & { fin: boolean } };
      const medida = { tipos: [] as string[], piezas: [] as Pieza[], nombres: {} as Record<string, string>, fin: false };
      w.__vt1375 = medida;
      const tipos = new Set<string>();
      const piezas = new Map<string, Pieza>();
      const fin = performance.now() + ventana;
      const cuadro = () => {
        for (const t of tiposBuscados) {
          try {
            if (document.documentElement.matches(`:active-view-transition-type(${t})`)) tipos.add(t);
          } catch {
            /* sin el selector: queda vacío y la aserción falla con el detalle */
          }
        }
        for (const a of document.getAnimations()) {
          const e = a.effect as KeyframeEffect | null;
          const pseudo = e?.pseudoElement ?? "";
          if (!pseudo.startsWith("::view-transition")) continue;
          const nombre = (a as CSSAnimation).animationName ?? "";
          const clave = `${pseudo}|${nombre}`;
          if (piezas.has(clave)) continue;
          const t = e!.getTiming();
          const kf = e!.getKeyframes();
          piezas.set(clave, {
            pseudo,
            animacion: nombre,
            dura: Math.round(Number(t.duration)),
            retardo: Math.round(Number(t.delay)),
            curva: String(kf[0]?.easing && kf[0].easing !== "linear" ? kf[0].easing : t.easing),
          });
        }
        for (const [clave, selector] of Object.entries(bloques)) {
          if (medida.nombres[clave]) continue;
          const el = document.querySelector(selector);
          const n = el ? getComputedStyle(el).viewTransitionName : "";
          if (n && n !== "none") medida.nombres[clave] = n;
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
    { ventana: ventanaMs, tiposBuscados: [...TIPOS], bloques: BLOQUES },
  );
}

async function terminarMuestreo(page: Page): Promise<Medida> {
  await page.waitForFunction(() => (window as unknown as { __vt1375?: { fin: boolean } }).__vt1375?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1375: Medida }).__vt1375;
    return { tipos: m.tipos, piezas: m.piezas, nombres: m.nombres };
  });
}

async function medir(page: Page, accion: () => Promise<void>, ventanaMs?: number): Promise<Medida> {
  await empezarMuestreo(page, ventanaMs);
  await accion();
  return terminarMuestreo(page);
}

async function transicionQuieta(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running"),
  );
}

const filaDe = (page: Page, nombre: string) =>
  page.getByTestId("alumnos-directory").getByRole("button", { name: `Ver ficha de ${nombre}` }).first();

/** Pieza `::view-transition-<parte>(<nombre>)` medida, si la hubo. */
const pieza = (m: Medida, parte: "group" | "old" | "new", nombre: string | undefined) =>
  nombre ? m.piezas.find((p) => p.pseudo === `::view-transition-${parte}(${nombre})`) : undefined;

/**
 * Retiene los pedidos de adherencia (registro_sesiones?select=fecha) hasta `soltar()`: la ficha queda con
 * el esqueleto a la vista y el dato llega cuando el test lo decide, sin esperas por tiempo.
 */
async function retenerAdherencia(page: Page) {
  const retenidos: Route[] = [];
  let soltado = false;
  await page.route(
    (url) => url.pathname.endsWith("/rest/v1/registro_sesiones") && url.searchParams.get("select") === "fecha",
    (route) => {
      if (soltado) return route.continue();
      retenidos.push(route);
    },
  );
  return {
    retenidos: () => retenidos.length,
    soltar: async () => {
      soltado = true;
      await Promise.all(retenidos.splice(0).map((r) => r.continue()));
    },
  };
}

async function abrirDirectorio(page: Page) {
  const bundle = await prepararStudio(page, "light");
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  return bundle;
}

test.describe("GOZS-1375 · ficha: nombre que viaja, cascada y dato diferido", () => {
  test("desde la fila: `ficha-entra`, avatar y nombre viajan (500 ms, resorte) y los bloques entran en cascada 130/170/210/250/290", async ({ page }) => {
    const { ids } = await abrirDirectorio(page);
    const fila = filaDe(page, "Cecilia Godoy");
    await fila.scrollIntoViewIfNeeded();

    const m = await medir(page, () => fila.click());
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");

    expect(m.tipos, "tipo de la transición").toEqual(["ficha-entra"]);

    // Fila 8 (y 7): grupos compartidos que viajan de la fila a la ficha.
    for (const nombre of [`alumno-avatar-${ids.ceciliaId}`, `alumno-nombre-${ids.ceciliaId}`]) {
      const grupo = pieza(m, "group", nombre);
      expect(grupo, `::view-transition-group(${nombre}) · piezas: ${JSON.stringify(m.piezas.map((p) => p.pseudo))}`).toBeTruthy();
      expect(grupo!.dura).toBe(500);
      expect(grupo!.curva).toBe(CURVA_RESORTE);
    }

    // Fila 11: cada bloque es su propio grupo y entra con su retardo, 450 ms y curva «Entra».
    const esperado: Array<[keyof typeof BLOQUES, number]> = [
      ["cabecera", 130],
      ["sesiones", 170],
      ["primeraIzquierda", 210],
      ["primeraDerecha", 250],
    ];
    for (const [bloque, retardo] of esperado) {
      const nuevo = pieza(m, "new", m.nombres[bloque]);
      expect(nuevo, `bloque ${bloque} (${m.nombres[bloque] ?? "sin nombre"}) entra como grupo propio`).toBeTruthy();
      expect({ bloque, animacion: nuevo!.animacion, retardo: nuevo!.retardo, dura: nuevo!.dura, curva: nuevo!.curva }).toEqual({
        bloque,
        animacion: "s-vt-entra-x",
        retardo,
        dura: 450,
        curva: CURVA_ENTRA,
      });
    }
    // El resto de los bloques (islas que no son las primeras de su columna) entran a los 290 ms.
    const entradas = m.piezas.filter((p) => p.pseudo.startsWith("::view-transition-new(") && p.animacion === "s-vt-entra-x");
    const nombresConocidos = new Set(esperado.map(([b]) => m.nombres[b]));
    const resto = entradas.filter((p) => !nombresConocidos.has(p.pseudo.slice("::view-transition-new(".length, -1)));
    expect(resto.length, "hay islas además de las primeras de cada columna").toBeGreaterThan(0);
    expect(new Set(resto.map((p) => p.retardo))).toEqual(new Set([290]));
    // Ningún bloque fuera de la escala de la ficha 17.
    expect([...new Set(entradas.map((p) => p.retardo))].sort((a, b) => a - b)).toEqual([130, 170, 210, 250, 290]);
    // El límite de la página no anima dentro de la misma sección.
    expect(m.piezas.some((p) => p.animacion === "s-vt-entra-y" || p.animacion === "s-vt-sale-y")).toBe(false);
  });

  test("al volver (`ficha-sale`) los bloques salen juntos, sin cascada", async ({ page }) => {
    await abrirDirectorio(page);
    await filaDe(page, "Cecilia Godoy").click();
    await expect(page.getByTestId("student-detail-header")).toBeVisible();
    await transicionQuieta(page);

    const m = await medir(page, () =>
      page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Alumnos" }).click(),
    );
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();

    expect(m.tipos).toEqual(["ficha-sale"]);
    // La ficha sale entera (un solo grupo), sin retardo; los bloques no se nombran fuera de `ficha-entra`.
    const salidas = m.piezas.filter((p) => p.pseudo.startsWith("::view-transition-old(") && p.animacion === "s-vt-sale-x");
    expect(salidas.length, `la ficha sale · piezas: ${JSON.stringify(m.piezas.map((p) => p.pseudo))}`).toBe(1);
    expect(salidas[0]?.retardo, "salida sin cascada").toBe(0);
    expect(m.piezas.some((p) => p.pseudo.includes("(ficha-"))).toBe(false);
    expect(m.nombres, "ningún bloque con nombre al salir").toEqual({});
  });

  test("dato diferido: la adherencia pasa del esqueleto al dato con `revela` y `s-vt-revela`; la página no anima", async ({ page }) => {
    await abrirDirectorio(page);
    const adherencia = await retenerAdherencia(page);

    await filaDe(page, "Cecilia Godoy").click();
    await expect(page.getByTestId("student-detail-header")).toBeVisible();
    await page.getByTestId("tab-registros-sesiones").click();
    await expect(page.getByTestId("adherencia-cargando")).toBeVisible();
    await expect.poll(adherencia.retenidos).toBeGreaterThan(0);
    await transicionQuieta(page);

    const m = await medir(page, () => adherencia.soltar());
    await expect(page.getByTestId("adherencia-cargando")).toHaveCount(0);

    expect(m.tipos, "tipo de la transición").toEqual(["revela"]);
    const nombre = m.nombres.adherencia;
    const sale = pieza(m, "old", nombre);
    const entra = pieza(m, "new", nombre);
    expect(sale, `la tarjeta de adherencia es su propio grupo (${nombre ?? "sin nombre"})`).toBeTruthy();
    expect({ animacion: sale!.animacion, dura: sale!.dura }).toEqual({ animacion: "s-vt-funde-sale", dura: 150 });
    expect({ animacion: entra!.animacion, dura: entra!.dura, curva: entra!.curva }).toEqual({
      animacion: "s-vt-funde-entra",
      dura: 400,
      curva: CURVA_ENTRA,
    });
    // El límite de la página (`s-vt-revela` por defecto en su `update`) no anima: solo la tarjeta.
    const revelados = m.piezas.filter((p) => p.animacion === "s-vt-funde-entra");
    expect(revelados.map((p) => p.pseudo)).toEqual([`::view-transition-new(${nombre})`]);
    expect(m.piezas.some((p) => p.animacion.startsWith("s-vt-entra-") || p.animacion.startsWith("s-vt-sale-"))).toBe(false);
  });

  test("con reducir movimiento no corre ninguna animación de ::view-transition-*", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await abrirDirectorio(page);
    const fila = filaDe(page, "Cecilia Godoy");
    await fila.scrollIntoViewIfNeeded();

    const m = await medir(page, () => fila.click());
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");

    // La transición ocurre (el tipo se activa) pero sin animaciones.
    expect(m.tipos).toEqual(["ficha-entra"]);
    // React deja en `::view-transition` y `group(root)` animaciones de 0 ms (sin efecto visible): no cuentan.
    expect(m.piezas.filter((p) => p.dura + p.retardo > 0), "animaciones de ::view-transition-*").toEqual([]);
  });
});
