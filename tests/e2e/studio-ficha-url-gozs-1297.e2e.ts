import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { abrirStudio, prepararStudio, type StudioFixturesBundle } from "./helpers/studio-v3";
import { buscadorEncabezado, resultadoBuscador } from "./helpers/vidrio";

/**
 * GOZS-1297 · La ficha del alumno pasa a la URL (`/studio?alumno=<id>`) y entra con transición.
 *
 * La comprobación no es «se ve la ficha» sino «se disparó una transición de vista con tipo
 * `ficha-entra`»: un `selectAlumno(id)` síncrono también muestra la ficha, pero sin transición.
 * El tipo se lee en el navegador con `:active-view-transition-type()` cuadro a cuadro, y las
 * animaciones de `::view-transition-*` con getAnimations(), en la misma evaluación que dura la transición.
 *
 * GOZS-1385 · WebKit (`@safari-escritorio`): Studio no anima (lib/transicion-soporte.ts), así que ahí la ficha tiene
 * que abrir y cerrar igual, sin pedidos de red y sin ninguna transición de vista.
 */

/** Tipos que tiene que dejar ver el cambio: en WebKit, ninguno. */
const tiposEn = (browserName: string, tipo: string) => (browserName === "webkit" ? [] : [tipo]);

interface MedidaTransicion {
  tipos: string[];
  animaciones: string[];
}

/** Arranca en la página un muestreo de `ventanaMs` (tipos activos y animaciones de ::view-transition-*). */
async function empezarMuestreo(page: Page, ventanaMs = 1500): Promise<void> {
  await page.evaluate((ventana) => {
    const w = window as unknown as { __vt1297?: MedidaTransicion & { fin: boolean } };
    const medida = { tipos: [] as string[], animaciones: [] as string[], fin: false };
    w.__vt1297 = medida;
    const tipos = new Set<string>();
    const animaciones = new Set<string>();
    const fin = performance.now() + ventana;
    const cuadro = () => {
      for (const t of ["ficha-entra", "ficha-sale"]) {
        try {
          if (document.documentElement.matches(`:active-view-transition-type(${t})`)) tipos.add(t);
        } catch {
          /* navegador sin el selector: queda vacío y la aserción falla con el detalle */
        }
      }
      for (const a of document.getAnimations()) {
        const e = a.effect as KeyframeEffect | null;
        const pseudo = e?.pseudoElement ?? "";
        if (pseudo.startsWith("::view-transition")) animaciones.add(`${pseudo}|${(a as CSSAnimation).animationName ?? ""}`);
      }
      if (performance.now() < fin) {
        requestAnimationFrame(cuadro);
      } else {
        medida.tipos = [...tipos];
        medida.animaciones = [...animaciones];
        medida.fin = true;
      }
    };
    requestAnimationFrame(cuadro);
  }, ventanaMs);
}

async function terminarMuestreo(page: Page): Promise<MedidaTransicion> {
  await page.waitForFunction(() => (window as unknown as { __vt1297?: { fin: boolean } }).__vt1297?.fin === true);
  return page.evaluate(() => {
    const m = (window as unknown as { __vt1297: MedidaTransicion }).__vt1297;
    return { tipos: m.tipos, animaciones: m.animaciones };
  });
}

/**
 * Corre `accion`, mide la transición y junta los pedidos de la página al servidor de la app que salieron
 * mientras tanto (documento o payload RSC de `/studio`). Abrir la ficha dentro de /studio no vuelve a
 * pedir la página ni el dataset (D4). Los datos propios de la ficha (Supabase, `/api/coach/entrenadores`)
 * se cargan igual que antes de este cambio: traerlos una sola vez es la fase F4, no esta.
 */
async function medir(page: Page, accion: () => Promise<void>) {
  const pedidos: string[] = [];
  const anotar = (r: Request) => {
    const u = new URL(r.url());
    // GOZS-1385: el prefetch de los enlaces de otras secciones (`next-router-prefetch`) no es volver a pedir la ficha
    // ni el dataset: Next lo larga cuando el navegador queda ocioso, y en WebKit (sin requestIdleCallback) suele caer
    // dentro de la ventana. Un prefetch de /studio mismo sí cuenta.
    const prefetchDeOtraSeccion = r.headers()["next-router-prefetch"] !== undefined && u.pathname !== "/studio";
    if (prefetchDeOtraSeccion) return;
    if (u.origin === new URL(page.url()).origin && (u.pathname.startsWith("/studio") || r.headers()["rsc"] || u.searchParams.has("_rsc"))) {
      pedidos.push(`${r.method()} ${u.pathname}${u.search}`);
    }
  };
  await empezarMuestreo(page);
  page.on("request", anotar);
  await accion();
  const medida = await terminarMuestreo(page);
  page.off("request", anotar);
  return { ...medida, pedidos };
}

/** Espera a que no quede ninguna animación de `::view-transition-*` corriendo. */
async function transicionQuieta(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => !((a.effect as KeyframeEffect | null)?.pseudoElement ?? "").startsWith("::view-transition") || a.playState !== "running"),
  );
}

async function abrirInicio(page: Page): Promise<StudioFixturesBundle> {
  const bundle = await prepararStudio(page, "light");
  await abrirStudio(page, "/studio");
  await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 45_000 });
  // GOZS-1596: el Inicio entra con `s-vt-revela`; mientras dura, el navegador no entrega los clics a las filas
  // (costo aceptado). Se mide la transición de la ficha, no la del revelado.
  await page.waitForFunction(() => {
    try {
      return !document.documentElement.matches(":active-view-transition");
    } catch {
      return true; // navegador sin el selector: Studio no anima
    }
  });
  return bundle;
}

const ficha = (page: Page): Locator => page.getByTestId("student-detail-header");

/** Fila del directorio de un alumno (la celda principal es un botón «Ver ficha de …»). */
const filaDe = (page: Page, nombre: string) =>
  page.getByTestId("alumnos-directory").getByRole("button", { name: `Ver ficha de ${nombre}` }).first();

test.describe("GOZS-1297 · ficha del alumno en la URL", () => {
  test("@safari-escritorio desde la fila: transición `ficha-entra` sin pedidos de red; lista sale y ficha entra por el eje X y el avatar viaja", async ({ page, browserName }) => {
    const { ids } = await abrirInicio(page);
    const fila = filaDe(page, "Cecilia Godoy");
    await fila.scrollIntoViewIfNeeded();

    const m = await medir(page, () => fila.click());

    await expect(ficha(page)).toContainText("Cecilia Godoy");
    expect(new URL(page.url()).searchParams.get("alumno")).toBe(ids.ceciliaId);
    expect(m.tipos, "tipo de la transición de vista").toEqual(tiposEn(browserName, "ficha-entra"));
    expect(m.pedidos, "abrir la ficha no vuelve a pedir /studio al servidor").toEqual([]);
    if (browserName === "webkit") {
      expect(m.animaciones, "en WebKit no corre ninguna transición de vista").toEqual([]);
      return;
    }
    // Lista ↔ ficha por el eje X (s-vt-detalle): lo viejo sale y lo nuevo entra.
    expect(m.animaciones.some((a) => a.startsWith("::view-transition-old(") && a.endsWith("|s-vt-sale-x"))).toBe(true);
    expect(m.animaciones.some((a) => a.startsWith("::view-transition-new(") && a.endsWith("|s-vt-entra-x"))).toBe(true);
    // El avatar compartido (mismo nombre en la fila y en la ficha) viaja como grupo propio.
    expect(m.animaciones.some((a) => a.startsWith(`::view-transition-group(alumno-avatar-${ids.ceciliaId})`))).toBe(true);
    // El límite de la página (cambio de sección) no anima dentro de la misma sección.
    expect(m.animaciones.some((a) => a.endsWith("|s-vt-entra-y") || a.endsWith("|s-vt-sale-y"))).toBe(false);
  });

  test("@safari-escritorio desde el buscador del encabezado: transición `ficha-entra` sin pedidos de red", async ({ page, browserName }) => {
    const { ids } = await abrirInicio(page);
    const buscador = buscadorEncabezado(page);
    await buscador.fill("Cecilia");
    const resultado = resultadoBuscador(page, { id: ids.ceciliaId, nombre: "Cecilia Godoy" });
    await expect(resultado).toBeVisible();

    const m = await medir(page, () => resultado.click());

    await expect(ficha(page)).toContainText("Cecilia Godoy");
    expect(m.tipos).toEqual(tiposEn(browserName, "ficha-entra"));
    expect(m.pedidos).toEqual([]);
  });

  test("@safari-escritorio desde Inicio («Para revisar hoy»): transición `ficha-entra` sin pedidos de red", async ({ page, browserName }) => {
    await abrirInicio(page);
    const item = page.getByTestId("revisar-item-molestia").first();
    await expect(item).toBeVisible();

    const m = await medir(page, () => item.click());

    await expect(ficha(page)).toBeVisible();
    expect(new URL(page.url()).searchParams.get("alumno")).toBeTruthy();
    expect(m.tipos).toEqual(tiposEn(browserName, "ficha-entra"));
    expect(m.pedidos).toEqual([]);
  });

  test("@safari-escritorio con la lista desplazada: al abrir sube arriba y al volver (Alumnos › …) la lista queda en el mismo scroll, con `ficha-sale`", async ({ page, browserName }) => {
    await abrirInicio(page);
    const fila = filaDe(page, "Cecilia Godoy");
    // Lista desplazada hasta la mitad, con la fila a la vista (un avatar fuera de pantalla no viaja).
    const scrollMitad = await page.evaluate(() => Math.round((document.documentElement.scrollHeight - innerHeight) / 2));
    await page.evaluate((y) => scrollTo(0, y), scrollMitad);
    await fila.scrollIntoViewIfNeeded();
    // GOZS-1385: el scroll que cuenta es el del momento del clic. Si la fila no recibe el puntero al primer intento
    // (por ejemplo, con una transición todavía en curso), Playwright vuelve a desplazar la página antes de hacer clic.
    await page.evaluate(() => {
      addEventListener("click", () => ((window as unknown as { __scrollClic: number }).__scrollClic = scrollY), { capture: true, once: true });
    });
    await fila.click();
    const scrollLista = await page.evaluate(() => (window as unknown as { __scrollClic: number }).__scrollClic);
    expect(scrollLista).toBeGreaterThan(0);
    await expect(ficha(page)).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await transicionQuieta(page);

    const m = await medir(page, () =>
      page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Alumnos" }).click(),
    );
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    expect(m.tipos).toEqual(tiposEn(browserName, "ficha-sale"));
    expect(m.pedidos).toEqual([]);
    expect(new URL(page.url()).searchParams.has("alumno")).toBe(false);
    expect(await page.evaluate(() => scrollY)).toBe(scrollLista);
  });

  test("/studio?alumno=<id> cargado directo abre esa ficha, y la barra lateral y el encabezado marcan «Alumnos»", async ({ page }) => {
    const bundle = await prepararStudio(page, "light");
    await abrirStudio(page, `/studio?alumno=${bundle.ids.ceciliaId}`);
    await expect(ficha(page)).toContainText("Cecilia");
    const lateral = page.locator("aside.s-lado");
    await expect(lateral.getByRole("link", { name: "Alumnos" })).toHaveAttribute("aria-current", "page");
    await expect(lateral.getByRole("link", { name: "Inicio" })).not.toHaveAttribute("aria-current", "page");
    const migas = page.locator(".s-cab").getByRole("navigation", { name: "Breadcrumb" });
    await expect(migas.getByRole("button", { name: "Alumnos" })).toBeVisible();
    await expect(migas).toContainText("Cecilia");
  });

  test("«Atrás» del navegador cierra la ficha", async ({ page }) => {
    await abrirInicio(page);
    await filaDe(page, "Cecilia Godoy").click();
    await expect(ficha(page)).toBeVisible();
    await page.goBack();
    await expect(ficha(page)).toHaveCount(0);
    await expect(page.getByTestId("alumnos-directory")).toBeVisible();
    expect(new URL(page.url()).searchParams.has("alumno")).toBe(false);
  });
});
