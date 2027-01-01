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
 *
 * GOZS-1385 · WebKit: Studio no anima (lib/transicion-soporte.ts). Solo el revelado de la adherencia lleva
 * `@safari-escritorio` (ahí se prueba que el dato llega sin transición); la cascada, el nombre que viaja y el orden
 * de las transiciones se miden solo en Chromium, porque en WebKit no hay transición que medir.
 */

// GOZS-1385: con el service worker de la PWA controlando la página, WebKit no le pasa los fetch a `page.route` y la
// adherencia no se puede retener.
test.use({ serviceWorkers: "block" });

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
  /**
   * `view-transition-name` que tuvieron, durante la ventana, el cuerpo del panel Rutina (`tarjeta`), los cuerpos de
   * todos los paneles de la ficha (`paneles`) y el <main> de la página. «Ficha · carga por paneles»: lo que se
   * revela es el cuerpo del panel (silueta → contenido, `IslaCardShell`), no la tarjeta de adherencia.
   */
  nombres: { tarjeta: string[]; paneles: string[]; pagina: string[] };
}

const TIPOS = ["ficha-entra", "ficha-sale", "revela"];

/** Bloques de la ficha con el layout por defecto y su retardo de entrada (ficha 17). */
const CASCADA: Array<[string, number]> = [
  ["s-vt-ficha-cabecera", 130],
  ["s-vt-ficha-resumen", 170],
  ["s-vt-ficha-routine_workbench", 210],
  ["s-vt-ficha-salud_anamnesis", 250],
  ["s-vt-ficha-metricas_1rm", 290],
  ["s-vt-ficha-activity_feed", 290],
  ["s-vt-ficha-administracion", 290],
];

/** Muestrea `ventanaMs`: tipos activos y la primera lectura de cada animación de `::view-transition-*`. */
async function empezarMuestreo(page: Page, ventanaMs = 1500): Promise<void> {
  await page.evaluate(
    ({ ventana, tiposPosibles }) => {
      const w = window as unknown as { __vt1375?: { tipos: string[]; piezas: unknown[]; nombres: unknown; fin: boolean } };
      const medida = { tipos: [] as string[], piezas: [] as unknown[], nombres: { tarjeta: [] as string[], paneles: [] as string[], pagina: [] as string[] }, fin: false };
      const nombreDe = (sel: string, en: string[]) => {
        const el = document.querySelector(sel);
        const n = el ? getComputedStyle(el).viewTransitionName : "none";
        if (n && n !== "none" && !en.includes(n)) en.push(n);
      };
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
        // El cuerpo de un panel es el último hijo de su tarjeta (`IslaCardShell`).
        nombreDe("#isla-routine_workbench > div:last-child", medida.nombres.tarjeta);
        for (const cuerpo of document.querySelectorAll(".s-card[id^='isla-'] > div:last-child")) {
          const n = getComputedStyle(cuerpo).viewTransitionName;
          if (n && n !== "none" && !medida.nombres.paneles.includes(n)) medida.nombres.paneles.push(n);
        }
        nombreDe("main.s-pagina", medida.nombres.pagina);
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
    return { tipos: m.tipos, piezas: m.piezas, nombres: m.nombres };
  });
}

async function medir(page: Page, accion: () => Promise<void>, ventanaMs?: number): Promise<Medida> {
  await empezarMuestreo(page, ventanaMs);
  await accion();
  return terminarMuestreo(page);
}

interface TransicionRegistrada {
  tipos: string[];
  /** "lista" si `ready` se cumplió; "saltada" si se rechazó (skipTransition o una transición nueva la cortó). */
  estado: "pendiente" | "lista" | "saltada";
  terminada: boolean;
  /**
   * Otra transición empezó mientras esta seguía corriendo. El navegador salta la anterior, pero `ready` ya
   * pudo haberse cumplido y `finished` se cumple igual: por eso se marca aparte.
   */
  cortada: boolean;
  /** ms entre el pedido y `finished` (una transición cortada termina antes de que acabe su animación). */
  duracionMs: number;
}

/** Envuelve document.startViewTransition para registrar cada transición, sus tipos y si se saltó o la cortaron. */
async function registrarTransiciones(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __vtLog: TransicionRegistrada[] };
    w.__vtLog = [];
    const original = document.startViewTransition?.bind(document);
    if (!original) return;
    (document as unknown as { startViewTransition: unknown }).startViewTransition = (arg: unknown) => {
      for (const previa of w.__vtLog) if (!previa.terminada) previa.cortada = true;
      const inicio = performance.now();
      const vt = original(arg as never);
      const reg: TransicionRegistrada = { tipos: [], estado: "pendiente", terminada: false, cortada: false, duracionMs: 0 };
      w.__vtLog.push(reg);
      const tipos = (vt as unknown as { types?: Set<string> }).types;
      reg.tipos = tipos ? [...tipos] : [];
      vt.ready.then(
        () => {
          reg.estado = "lista";
          reg.tipos = tipos ? [...tipos] : reg.tipos;
        },
        () => {
          reg.estado = "saltada";
        },
      );
      vt.finished.finally(() => {
        reg.terminada = true;
        reg.duracionMs = performance.now() - inicio;
      });
      return vt;
    };
  });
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
    for (const [nombre, retardo] of CASCADA) {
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
      page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn").click(),
    );
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    expect(m.tipos).toEqual(["ficha-sale"]);
    expect(m.piezas.filter((p) => p.pseudo.includes("(s-vt-ficha-")).map((p) => p.pseudo)).toEqual([]);
  });

  // «Ficha · carga por paneles»: en la primera apertura, mientras `ficha_alumno` no llegó, el panel muestra su
  // silueta (sin pestañas ni contenido debajo) y es el cuerpo del panel lo que se revela; antes era la tarjeta de
  // adherencia dentro de la pestaña Registros. Reescrito sin correr Playwright.
  test("@safari-escritorio el panel en silueta se revela con una transición `revela` cuando llega el dato, sin animar la página", async ({ page, browserName }) => {
    await abrirDirectorio(page);

    // Se retiene la lectura de `ficha_alumno` (GOZS-1654) hasta que se pide.
    const retenidas: Route[] = [];
    let soltar = false;
    await page.route("**/rest/v1/rpc/ficha_alumno", (route) => {
      if (soltar) return route.continue();
      retenidas.push(route);
    });

    await filaDe(page, "Cecilia Godoy").click();
    await expect(page.getByTestId("isla-silueta-routine_workbench")).toBeVisible();
    // Sin dato no hay pestañas que tocar: llegan con el contenido.
    await expect(page.getByTestId("tab-registros-sesiones")).toHaveCount(0);
    await expect.poll(() => retenidas.length).toBeGreaterThan(0);
    // GOZS-1385: la entrada a la ficha tiene su propia transición. Se suelta el dato con la página quieta para que
    // la ventana mida solo `revela`.
    await page.waitForFunction(() => {
      try {
        return !document.documentElement.matches(":active-view-transition");
      } catch {
        return true;
      }
    });

    const m = await medir(
      page,
      async () => {
        soltar = true;
        for (const r of retenidas.splice(0)) await r.continue();
      },
      2000,
    );
    await expect(page.getByTestId("isla-silueta-routine_workbench")).toHaveCount(0);
    await expect(page.getByTestId("tab-registros-sesiones")).toBeVisible();

    if (browserName === "webkit") {
      // Sin transición de vista: el dato reemplaza al esqueleto y no corre ninguna pieza `::view-transition-*`.
      expect(m.tipos).toEqual([]);
      expect(m.piezas).toEqual([]);
      return;
    }
    expect(m.tipos).toEqual(["revela"]);
    // El par old/new tiene que ser el del cuerpo del panel (el nombre que React le pone mientras dura).
    expect(m.nombres.tarjeta, "el cuerpo del panel Rutina se captura como grupo propio").toHaveLength(1);
    const tarjeta = m.nombres.tarjeta[0] ?? "";
    // Ficha 18: lo viejo se funde en 150 ms; lo nuevo entra en 400 ms con «Entra».
    const nuevo = pieza(m, "new", tarjeta);
    const viejo = pieza(m, "old", tarjeta);
    expect(nuevo.nombre).toBe("s-vt-funde-entra");
    expect(nuevo.duracion).toBe(400);
    // 100 ms en la ficha; el CSS lo deriva de la salida (150 × 0,66 = 99).
    expect(Math.abs(nuevo.retardo - 100)).toBeLessThanOrEqual(1);
    expect(nuevo.easing).toBe(ENTRA);
    expect(viejo.nombre).toBe("s-vt-funde-sale");
    expect(viejo.duracion).toBe(150);
    // La página no anima: el <main> del armazón no recibe nombre y no hay otra pieza que las de los cuerpos de
    // los paneles que salen de `ficha_alumno` (se revelan juntos, una fuente = un momento), fuera de
    // `::view-transition` y `group(root)`, que pone el navegador en 0 ms. Sin `revela: "none"` en
    // studio-shell.tsx el <main> toma nombre y este bloque falla.
    expect(m.nombres.pagina, "el límite de la página no participa").toEqual([]);
    // Con la ficha en un solo pedido (GOZS-1654) el mismo cambio toca la cabecera: React descarta la captura del
    // nombre con una animación sin nombre de 0 ms. No se ve; cualquier otra pieza, con nombre o duración, falla.
    const ajenas = m.piezas.filter(
      (p) =>
        !(p.nombre === "" && p.duracion === 0) &&
        !m.nombres.paneles.some((panel) => p.pseudo.endsWith(`(${panel})`)) &&
        p.pseudo !== "::view-transition" &&
        p.pseudo !== "::view-transition-group(root)",
    );
    expect(ajenas.map((p) => `${p.pseudo}|${p.nombre}`)).toEqual([]);
  });

  test("si la adherencia llega en medio de `ficha-entra`, la cascada termina completa y después se revela", async ({ page }) => {
    await registrarTransiciones(page);
    await abrirDirectorio(page);

    const retenidas: Route[] = [];
    let soltar = false;
    await page.route("**/rest/v1/rpc/ficha_alumno", (route) => {
      if (soltar) return route.continue();
      retenidas.push(route);
    });
    await page.evaluate(() => {
      (window as unknown as { __vtLog: unknown[] }).__vtLog.length = 0;
    });

    // El dato se suelta cuando la cascada ya está corriendo (con red real llega en cualquier punto de 0–740 ms).
    const m = await medir(
      page,
      async () => {
        await filaDe(page, "Cecilia Godoy").click();
        await page.waitForFunction(() => document.documentElement.matches(":active-view-transition-type(ficha-entra)"));
        await expect.poll(() => retenidas.length).toBeGreaterThan(0);
        soltar = true;
        for (const r of retenidas.splice(0)) await r.continue();
      },
      2500,
    );
    await expect(page.getByTestId("student-detail-header")).toContainText("Cecilia Godoy");

    const log = await page.evaluate(() => (window as unknown as { __vtLog: TransicionRegistrada[] }).__vtLog);
    const entra = log.filter((t) => t.tipos.includes("ficha-entra"));
    expect(entra, JSON.stringify(log)).toHaveLength(1);
    const transicionEntra = entra[0]!;
    expect(transicionEntra.estado, "la transición de entrada no se saltó").toBe("lista");
    expect(transicionEntra.terminada).toBe(true);
    // Ninguna otra transición la cortó y duró al menos lo que dura la cascada (290 + 450 = 740 ms, ficha 17).
    expect(transicionEntra.cortada, `otra transición cortó \`ficha-entra\`: ${JSON.stringify(log)}`).toBe(false);
    expect(transicionEntra.duracionMs, "la entrada corre la cascada completa").toBeGreaterThanOrEqual(740);
    // La cascada salió entera: los siete bloques con su retardo.
    for (const [nombre, retardo] of CASCADA) {
      const p = pieza(m, "new", nombre);
      expect(Math.round(p.retardo), nombre).toBe(retardo);
    }
    // El dato no cortó la entrada: ninguna transición quedó saltada, y si React abrió una `revela`, fue después.
    expect(log.filter((t) => t.estado === "saltada"), JSON.stringify(log)).toEqual([]);
    const iRevela = log.findIndex((t) => t.tipos.includes("revela"));
    if (iRevela !== -1) expect(iRevela).toBeGreaterThan(log.indexOf(transicionEntra));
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
